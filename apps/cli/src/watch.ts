import type { ScanResult } from '@sentinela/core';
import type { Alert } from '@sentinela/notify';
import { asLate, buildBlindAlert, buildSightAlert, buildStartAlert, buildStoppedAlert } from '@sentinela/notify';
import { codeOf, isTemporary, messageOf } from './failure.js';
import { withUnverified } from './known.js';
import type { Io } from './host.js';
import type { Memory, WatchState } from './memory.js';
import { UnusableMemoryError } from './memory.js';
import { elapsed, NO_PACE, paceAfterStart, planAlerts } from './pace.js';
import { clean } from './terminal.js';
import type { AlertOutcome } from './watch-lines.js';
import { failureLine, roundLine } from './watch-lines.js';

/** Falhas seguidas até avisar que o vigia não enxerga. Com as esperas abaixo, uns seis minutos. */
export const BLIND_AFTER = 3;
const FIRST_RETRY_MS = 2 * 60_000;
const HOUR_MS = 60 * 60_000;
/** Depois de muito tempo sem internet, os mais novos bastam; o último diz quantos se perderam. */
const MAX_LATE = 5;

export interface WatchPlan {
  readonly intervalMs: number;
  /** Sem limite quando ausente. */
  readonly rounds?: number;
}

/** Devolve se o aviso chegou ao canal. */
type SendAlert = (alert: Alert) => Promise<boolean>;

export interface WatchPorts {
  readonly scan: () => Promise<ScanResult>;
  /** Ausente quando ninguém pediu aviso. */
  readonly alert: SendAlert | undefined;
  readonly now: () => Date;
  readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly stop: AbortSignal;
  readonly io: Io;
  /** O que o celular já sabe de quando o vigia rodou antes. */
  readonly memory?: Omit<Memory, 'folder'>;
}

export interface WatchOutcome {
  /** Parou logo depois de uma varredura que falhou: não dá para dizer como está o projeto. */
  readonly failing: boolean;
  readonly everythingDelivered: boolean;
}

/** Varre de tempos em tempos até o sinal disparar ou as rodadas acabarem. */
export async function watch(plan: WatchPlan, ports: WatchPorts): Promise<WatchOutcome> {
  const watcher = new Watcher(plan, ports);
  await watcher.remember();
  for (let round = 1; !ports.stop.aborted; round += 1) {
    await watcher.round();
    if (round === plan.rounds) break;
    await ports.sleep(watcher.pauseMs(), ports.stop);
  }
  return { failing: watcher.isFailing(), everythingDelivered: watcher.everythingDelivered() };
}

class Watcher {
  /** Última varredura que deu certo, com o que ela não conseguiu verificar de novo, e quando. */
  private last: ScanResult | undefined;
  private sawAt: Date;
  private state: WatchState = { startPending: true, restarted: false, late: [], lost: 0, pace: NO_PACE };
  private owesChange = false;
  private memoryFailed = false;
  private failures = 0;
  private blindTold = false;
  /** Tempo sem enxergar que já acabou, mas o celular ainda não soube. */
  private blindForMs: number | undefined;

  constructor(
    private readonly plan: WatchPlan,
    private readonly ports: WatchPorts,
  ) {
    this.sawAt = ports.now();
  }

  async remember(): Promise<void> {
    try {
      this.state = (await this.ports.memory?.load()) ?? this.state;
    } catch (error) {
      this.state = { ...this.state, restarted: true };
      this.ports.io.err(`Não usei a memória do vigia (${clean(messageOf(error))}). Ele recomeça do zero e avisa o celular.\n`);
    }
  }

  async round(): Promise<void> {
    let result: ScanResult;
    try {
      result = await unlessStopped(this.ports.scan(), this.ports.stop);
    } catch (error) {
      if (this.ports.stop.aborted) return;
      // Sem nenhuma varredura boa, o que não passa sozinho é configuração errada: parar já, em vez de vigiar nada.
      if (this.last === undefined && !isTemporary(error)) {
        await this.tellStopped();
        throw error;
      }
      await this.failed(error);
      return;
    }
    await this.succeeded(result);
  }

  /** Depois de uma falha tenta antes do normal, para a cegueira durar pouco, e dobra a espera até voltar ao intervalo. */
  pauseMs(): number {
    const { intervalMs } = this.plan;
    return this.failures === 0 ? intervalMs : Math.min(intervalMs, FIRST_RETRY_MS * 2 ** (this.failures - 1));
  }

  isFailing(): boolean {
    return this.failures > 0;
  }

  everythingDelivered(): boolean {
    if (this.ports.alert === undefined) return true;
    const owesBlind = this.failures >= BLIND_AFTER && !this.blindTold;
    return !owesBlind && this.blindForMs === undefined && !this.owesChange;
  }

  private async failed(error: unknown): Promise<void> {
    const { alert, io, now } = this.ports;
    this.failures += 1;
    io.err(failureLine(now(), this.failures, messageOf(error), this.pauseMs()));
    if (alert !== undefined && this.failures >= BLIND_AFTER && !this.blindTold) {
      this.blindTold = await alert(buildBlindAlert(this.failures));
    }
  }

  private async succeeded(result: ScanResult): Promise<void> {
    const { io, now } = this.ports;
    const seenAt = now();
    // Mesmo que o aviso de cegueira não tenha saído: sem internet, é o caso mais comum.
    if (this.failures >= BLIND_AFTER) this.blindForMs = seenAt.getTime() - this.sawAt.getTime();
    this.failures = 0;
    this.blindTold = false;
    this.sawAt = seenAt;

    const outcome = await this.tell(result);
    this.warnAboutUnreadable(result);
    io.out(roundLine(seenAt, this.last, result, outcome));
    this.last = withUnverified(this.last, result);
  }

  private async tell(result: ScanResult): Promise<AlertOutcome> {
    const { alert } = this.ports;
    if (alert === undefined) return 'none';
    const outcomes = [await this.tellSight(alert), await this.tellChange(result, alert)];
    if (outcomes.includes('failed')) return 'failed';
    return outcomes.includes('delivered') ? 'delivered' : 'none';
  }

  private async tellSight(alert: SendAlert): Promise<AlertOutcome> {
    if (this.blindForMs === undefined) return 'none';
    if (!(await alert(buildSightAlert(this.blindForMs)))) return 'failed';
    this.blindForMs = undefined;
    return 'delivered';
  }

  private async tellChange(scan: ScanResult, alert: SendAlert): Promise<AlertOutcome> {
    const outcome = await this.sendNews(scan, alert);
    this.owesChange = outcome === 'failed';
    await this.keep();
    return outcome;
  }

  /** O estado só avança com tudo entregue: o que falhou é refeito na rodada seguinte, e o que já mudou vai como atrasado. */
  private async sendNews(scan: ScanResult, alert: SendAlert): Promise<AlertOutcome> {
    const { now, memory } = this.ports;
    const at = now().getTime();
    // O que se compara com a memória passa pelo mesmo resumo que ela.
    const result = memory?.seal(scan) ?? scan;
    // A primeira varredura fica como ponto de partida mesmo se o aviso falhar, para a mudança seguinte aparecer.
    const { scan: known = result, startPending, restarted, pace } = this.state;
    if (this.state.scan === undefined) this.state = { ...this.state, scan: result };
    // O aviso de início já conta o que não foi lido: não precisa de outro.
    const plan = planAlerts(known, result, startPending ? paceAfterStart(result, pace, at) : pace, at);
    const alerts = [...(startPending ? [buildStartAlert(result, restarted)] : []), ...plan.alerts];

    const overdue = this.state.late.filter(({ body }) => !alerts.some((fresh) => fresh.body === body));
    for (const [index, old] of overdue.entries()) {
      if (await alert(asLate(old, index === 0 ? this.state.lost : 0))) {
        this.state = { ...this.state, late: overdue.slice(index + 1), lost: 0 };
        continue;
      }
      this.postpone(overdue.slice(index), alerts);
      return 'failed';
    }
    for (const [index, fresh] of alerts.entries()) {
      if (await alert(fresh)) {
        if (startPending && index === 0) {
          this.state = { ...this.state, startPending: false, restarted: false, pace: paceAfterStart(result, this.state.pace, at) };
        }
        continue;
      }
      this.postpone([], alerts.slice(index));
      return 'failed';
    }
    this.state = {
      ...this.state,
      scan: withUnverified(known, result),
      late: [],
      lost: 0,
      pace: plan.pace,
    };
    return alerts.length + overdue.length === 0 ? 'none' : 'delivered';
  }

  /** O de início e a boa notícia não entram: o primeiro é refeito inteiro, e a segunda não faz falta se mudar. */
  private postpone(overdue: readonly Alert[], fresh: readonly Alert[]): void {
    const urgent = fresh.filter(({ urgency, body }) => urgency === 'alta' && !overdue.some((old) => old.body === body));
    const all = [...overdue, ...urgent];
    const late = all.slice(-MAX_LATE);
    this.state = { ...this.state, late, lost: this.state.lost + all.length - late.length };
  }

  /** Um por hora, contando de uma vez que foi ligado para outra: com reinício automático, viraria enxurrada. */
  private async tellStopped(): Promise<void> {
    const { alert, now } = this.ports;
    const at = now().getTime();
    if (alert === undefined || elapsed(this.state.stoppedToldAt, at) < HOUR_MS) return;
    if (!(await alert(buildStoppedAlert()))) return;
    this.state = { ...this.state, stoppedToldAt: at };
    await this.keep();
  }

  private async keep(): Promise<void> {
    const { memory, io } = this.ports;
    if (memory === undefined) return;
    try {
      await memory.save(this.state);
      this.memoryFailed = false;
    } catch (error) {
      // O arquivo velho diz que a falha corrigida segue aberta: se ela reabrir com o vigia desligado, ele calaria.
      const forgotten = await memory.forget().then(() => true, () => false);
      if (this.memoryFailed) return;
      this.memoryFailed = true;
      const advice = forgotten
        ? 'Tento de novo a cada rodada. Se o vigia for religado antes disso, ele começa do zero.'
        : 'O arquivo antigo ficou na pasta: apague-o antes de religar o vigia, ou uma falha que reabrir pode passar sem aviso.';
      io.err(`Não consegui guardar o que o celular já sabe (${error instanceof UnusableMemoryError ? error.message : codeOf(error)}). ${advice}\n`);
    }
  }

  private warnAboutUnreadable({ inventory }: ScanResult): void {
    const known = new Set(this.last?.inventory.warnings);
    for (const warning of inventory.warnings) {
      if (!known.has(warning)) this.ports.io.err(`Aviso: ${clean(warning)}\n`);
    }
  }
}

/** Não segura o Ctrl+C por uma consulta em andamento. */
function unlessStopped<T>(work: Promise<T>, stop: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const giveUp = (): void => {
      reject(new Error('interrompido'));
    };
    // Sai do sinal ao terminar: ele vive o processo inteiro, e um Promise.race guardaria cada varredura na memória.
    const finish = (): void => {
      stop.removeEventListener('abort', giveUp);
    };
    stop.addEventListener('abort', giveUp, { once: true });
    // Sinal já disparado não dispara de novo.
    if (stop.aborted) giveUp();
    work.then(resolve, reject).finally(finish);
  });
}
