import type { RouteStop } from '../../lib/path-layout';

/** O SVG vai de 0 a WIDTH e estica até a largura real: nada precisa ser medido, e o HTML do build já sai certo. */
export const WIDTH = 1000;
/** A linha começa antes do zero, atrás do bloco da internet, e atravessa o vão entre ele e o projeto. */
const OUTSIDE = -80;
/** Parte de cada coluna que fica com o cartão; o resto é das curvas. */
const CARD_SHARE = 0.76;
/** Com poucas colunas o cartão não cresce além disso: quem estica é a linha. */
const WIDEST_CARD = 240;
/** Vão da interrupção em px, para uma largura típica do mapa. */
const GAP = 20;
const TYPICAL_WIDTH = 760;

export type Point = readonly [x: number, y: number];
type Curve = readonly [Point, Point, Point, Point];

export interface RouteShape {
  /** A linha inteira, da internet ao alvo. */
  readonly whole: string;
  /** A linha sem o trecho de fora do projeto. */
  readonly inside: string;
  /** O que quem ataca ainda percorre. */
  readonly reached: string;
  /** O resto da linha depois da interrupção; vazio quando o caminho está aberto. */
  readonly beyond: string;
  /** As duas pontas do trecho interrompido. */
  readonly gap: readonly Point[];
}

export function columnSpan(column: number, columns: number): { readonly left: number; readonly right: number } {
  const right = (column * WIDTH) / columns;
  return { left: right - Math.min((CARD_SHARE * WIDTH) / columns, WIDEST_CARD), right };
}

/** `cutAt` é o trecho interrompido: 0 liga a entrada ao ponto seguinte. */
export function drawRoute(stops: readonly RouteStop[], columns: number, cutAt: number | null): RouteShape {
  let outside = '';
  let border = '';
  let drawn = '';
  let reached: string | null = null;
  let beyond = '';
  let gap: readonly Point[] = [];
  let step = -1;

  stops.forEach((stop, i) => {
    if (stop.nodeId !== null) step += 1;
    const previous = stops[i - 1];
    const { left, right } = columnSpan(stop.column, columns);
    if (previous === undefined) {
      border = `M${dot([right, stop.leave])}`;
      outside = stop.column === 0 ? `M${dot([OUTSIDE, stop.leave])}L${dot([right, stop.leave])}` : border;
      return;
    }
    const curve = curveBetween([columnSpan(previous.column, columns).right, previous.leave], [left, stop.enter]);
    const across = i < stops.length - 1 ? `L${dot([right, stop.leave])}` : '';
    if (cutAt !== null && stop.nodeId !== null && step === cutAt + 1) {
      const half = gapShare(curve) / 2;
      const [head] = split(curve, 0.5 - half);
      const [, tail] = split(curve, 0.5 + half);
      gap = [head[3], tail[0]];
      reached = drawn + trace(head);
      beyond = `M${dot(tail[0])}${trace(tail)}${across}`;
    } else if (beyond !== '') {
      beyond += trace(curve) + across;
    }
    drawn += trace(curve) + across;
  });
  return { whole: outside + drawn, inside: border + drawn, reached: outside + (reached ?? drawn), beyond, gap };
}

const round = (value: number) => Math.round(value * 10) / 10;
const dot = ([x, y]: Point) => `${round(x)} ${round(y)}`;
const trace = ([, a, b, end]: Curve) => `C${dot(a)} ${dot(b)} ${dot(end)}`;
const mix = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

function curveBetween(from: Point, to: Point): Curve {
  const middle = (from[0] + to[0]) / 2;
  return [from, [middle, from[1]], [middle, to[1]], to];
}

/** Divide a curva em `t` (De Casteljau). */
function split([a, b, c, d]: Curve, t: number): readonly [Curve, Curve] {
  const [ab, bc, cd] = [mix(a, b, t), mix(b, c, t), mix(c, d, t)];
  const [abc, bcd] = [mix(ab, bc, t), mix(bc, cd, t)];
  const middle = mix(abc, bcd, t);
  return [
    [a, ab, abc, middle],
    [middle, bcd, cd, d],
  ];
}

/** De um ponto até o meio do caminho para o outro, em px, para uma largura típica do mapa. */
export const halfway = (from: Point, to: Point): Point => [((to[0] - from[0]) * TYPICAL_WIDTH) / WIDTH / 2, (to[1] - from[1]) / 2];

/** Parte da curva que dá um vão de tamanho parecido em trechos retos e íngremes. */
function gapShare([from, , , to]: Curve): number {
  const speed = Math.hypot(0.75 * (to[0] - from[0]) * (TYPICAL_WIDTH / WIDTH), 1.5 * (to[1] - from[1]));
  return Math.min(0.6, GAP / Math.max(1, speed));
}
