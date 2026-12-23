import type { AttackPath, PathNodeKind, PathStep } from '@sentinela/core/browser';

/** Medidas verticais em px, com fonte de 16px. A tela converte para rem. */
const CARD = 68;
const COMPACT_CARD = 50;
/** Com mais cartões que isso numa coluna, o de uma linha só evita um mapa alto demais. */
const TALL_COLUMN = 7;
const ROW_GAP = 22;
const COMPACT_ROW_GAP = 14;
const LINE_GAP = 5;
/** O feixe de linhas precisa caber na lateral do menor cartão. */
const MAX_BUNDLE = 34;
/** Diferença de altura entre as pontas de um feixe que some se ele for deslocado. */
const MAX_SLIP = 8;
const SWEEPS = 16;

export interface MapNode {
  readonly id: string;
  readonly kind: PathNodeKind;
  readonly label: string;
  readonly column: number;
  /** Centro do cartão. */
  readonly y: number;
  readonly pathIds: readonly string[];
}

/** Passagem de uma linha por uma coluna: `nodeId` é nulo quando ela só atravessa, sem parar num ponto. */
export interface RouteStop {
  readonly column: number;
  readonly nodeId: string | null;
  readonly enter: number;
  readonly leave: number;
}

export interface PathLayout {
  /** Colunas à direita da internet, que fica na coluna 0. */
  readonly columns: number;
  readonly height: number;
  readonly compact: boolean;
  /** Altura de cada cartão. */
  readonly card: number;
  /** Em ordem de leitura: por coluna, de cima para baixo. */
  readonly nodes: readonly MapNode[];
  readonly routes: ReadonlyMap<string, readonly RouteStop[]>;
}

interface Vertex {
  readonly id: string;
  readonly step: PathStep;
  readonly before: Set<Vertex>;
  readonly after: Set<Vertex>;
  readonly pathIds: string[];
  column: number;
}

/** Um lugar numa coluna: um ponto do mapa ou, sem `vertex`, a passagem de uma linha longa. */
interface Slot {
  readonly vertex: Vertex | null;
  readonly column: number;
  /** Vizinhos e quantas linhas vão até eles. */
  readonly left: Map<Slot, number>;
  readonly right: Map<Slot, number>;
  /** Índices dos caminhos que passam por aqui. */
  readonly lines: number[];
  y: number;
}

/** Os lugares de um caminho, um por coluna. */
type Track = readonly Slot[];
type Distance = (above: Slot, below: Slot) => number;

export function layoutPaths(paths: readonly AttackPath[]): PathLayout {
  const vertices = new Map<string, Vertex>();
  const chains = paths.map((path) => connect(vertices, path));
  const count = assignColumns([...vertices.values()]);
  const { columns, tracks } = fillColumns(chains, count);
  const ordered = leadOnTop(untangle(columns), tracks[0]);

  const inside = ordered.slice(1);
  const compact = inside.some((column) => column.filter((slot) => slot.vertex !== null).length > TALL_COLUMN);
  const busiest = Math.max(1, ...inside.flat().map((slot) => slot.lines.length));
  const lineGap = Math.min(LINE_GAP, MAX_BUNDLE / Math.max(1, busiest - 1));
  const card = compact ? COMPACT_CARD : CARD;
  const sizeOf = (slot: Slot) => (slot.vertex === null ? (slot.lines.length - 1) * lineGap : card);
  const height = align(ordered, tracks, sizeOf, compact ? COMPACT_ROW_GAP : ROW_GAP);
  const stops = routeLines(tracks, lineGap);

  return {
    columns: Math.max(1, count - 1),
    height,
    compact,
    card,
    nodes: ordered.flat().flatMap(({ vertex, column, y }): MapNode[] =>
      vertex === null ? [] : [{ id: vertex.id, kind: vertex.step.kind, label: vertex.step.label, column, y, pathIds: vertex.pathIds }],
    ),
    routes: new Map(paths.map((path, line) => [path.id, stops[line] ?? []])),
  };
}

/** Mesmo tipo e nome é o mesmo ponto, para o mapa mostrar onde os caminhos se encontram. */
function connect(vertices: Map<string, Vertex>, path: AttackPath): Vertex[] {
  const chain: Vertex[] = [];
  for (const step of path.steps) {
    const previous = chain.at(-1);
    const vertex = vertexFor(vertices, step, previous);
    if (previous !== undefined) {
      previous.after.add(vertex);
      vertex.before.add(previous);
    }
    vertex.pathIds.push(path.id);
    chain.push(vertex);
  }
  return chain;
}

/** Se reaproveitar o ponto obrigasse uma linha a voltar para a esquerda, ele aparece de novo mais à frente. */
function vertexFor(vertices: Map<string, Vertex>, step: PathStep, previous: Vertex | undefined): Vertex {
  for (let copy = 0; ; copy++) {
    const id = [step.kind, copy, step.label].join('|');
    const known = vertices.get(id);
    if (known === undefined) {
      const vertex: Vertex = { id, step, before: new Set(), after: new Set(), pathIds: [], column: 0 };
      vertices.set(id, vertex);
      return vertex;
    }
    if (previous === undefined || !reaches(known, previous)) return known;
  }
}

function reaches(from: Vertex, target: Vertex): boolean {
  const seen = new Set([from]);
  for (const vertex of seen) {
    if (vertex === target) return true;
    for (const next of vertex.after) seen.add(next);
  }
  return false;
}

const isOrigin = (vertex: Vertex) => vertex.step.kind === 'internet' && vertex.before.size === 0;

/**
 * Internet na coluna 0 e alvos na última. No meio, cada ponto procura a coluna do seu tipo,
 * para firewalls ficarem com firewalls e máquinas com máquinas quando os caminhos têm tamanhos diferentes.
 */
function assignColumns(vertices: readonly Vertex[]): number {
  const waiting = new Map(vertices.map((vertex) => [vertex, vertex.before.size]));
  const order = vertices.filter((vertex) => vertex.before.size === 0);
  for (const vertex of order) {
    vertex.column = isOrigin(vertex) ? 0 : Math.max(1, ...[...vertex.before].map((v) => v.column + 1));
    for (const next of vertex.after) {
      const left = (waiting.get(next) ?? 0) - 1;
      waiting.set(next, left);
      if (left === 0) order.push(next);
    }
  }
  const last = Math.max(0, ...order.map((vertex) => vertex.column));

  const latest = new Map<Vertex, number>();
  for (const vertex of [...order].reverse()) {
    latest.set(vertex, Math.min(last, ...[...vertex.after].map((v) => (latest.get(v) ?? last) - 1)));
  }
  const home = new Map<PathNodeKind, number>();
  for (const vertex of order) {
    if (vertex.column !== latest.get(vertex)) continue;
    home.set(vertex.step.kind, Math.min(vertex.column, home.get(vertex.step.kind) ?? last));
  }
  for (const vertex of order) {
    if (isOrigin(vertex)) continue;
    const earliest = Math.max(vertex.column, ...[...vertex.before].map((v) => v.column + 1));
    const wanted = vertex.after.size === 0 ? last : (home.get(vertex.step.kind) ?? earliest);
    vertex.column = Math.min(Math.max(wanted, earliest), latest.get(vertex) ?? last);
  }
  return last + 1;
}

/** Cada linha ocupa um lugar em todas as colunas por onde passa; assim nenhuma cruza um cartão. */
function fillColumns(chains: readonly (readonly Vertex[])[], count: number): { columns: Slot[][]; tracks: Track[] } {
  const columns = Array.from({ length: count }, (): Slot[] => []);
  const slots = new Map<string, Slot>();
  const slotFor = (id: string, column: number, vertex: Vertex | null): Slot => {
    const known = slots.get(id);
    if (known !== undefined) return known;
    const slot: Slot = { vertex, column, left: new Map(), right: new Map(), lines: [], y: 0 };
    slots.set(id, slot);
    columns[column]?.push(slot);
    return slot;
  };

  const tracks = chains.map((chain, line) => {
    const track = chain.flatMap((vertex, i) => {
      const previous = chain[i - 1];
      const passing: Slot[] = [];
      for (let column = (previous?.column ?? vertex.column) + 1; column < vertex.column; column++) {
        passing.push(slotFor([previous?.id, vertex.id, column].join('>'), column, null));
      }
      return [...passing, slotFor(vertex.id, vertex.column, vertex)];
    });
    track.forEach((slot, i) => {
      slot.lines.push(line);
      const next = track[i + 1];
      if (next === undefined) return;
      slot.right.set(next, (slot.right.get(next) ?? 0) + 1);
      next.left.set(slot, (next.left.get(slot) ?? 0) + 1);
    });
    return track;
  });
  return { columns, tracks };
}

/**
 * Ordena cada coluna pela posição média dos vizinhos, ida e volta, e fica com a versão de menos cruzamentos.
 * Inverter os empates a cada duas passadas tira a busca de becos sem saída.
 */
function untangle(columns: Slot[][]): Slot[][] {
  let best = columns;
  let fewest = countCrossings(columns);
  let current = columns;
  for (let sweep = 0; sweep < SWEEPS && fewest > 0; sweep++) {
    current = sortByNeighbors(current, sweep % 2 === 0 ? 'right' : 'left', sweep % 4 > 1 ? -1 : 1);
    const count = countCrossings(current);
    if (count < fewest) [best, fewest] = [current, count];
  }
  return best;
}

function sortByNeighbors(columns: readonly Slot[][], side: 'left' | 'right', tie: 1 | -1): Slot[][] {
  const sorted = [...columns];
  const indexes = sorted.map((_, i) => i);
  for (const index of side === 'left' ? indexes : indexes.reverse()) {
    const rank = rankOf(sorted[side === 'left' ? index - 1 : index + 1] ?? []);
    const wanted = (sorted[index] ?? []).map((slot, i) => {
      const neighbors = [...slot[side].keys()];
      return { slot, i, at: neighbors.length === 0 ? i : neighbors.reduce((sum, n) => sum + (rank.get(n) ?? 0), 0) / neighbors.length };
    });
    sorted[index] = wanted.sort((a, b) => a.at - b.at || (a.i - b.i) * tie).map(({ slot }) => slot);
  }
  return sorted;
}

const rankOf = (column: readonly Slot[]) => new Map(column.map((slot, i) => [slot, i]));

/** Conta linhas, não ligações: cruzar um feixe de cinco incomoda cinco vezes mais. */
function countCrossings(columns: readonly (readonly Slot[])[]): number {
  let total = 0;
  columns.forEach((column, index) => {
    const rank = rankOf(columns[index + 1] ?? []);
    const links = column.flatMap((slot, from) => [...slot.right].map(([to, lines]) => ({ from, to: rank.get(to) ?? 0, lines })));
    links.forEach((a, i) => {
      for (const b of links.slice(i + 1)) if ((a.from - b.from) * (a.to - b.to) < 0) total += a.lines * b.lines;
    });
  });
  return total;
}

/** De cabeça para baixo o mapa cruza igual, então o primeiro caminho, o mais grave, fica na metade de cima. */
function leadOnTop(columns: Slot[][], lead: Track | undefined): Slot[][] {
  const targets = columns.at(-1) ?? [];
  const position = targets.findIndex((slot) => slot === lead?.at(-1));
  return position > (targets.length - 1) / 2 ? columns.map((column) => [...column].reverse()) : columns;
}

/** Leva cada lugar para a altura dos vizinhos, para as linhas saírem retas. Devolve a altura total. */
function align(columns: readonly Slot[][], tracks: readonly Track[], sizeOf: (slot: Slot) => number, gap: number): number {
  const inside = columns.slice(1);
  const slots = inside.flat();
  const distance: Distance = (above, below) => (sizeOf(above) + sizeOf(below)) / 2 + gap;
  for (const column of inside) settle(column, () => [{ y: 0, weight: 1 }], distance);
  for (let sweep = 0; sweep < SWEEPS * 2; sweep++) {
    for (const column of sweep % 2 === 0 ? [...inside].reverse() : inside) settle(column, pullsOf, distance);
  }
  for (const track of tracks) straighten(track, columns, distance);
  settle(inside.at(-1) ?? [], pullsOf, distance);

  const top = Math.min(...slots.map((slot) => slot.y - sizeOf(slot) / 2));
  for (const slot of slots) slot.y = Math.round(slot.y - top);
  const height = Math.max(CARD, ...slots.map((slot) => Math.ceil(slot.y + sizeOf(slot) / 2)));
  for (const slot of columns[0] ?? []) slot.y = height / 2;
  return height;
}

interface Pull {
  readonly y: number;
  readonly weight: number;
}

/** A internet ocupa a altura toda do mapa, então não puxa ninguém. */
function pullsOf(slot: Slot): Pull[] {
  const pulls = [...slot.left, ...slot.right].filter(([neighbor]) => neighbor.column > 0).map(([{ y }, weight]) => ({ y, weight }));
  return pulls.length === 0 ? [{ y: slot.y, weight: 1 }] : pulls;
}

/**
 * Posições mais perto dos vizinhos que respeitam a ordem e a distância mínima. Quem não cabe onde queria
 * vira um bloco com o de cima. A mediana alinha com alguém; a média deixaria todas as linhas um pouco tortas.
 */
function settle(column: readonly Slot[], pulls: (slot: Slot) => readonly Pull[], distance: Distance): void {
  const blocks: { pulls: Pull[]; level: number; size: number }[] = [];
  const offsets: number[] = [];
  column.forEach((slot, i) => {
    const previous = column[i - 1];
    const offset = previous === undefined ? 0 : (offsets[i - 1] ?? 0) + distance(previous, slot);
    offsets.push(offset);
    const own = pulls(slot).map(({ y, weight }) => ({ y: y - offset, weight }));
    let block = { pulls: own, level: median(own), size: 1 };
    for (let last = blocks.at(-1); last !== undefined && last.level > block.level; last = blocks.at(-1)) {
      const together = [...last.pulls, ...block.pulls];
      block = { pulls: together, level: median(together), size: last.size + block.size };
      blocks.pop();
    }
    blocks.push(block);
  });
  const levels = blocks.flatMap(({ level, size }) => Array.from({ length: size }, () => level));
  column.forEach((slot, i) => {
    slot.y = (levels[i] ?? 0) + (offsets[i] ?? 0);
  });
}

/** Mediana ponderada. Com pesos iguais dos dois lados, fica no meio do intervalo. */
function median(pulls: readonly Pull[]): number {
  const sorted = [...pulls].sort((a, b) => a.y - b.y);
  const half = sorted.reduce((sum, { weight }) => sum + weight, 0) / 2;
  let seen = 0;
  for (const [i, { y, weight }] of sorted.entries()) {
    seen += weight;
    if (seen > half) return y;
    if (seen === half) return (y + (sorted[i + 1]?.y ?? y)) / 2;
  }
  return 0;
}

/** Uma linha longa faz uma curva só, perto de onde sai, em vez de descer em degraus. */
function straighten(track: Track, columns: readonly Slot[][], distance: Distance): void {
  track.forEach((end, i) => {
    if (end.vertex === null) return;
    const lanes: Slot[] = [];
    for (let lane = track[i - 1]; lane?.vertex === null; lane = track[i - 1 - lanes.length]) lanes.push(lane);
    let top = -Infinity;
    let bottom = Infinity;
    for (const lane of lanes) {
      const column = columns[lane.column] ?? [];
      const [above, below] = [column[column.indexOf(lane) - 1], column[column.indexOf(lane) + 1]];
      if (above !== undefined) top = Math.max(top, above.y + distance(above, lane));
      if (below !== undefined) bottom = Math.min(bottom, below.y - distance(lane, below));
    }
    if (top <= bottom) for (const lane of lanes) lane.y = Math.min(Math.max(end.y, top), bottom);
  });
}

/**
 * Em que altura cada linha chega e sai de cada cartão. Num feixe, quem vai mais para cima depois já passa por cima,
 * como numa linha de metrô, para as linhas não se torcerem.
 */
function routeLines(tracks: readonly Track[], lineGap: number): RouteStop[][] {
  const heightAt = (line: number, column: number) => tracks[line]?.find((slot) => slot.column === column)?.y;
  const byDestination = (a: number, b: number, from: number): number => {
    for (let column = from; heightAt(a, column) !== undefined; column++) {
      const difference = (heightAt(a, column) ?? 0) - (heightAt(b, column) ?? 0);
      if (difference !== 0) return difference;
    }
    return a - b;
  };
  /** Posição da linha no feixe, a partir do centro do cartão. */
  const port = (slot: Slot, line: number, side: -1 | 1): number => {
    const beside = (other: number) => heightAt(other, slot.column + side);
    const bundle = slot.lines.filter((other) => beside(other) !== undefined);
    bundle.sort((a, b) => (side === -1 ? (beside(a) ?? 0) - (beside(b) ?? 0) : 0) || byDestination(a, b, slot.column + 1));
    return bundle.length === 0 ? 0 : (bundle.indexOf(line) - (bundle.length - 1) / 2) * lineGap;
  };
  const enter = (slot: Slot, line: number) => slot.y + port(slot, line, -1);
  const leave = (slot: Slot, line: number) => slot.y + port(slot, line, 1);

  return tracks.map((track, line) =>
    track.map((slot, i): RouteStop => {
      const next = track[i + 1];
      const stop = { column: slot.column, nodeId: slot.vertex?.id ?? null, enter: enter(slot, line) };
      if (next === undefined || slot.vertex === null) return { ...stop, leave: stop.enter };
      // A internet ocupa a altura toda: dela, a linha já sai na altura em que vai chegar.
      if (slot.column === 0) return { ...stop, leave: enter(next, line) };
      // Entre cartões na mesma altura, desloca o feixe inteiro por trás do cartão para a linha sair reta.
      const slips = slot.lines.flatMap((other) => {
        const after = tracks[other]?.find((candidate) => candidate.column === slot.column + 1);
        return after === undefined ? [] : [enter(after, other) - leave(slot, other)];
      });
      const slip = slips.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a), Infinity);
      return { ...stop, leave: leave(slot, line) + (Math.abs(slip) <= MAX_SLIP ? slip : 0) };
    }),
  );
}

const ARROWS: Readonly<Record<string, readonly [columns: number, rows: number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** Índice do ponto para onde a seta leva o foco: o vizinho na coluna ou, na coluna ao lado, o de altura mais próxima. */
export function nodeTowards(nodes: readonly MapNode[], from: number, key: string): number | null {
  const current = nodes[from];
  const arrow = ARROWS[key];
  if (current === undefined || arrow === undefined) return null;
  const [columns, rows] = arrow;
  if (rows !== 0) return nodes[from + rows]?.column === current.column ? from + rows : null;
  const side = nodes.map((node, index) => ({ index, columns: (node.column - current.column) * columns, rows: Math.abs(node.y - current.y) }));
  const nearest = side.filter((node) => node.columns > 0).sort((a, b) => a.columns - b.columns || a.rows - b.rows)[0];
  return nearest?.index ?? null;
}
