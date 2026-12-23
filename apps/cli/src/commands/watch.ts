import type { ScanResult } from '@sentinela/core';
import { asDemo } from '@sentinela/notify';
import { collectGcpInventory, createDemoClient, DEMO_PROJECT_ID } from '@sentinela/provider-gcp';
import type { Values } from '../args.js';
import { oneOf, UsageError } from '../args.js';
import { CHANNELS, createNotifier, deliverAlert } from '../channels.js';
import { ScanTimeoutError, withDeadline } from '../deadline.js';
import { demoRounds } from '../demo-rounds.js';
import { formatDuration, parseDuration } from '../duration.js';
import { EXIT } from '../exit.js';
import type { Host, Io } from '../host.js';
import { openMemory } from '../memory.js';
import type { Target } from '../scan.js';
import { assess, scanProject, scanTarget } from '../scan.js';
import { clean } from '../terminal.js';
import type { WatchPorts } from '../watch.js';
import { watch } from '../watch.js';

const SECOND_MS = 1_000;
const MINUTE_MS = 60 * SECOND_MS;

interface Pace {
  readonly shortestMs: number;
  readonly usualMs: number;
}

/** Cada rodada lê o projeto inteiro: mais rápido do que isto só gastaria a cota da API. */
const REAL_PACE: Pace = { shortestMs: 5 * MINUTE_MS, usualMs: 15 * MINUTE_MS };
const DEMO_PACE: Pace = { shortestMs: SECOND_MS, usualMs: 4 * SECOND_MS };
/** Acima de 24 dias o temporizador do Node estoura e dispara sem parar; um dia já é folgado. */
const LONGEST_MS = 24 * 60 * MINUTE_MS;

export async function watchCommand(values: Values, io: Io, host: Host): Promise<number> {
  const target = scanTarget(values);
  const intervalMs = readInterval(values.intervalo, target);
  const channel = values.avisar === undefined ? undefined : oneOf(values.avisar, CHANNELS, '--avisar');
  const stop = host.stopSignal();
  const notifier = channel === undefined ? undefined : createNotifier(channel, host, stop);
  // A saída fechada encerra só o laço: no canal, ela cancelaria o aviso em andamento.
  const end = host.outputClosed === undefined ? stop : AbortSignal.any([stop, host.outputClosed]);
  const memory = channel === undefined || target.demo ? undefined : openMemory(channel, target.projectId, host);
  const { scan, rounds } = target.demo ? await demoSource(host) : realSource(target, host);

  io.out(greeting(target, intervalMs, rounds, notifier?.name));
  if (memory !== undefined) io.out(`O que o celular já sabe fica em ${clean(memory.folder)}, em códigos. Trate como privado.\n`);
  else if (channel !== undefined && !target.demo) io.err('Sem pasta pessoal (HOME) para guardar o que o celular já sabe: se o vigia for religado, ele começa do zero.\n');
  const alert: WatchPorts['alert'] =
    notifier === undefined ? undefined : (news) => deliverAlert(notifier, target.demo ? asDemo(news) : news, io);
  const { failing, everythingDelivered } = await watch(
    { intervalMs, ...(rounds === undefined ? {} : { rounds }) },
    { scan, alert, now: host.now, sleep: host.sleep, stop: end, io, ...(memory === undefined ? {} : { memory }) },
  );
  io.out(stop.aborted ? 'Vigia parado.\n' : 'Fim da demonstração.\n');
  if (!everythingDelivered) io.err('Atenção: há aviso que não chegou ao celular.\n');
  if (failing) {
    io.err('Atenção: a última varredura falhou. O vigia parou sem conseguir verificar.\n');
    return EXIT.failure;
  }
  return everythingDelivered ? EXIT.ok : EXIT.undelivered;
}

interface Source {
  readonly scan: () => Promise<ScanResult>;
  readonly rounds?: number;
}

function realSource({ projectId }: Target, host: Host): Source {
  let client = host.createClient();
  return {
    scan: async () => {
      try {
        return await withDeadline((signal) => scanProject(client, projectId, host.now, signal), host);
      } catch (error) {
        // O login travado pode ficar guardado no cliente, e toda rodada seguinte esperaria por ele.
        if (error instanceof ScanTimeoutError) client = host.createClient();
        throw error;
      }
    },
  };
}

async function demoSource({ now }: Host): Promise<Source> {
  const inventories = demoRounds(await collectGcpInventory(createDemoClient(), DEMO_PROJECT_ID, now));
  const upcoming = inventories.values();
  return {
    rounds: inventories.length,
    scan: () => {
      const { value } = upcoming.next();
      if (value === undefined) return Promise.reject(new Error('A demonstração acabou.'));
      return Promise.resolve(assess({ ...value, collectedAt: now().toISOString() }));
    },
  };
}

function readInterval(text: string | undefined, { demo }: Target): number {
  const { shortestMs, usualMs } = demo ? DEMO_PACE : REAL_PACE;
  if (text === undefined) return usualMs;
  const intervalMs = parseDuration(text);
  if (intervalMs === undefined || intervalMs < shortestMs || intervalMs > LONGEST_MS) {
    throw new UsageError(
      `--intervalo vai de ${formatDuration(shortestMs)} a ${formatDuration(LONGEST_MS)}. Escreva com a unidade, ex.: 15m ou 1h.`,
    );
  }
  return intervalMs;
}

function greeting({ demo, projectId }: Target, intervalMs: number, rounds: number | undefined, channel: string | undefined): string {
  const pace = formatDuration(intervalMs);
  return [
    demo ? `Demonstração com dados inventados: ${rounds ?? 0} rodadas, uma a cada ${pace}.` : `Vigiando ${projectId} a cada ${pace}. Ctrl+C para parar.`,
    channel === undefined ? 'Sem --avisar: as mudanças aparecem só nesta tela.' : `O que está aberto e o que mudar vira aviso por ${channel}.`,
    '',
  ].join('\n');
}
