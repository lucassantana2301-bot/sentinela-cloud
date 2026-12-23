import type { AttackPath, Finding, ScanResult, Severity } from '@sentinela/core';
import { atOrAbove, compareScans, SEVERITY_RANK } from '@sentinela/core';
import type { Alert, Issues } from '@sentinela/notify';
import { buildAlert, buildFlappingAlert, gapsIn, isUnrated, newGaps } from '@sentinela/notify';

/*
 * O ritmo dos avisos: o que se repete sem parar vira ruído, e a pessoa desliga o celular justo quando importa.
 * Só espera o que já foi contado. Falha nova, piora e dono novo saem sempre na hora.
 */

export const DAY_MS = 24 * 60 * 60_000;
export const WEEK_MS = 7 * DAY_MS;
/** Idas e voltas em um dia até a falha passar a ter só um resumo por dia. */
const MAX_TRIPS = 3;

/** Uma falha ou um caminho que já fechou ao menos uma vez há pouco tempo. */
export interface Trip {
  readonly id: string;
  /** Ausente quando é caminho. */
  readonly ruleId?: string | undefined;
  /** O pior jeito em que já esteve aberta. Voltar pior do que isto é piora, não repetição. */
  readonly severity: Severity;
  readonly exposes?: readonly string[] | undefined;
  /** Quando voltou a abrir. */
  readonly returns: readonly number[];
  readonly changedAt: number;
  /** Quando o celular soube que ela abre e fecha. Presente = em silêncio, com resumo diário. */
  readonly toldAt?: number | undefined;
}

export interface Pace {
  /** Quando o celular soube de cada recurso não lido e de cada acesso sem avaliação. */
  readonly gaps: Readonly<Record<string, number>>;
  readonly trips: readonly Trip[];
}

export const NO_PACE: Pace = { gaps: {}, trips: [] };

export interface Plan {
  readonly alerts: readonly Alert[];
  /** O ritmo depois que estes avisos chegarem. */
  readonly pace: Pace;
}

export function planAlerts(previous: ScanResult, current: ScanResult, pace: Pace, now: number): Plan {
  const moved = moveTrips(previous, current, pace.trips, now);
  const gaps = dueGaps(previous, current, pace, now);
  const change = buildAlert(previous, current, { quiet: moved.quiet, gaps });
  const summary = summarize(moved.trips, current, now);
  return {
    alerts: [...(change === null ? [] : [change]), ...summary.alerts],
    pace: { gaps: change === null ? pace.gaps : markGaps(current, gaps, pace, now), trips: summary.trips },
  };
}

/** Depois do aviso de início, que conta tudo o que ficou sem resposta. */
export function paceAfterStart(current: ScanResult, pace: Pace, now: number): Pace {
  return { ...pace, gaps: markGaps(current, gapsIn(current), pace, now) };
}

/** Relógio que voltou não pode calar nada: conta como muito tempo. */
export function elapsed(since: number | undefined, now: number): number {
  return since === undefined || since > now ? Number.POSITIVE_INFINITY : now - since;
}

/** Leitura incompleta do mesmo recurso: no máximo uma vez por dia, e de novo depois de uma semana seguida. */
function dueGaps(previous: ScanResult, current: ScanResult, { gaps }: Pace, now: number): string[] {
  const fresh = newGaps(previous, current).filter((gap) => elapsed(gaps[gap], now) >= DAY_MS);
  const stale = gapsIn(current).filter((gap) => !isUnrated(gap) && !fresh.includes(gap) && elapsed(gaps[gap], now) >= WEEK_MS);
  return [...fresh, ...stale];
}

/** Todo aviso diz quantos recursos faltam ler; do acesso sem avaliação, só o que é da vez. */
function markGaps(current: ScanResult, told: readonly string[], { gaps }: Pace, now: number): Record<string, number> {
  const recent = Object.entries(gaps).filter(([, toldAt]) => elapsed(toldAt, now) < WEEK_MS);
  const seen = [...told, ...gapsIn(current).filter((gap) => !isUnrated(gap))].map((gap) => [gap, now] as const);
  return Object.fromEntries([...recent, ...seen]);
}

type Serious = Finding | AttackPath;

function moveTrips(previous: ScanResult, current: ScanResult, known: readonly Trip[], now: number) {
  const { findings, paths } = compareScans(previous, current);
  const closed: readonly Serious[] = [...atOrAbove(findings.fixed, 'alta'), ...paths.closed, ...paths.shortened.map(({ before }) => before)];
  const opened: readonly Serious[] = [...atOrAbove(findings.opened, 'alta'), ...paths.opened];
  const trips = new Map(known.filter((trip) => isRecent(trip, now)).map((trip) => [trip.id, trip]));

  for (const item of [...findings.worsened, ...paths.worsened].map(({ after }) => after)) {
    const trip = trips.get(item.id);
    if (trip !== undefined) trips.set(item.id, widened(trip, item));
  }
  for (const item of closed) {
    trips.set(item.id, { ...widened(trips.get(item.id) ?? newTrip(item, now), item), changedAt: now });
  }
  const quiet = new Set<string>();
  for (const item of opened) {
    const trip = trips.get(item.id);
    if (trip === undefined) continue;
    if (isWorse(trip, item)) {
      // Voltou pior: é notícia, e a conta recomeça.
      trips.delete(item.id);
      continue;
    }
    trips.set(item.id, { ...trip, returns: [...trip.returns.filter((at) => elapsed(at, now) < DAY_MS), now], changedAt: now });
  }
  for (const trip of trips.values()) if (isFlapping(trip)) quiet.add(trip.id);
  return { trips: [...trips.values()], quiet };
}

function isFlapping({ toldAt, returns }: Trip): boolean {
  return toldAt !== undefined || returns.length >= MAX_TRIPS;
}

function isRecent({ toldAt, changedAt }: Trip, now: number): boolean {
  return toldAt !== undefined || elapsed(changedAt, now) < DAY_MS;
}

/** O aviso de que começou, e depois um resumo por dia, até passar um dia inteiro sem mudar. */
function summarize(trips: readonly Trip[], current: ScanResult, now: number): { readonly alerts: Alert[]; readonly trips: Trip[] } {
  const due = trips.filter((trip) => isFlapping(trip) && elapsed(trip.toldAt, now) >= DAY_MS);
  const ongoing = due.filter(({ toldAt, changedAt }) => toldAt === undefined || changedAt > toldAt);
  const ended = due.filter((trip) => !ongoing.includes(trip));
  const open = new Set([...current.findings, ...current.attackPaths].map(({ id }) => id));
  const alertAbout = (some: readonly Trip[], goesOn: boolean): Alert[] =>
    some.length === 0
      ? []
      : [buildFlappingAlert({ open: issues(some.filter(({ id }) => open.has(id))), closed: issues(some.filter(({ id }) => !open.has(id))) }, goesOn)];
  return {
    alerts: [...alertAbout(ongoing, true), ...alertAbout(ended, false)],
    trips: trips.filter((trip) => !ended.includes(trip)).map((trip) => (ongoing.includes(trip) ? { ...trip, toldAt: now } : trip)),
  };
}

function issues(trips: readonly Trip[]): Issues {
  return {
    findings: trips.flatMap(({ ruleId, severity }) => (ruleId === undefined ? [] : [{ ruleId, severity }])),
    paths: trips.filter(({ ruleId }) => ruleId === undefined),
  };
}

function newTrip(item: Serious, now: number): Trip {
  return { id: item.id, severity: item.severity, ...('ruleId' in item ? { ruleId: item.ruleId } : {}), returns: [], changedAt: now };
}

function widened(trip: Trip, item: Serious): Trip {
  const exposes = [...new Set([...(trip.exposes ?? []), ...exposesOf(item)])];
  return { ...trip, severity: SEVERITY_RANK[item.severity] > SEVERITY_RANK[trip.severity] ? item.severity : trip.severity, exposes };
}

function isWorse({ severity, exposes = [] }: Trip, item: Serious): boolean {
  const known = new Set(exposes);
  return SEVERITY_RANK[item.severity] > SEVERITY_RANK[severity] || exposesOf(item).some((part) => !known.has(part));
}

function exposesOf(item: Serious): readonly string[] {
  return 'exposes' in item ? (item.exposes ?? []) : [];
}
