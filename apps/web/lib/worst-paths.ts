import type { AttackPath } from '@sentinela/core/browser';
import { SEVERITY_RANK } from '@sentinela/core/browser';

/** Acima disso o mapa, em 2D ou em 3D, vira um emaranhado, e a entrada pela internet some de vista. */
export const MAX_PATHS = 8;

export interface WorstPaths {
  /** Todos, uma vez cada, do mais grave ao mais leve. */
  readonly all: readonly AttackPath[];
  /** Os que cabem no mapa. */
  readonly shown: readonly AttackPath[];
}

export function worstPaths(paths: readonly AttackPath[]): WorstPaths {
  const all = [...new Map(paths.map((path) => [path.id, path])).values()].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);
  return { all, shown: all.slice(0, MAX_PATHS) };
}

/** Pontos com nome que cabem na cena sem um cobrir o outro. O pior caminho sozinho sempre cabe: tem no máximo 12. */
export const MAX_POINTS = 24;

/** Os mais graves que a cena 3D mostra: para no primeiro que passaria do limite de pontos. */
export function scenePaths(paths: readonly AttackPath[]): readonly AttackPath[] {
  const { shown } = worstPaths(paths);
  const points = new Set<string>();
  const over = shown.findIndex((path) => {
    for (const { kind, label } of path.steps) points.add(`${kind}|${label}`);
    return points.size > MAX_POINTS;
  });
  return over === -1 ? shown : shown.slice(0, Math.max(1, over));
}
