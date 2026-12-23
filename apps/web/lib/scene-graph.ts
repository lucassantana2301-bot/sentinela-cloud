import type { AttackPath, Finding, PathNodeKind, Severity } from '@sentinela/core/browser';
import { SEVERITY_RANK } from '@sentinela/core/browser';
import { dependsOn, stateOf } from '../components/attack-map/path-state';
import { layoutPaths } from './path-layout';

/** Um ponto do mapa 3D. `along` vai da internet ao alvo; `across`, de um lado ao outro. Medidas da cena. */
export interface SceneNode {
  readonly id: string;
  readonly kind: PathNodeKind;
  readonly label: string;
  /** O que quem ataca consegue ao chegar aqui. */
  readonly detail: string;
  readonly column: number;
  readonly along: number;
  readonly across: number;
  /** Menor que 1 quando a coluna está cheia. */
  readonly scale: number;
  readonly pathCount: number;
}

export interface SceneEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
}

export interface SceneGraph {
  readonly nodes: readonly SceneNode[];
  readonly edges: readonly SceneEdge[];
  readonly columns: number;
  /** Os pontos de cada caminho, em ordem. */
  readonly routes: ReadonlyMap<string, readonly string[]>;
}

const LENGTH = 42;
const COLUMN = 10.5;
const GAP = 7.6;
/** Distância entre a fila de máquinas e um alvo que a internet alcança direto. */
const ASIDE = 11;
/** Metade da largura do chão que a câmera enquadra. */
const HALF_WIDTH = 17;

/**
 * Onde cada ponto fica. A ordem e as colunas são as do mapa em 2D, então os dois contam a mesma história; o alvo que
 * a internet alcança sem passar por nada vai para o lado, longe do que está no fim da linha.
 */
export function sceneGraph(paths: readonly AttackPath[]): SceneGraph {
  const { nodes, routes, columns } = layoutPaths(paths);
  const details = new Map<string, string>();
  const edges = new Map<string, SceneEdge>();
  const direct = new Set<string>();
  const chains = new Map(paths.map((path) => [path.id, (routes.get(path.id) ?? []).flatMap(({ nodeId }) => nodeId ?? [])]));
  for (const path of paths) {
    const ids = chains.get(path.id) ?? [];
    for (const [i, id] of ids.entries()) {
      if (!details.has(id)) details.set(id, path.steps[i]?.detail ?? '');
      const from = ids[i - 1];
      if (from !== undefined) edges.set(`${from}>${id}`, { id: `${from}>${id}`, from, to: id });
    }
    const target = ids[1];
    if (ids.length === 2 && target !== undefined && columns > 1) direct.add(target);
  }

  const length = Math.min(LENGTH, Math.max(LENGTH / 2, columns * COLUMN));
  const rows = new Map<number, { readonly main: string[]; readonly aside: string[] }>();
  const placeOf = (id: string, column: number) => (direct.has(id) ? Math.round(columns / 2) : column);
  for (const { id, column } of nodes) {
    const row = rows.get(placeOf(id, column)) ?? { main: [], aside: [] };
    row[direct.has(id) ? 'aside' : 'main'].push(id);
    rows.set(placeOf(id, column), row);
  }

  return {
    columns,
    routes: chains,
    edges: [...edges.values()],
    nodes: nodes.map((node): SceneNode => {
      const column = placeOf(node.id, node.column);
      const { main, aside } = rows.get(column) ?? { main: [], aside: [] };
      const { across, scale } = direct.has(node.id) ? besides(aside.indexOf(node.id), aside.length, main.length) : inRow(main.indexOf(node.id), main.length);
      return {
        id: node.id,
        kind: node.kind,
        label: node.label,
        detail: details.get(node.id) ?? '',
        column,
        along: (column / columns - 0.5) * length,
        across,
        scale,
        pathCount: node.pathIds.length,
      };
    }),
  };
}

function inRow(index: number, count: number): { readonly across: number; readonly scale: number } {
  const gap = Math.min(GAP, (HALF_WIDTH * 2) / Math.max(1, count));
  return { across: (index - (count - 1) / 2) * gap, scale: gap / GAP };
}

/** Um de cada lado da fila, cada par mais afastado. */
function besides(index: number, count: number, main: number): { readonly across: number; readonly scale: number } {
  const start = Math.max(ASIDE, inRow(main - 1, main).across + GAP);
  const pairs = Math.ceil(count / 2);
  const gap = pairs < 2 ? 0 : Math.min(GAP, Math.max(3, HALF_WIDTH + 4 - start) / (pairs - 1));
  return { across: (index % 2 === 0 ? 1 : -1) * (start + Math.floor(index / 2) * gap), scale: pairs < 2 ? 1 : Math.min(1, gap / GAP) };
}

/** `open`: quem ataca passa. `cut`: a simulação interrompe aqui. `dead`: fica depois do corte, e ninguém mais chega. */
export type EdgeStatus = 'open' | 'cut' | 'dead';

export interface SceneState {
  readonly edges: ReadonlyMap<string, { readonly status: EdgeStatus; readonly severity: Severity; readonly isDimmed: boolean }>;
  /** Os pontos aonde quem ataca ainda chega. */
  readonly reached: ReadonlySet<string>;
}

/** Como a simulação deixa cada trecho. O corte é o mesmo do mapa em 2D e da lista. */
export function sceneState(
  { routes }: Pick<SceneGraph, 'routes'>,
  paths: readonly AttackPath[],
  { fixedIds, findings, activeFindingId }: { readonly fixedIds: ReadonlySet<string>; readonly findings: ReadonlyMap<string, Finding>; readonly activeFindingId: string | null },
): SceneState {
  const edges = new Map<string, { status: EdgeStatus; severity: Severity; isDimmed: boolean }>();
  const reached = new Set<string>();
  const focused = new Set(paths.filter((path) => activeFindingId !== null && dependsOn(path, activeFindingId)));
  for (const path of paths) {
    const ids = routes.get(path.id) ?? [];
    const { cutAt, left } = stateOf(path, fixedIds, findings);
    const severity = left?.severity ?? path.severity;
    const isDimmed = focused.size > 0 && !focused.has(path);
    for (const [i, id] of ids.entries()) {
      if (cutAt === null || i <= cutAt) reached.add(id);
      const from = ids[i - 1];
      if (from === undefined) continue;
      const segment = i - 1;
      const status: EdgeStatus = cutAt === null || segment < cutAt ? 'open' : segment === cutAt ? 'cut' : 'dead';
      const key = `${from}>${id}`;
      const known = edges.get(key);
      if (known === undefined) {
        edges.set(key, { status, severity, isDimmed });
        continue;
      }
      // Um trecho com vários caminhos vale pelo pior deles que ainda passa.
      const isStronger = STRENGTH[status] - STRENGTH[known.status] || SEVERITY_RANK[severity] - SEVERITY_RANK[known.severity];
      edges.set(key, { ...(isStronger > 0 ? { status, severity } : { status: known.status, severity: known.severity }), isDimmed: known.isDimmed && isDimmed });
    }
  }
  return { edges, reached };
}

const STRENGTH: Readonly<Record<EdgeStatus, number>> = { open: 2, cut: 1, dead: 0 };
