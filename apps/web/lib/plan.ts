import type { AttackPath, Finding } from '@sentinela/core/browser';
import { isTargetOpen, pathsAfterFixes, SEVERITIES, SEVERITY_WEIGHT } from '@sentinela/core/browser';
import type { Cloud } from './cloud';
import { cloudOf } from './cloud';

const PLAN_SIZE = 3;
const NO_FIXES: ReadonlySet<string> = new Set();

export interface PlanStep {
  readonly finding: Finding;
  /** Caminhos ainda abertos que esta correção interrompe. De alguns pode sobrar o começo: veja `shorter`. */
  readonly breaks: readonly AttackPath[];
  /** Por que ela entrou no plano, em uma frase. */
  readonly reason: string;
}

interface PlanOptions {
  /** Correções já marcadas: o plano continua a partir delas. */
  readonly fixedIds?: ReadonlySet<string>;
  readonly size?: number;
}

/** O que uma correção faz com os caminhos que ainda estão abertos. */
interface Effect {
  readonly finding: Finding;
  readonly breaks: readonly AttackPath[];
  /** Dos interrompidos, os que fecham de vez, sem deixar a entrada aberta. */
  readonly closes: readonly AttackPath[];
  /** Os que ela só interrompe junto com outra correção. */
  readonly helps: readonly AttackPath[];
}

/**
 * As poucas correções de maior efeito. Primeiro as que interrompem caminhos de
 * ataque, a cada passo a que interrompe mais deles, dos críticos aos leves; sem
 * caminho para interromper, a de maior peso. A dica do mapa usa este mesmo
 * cálculo, para a página nunca indicar dois primeiros consertos.
 */
export function bestPlan(findings: readonly Finding[], paths: readonly AttackPath[], { fixedIds = NO_FIXES, size = PLAN_SIZE }: PlanOptions = {}): PlanStep[] {
  const plan: PlanStep[] = [];
  const fixed = new Set(fixedIds);
  const cloud = cloudOf(findings[0]?.resource.provider ?? 'gcp');
  const candidates = findings.filter((finding) => !isOwnerGrant(finding));
  while (plan.length < size) {
    // O que sobrou de um caminho encurtado também está aberto e ainda precisa de conserto.
    const open = pathsAfterFixes(paths, fixed);
    const best = strongest(candidates.filter((f) => !fixed.has(f.id)), effectsOn(open, fixed));
    if (best === undefined) break;
    plan.push({ finding: best.finding, breaks: best.breaks, reason: reasonFor(best, open, plan.length === 0, cloud) });
    fixed.add(best.finding.id);
  }
  return plan;
}

const OWNER_ROLE = /\broles\/(?:owner|admin)(?![\w.])/;

/**
 * Tirar um dono do projeto é decisão de gente, não de cálculo. A varredura não sabe quem precisa continuar com o
 * controle, e sem nenhum dono ninguém mais administra o projeto: a própria regra pede para manter um ou dois.
 */
export function isOwnerGrant({ ruleId, detail }: Finding): boolean {
  return ruleId === 'SEN-IAM-002' && OWNER_ROLE.test(detail);
}

/** A lista na mesma ordem do plano: primeiro o que ele indica, depois o resto, do mais grave ao mais leve. */
export function planFirst(findings: readonly Finding[], plan: readonly PlanStep[]): Finding[] {
  return [...new Set([...plan.map((step) => step.finding), ...findings])];
}

/** O que cada achado ainda aberto faz com os caminhos abertos. */
type Effects = ReadonlyMap<string, Pick<Effect, 'breaks' | 'closes' | 'helps'>>;

function strongest(candidates: readonly Finding[], effects: Effects): Effect | undefined {
  let best: { readonly effect: Effect; readonly rank: readonly number[] } | undefined;
  for (const finding of candidates) {
    const effect = { finding, ...(effects.get(finding.id) ?? NO_EFFECT) };
    const rank = rankOf(effect);
    // Em empate fica o primeiro: a lista já vem do mais grave para o mais leve.
    if (best === undefined || compare(rank, best.rank) > 0) best = { effect, rank };
  }
  return best?.effect;
}

const NO_EFFECT = { breaks: [], closes: [], helps: [] } as const;

/**
 * A mesma resposta de simular cada achado com `isTargetOpen` e `pathAfterFixes`, mas numa passada só pelas ligações:
 * simular um por um cresce ao quadrado, e um arquivo feito para isso travaria a página. O teste compara os dois jeitos.
 */
function effectsOn(open: readonly AttackPath[], fixed: ReadonlySet<string>): Effects {
  const effects = new Map<string, { breaks: AttackPath[]; closes: AttackPath[]; helps: AttackPath[] }>();
  const effectOf = (id: string) => {
    const known = effects.get(id) ?? { breaks: [], closes: [], helps: [] };
    effects.set(id, known);
    return known;
  };
  for (const path of open) {
    const { alone, together } = whatBreaks(path, fixed);
    const left = path.shorter;
    const isLeftOpen = left !== undefined && isTargetOpen(left, fixed);
    const closesLeft = isLeftOpen ? whatBreaks(left, fixed).alone : undefined;
    for (const id of alone) {
      const effect = effectOf(id);
      effect.breaks.push(path);
      if (closesLeft === undefined || closesLeft.has(id)) effect.closes.push(path);
    }
    for (const id of together) effectOf(id).helps.push(path);
  }
  return effects;
}

/** Quem interrompe o caminho sozinho, contando o que já foi corrigido, e quem ainda precisa de companhia. */
function whatBreaks({ brokenBy, brokenByTogether = [] }: AttackPath, fixed: ReadonlySet<string>): { readonly alone: ReadonlySet<string>; readonly together: ReadonlySet<string> } {
  const alone = new Set(brokenBy);
  const together = new Set<string>();
  for (const group of brokenByTogether) {
    const missing = new Set(group.filter((id) => !fixed.has(id)));
    // O último que falta de um grupo já basta.
    for (const id of missing) (missing.size === 1 ? alone : together).add(id);
  }
  for (const id of alone) together.delete(id);
  return { alone, together };
}

/** De cada achado, os caminhos que dependem dele, sozinho ou em grupo. Uma passada só: num projeto grande são milhares dos dois. */
export function pathsByFinding(paths: readonly AttackPath[]): ReadonlyMap<string, readonly AttackPath[]> {
  const citing = new Map<string, AttackPath[]>();
  for (const path of paths) {
    for (const id of new Set([...path.brokenBy, ...(path.brokenByTogether ?? []).flat()])) {
      const known = citing.get(id);
      if (known === undefined) citing.set(id, [path]);
      else known.push(path);
    }
  }
  return citing;
}

/** Interrompidos por gravidade, da pior para a mais leve; depois os que fecham de vez, os que dependem de mais uma e o peso. */
function rankOf({ finding, breaks, closes, helps }: Effect): number[] {
  return [...SEVERITIES.map((s) => breaks.filter((path) => path.severity === s).length), closes.length, helps.length, SEVERITY_WEIGHT[finding.severity]];
}

function compare(a: readonly number[], b: readonly number[]): number {
  for (const [i, value] of a.entries()) {
    const difference = value - (b[i] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

function reasonFor({ breaks, closes, helps }: Effect, open: readonly AttackPath[], isFirst: boolean, cloud: Cloud): string {
  const [only] = breaks;
  if (only === undefined) {
    if (helps.length > 0) return 'Sozinha não interrompe caminho. Junto com outra correção, sim.';
    return isFirst ? 'É o achado que mais devolve pontos.' : 'Dos que restam, é o que mais devolve pontos.';
  }
  return [interruption(breaks, only, open, isFirst), entranceLeft(breaks.length - closes.length, breaks.length, cloud)].filter(Boolean).join(' ');
}

function interruption(breaks: readonly AttackPath[], only: AttackPath, open: readonly AttackPath[], isFirst: boolean): string {
  const breaksAll = breaks.length === open.length;
  if (breaks.length === 1) {
    if (!breaksAll) return `Interrompe o caminho “${only.title}”.`;
    return isFirst ? `Interrompe o único caminho aberto: “${only.title}”.` : `Interrompe o último caminho aberto: “${only.title}”.`;
  }
  if (breaksAll) return isFirst ? `Interrompe os ${breaks.length} caminhos de uma vez.` : `Interrompe os ${breaks.length} caminhos que restavam.`;
  return `Interrompe ${breaks.length} dos ${open.length} caminhos abertos.`;
}

/** Interromper não é fechar: protegido o projeto, a máquina pode continuar exposta. */
function entranceLeft(shortened: number, broken: number, { target, protectedWord }: Cloud): string {
  if (shortened === 0) return '';
  if (shortened === broken) return `${target} fica ${protectedWord}, mas a máquina continua exposta.`;
  return `Em ${shortened} deles, a máquina continua exposta.`;
}
