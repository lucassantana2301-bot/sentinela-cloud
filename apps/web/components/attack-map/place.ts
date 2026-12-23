import type { CSSProperties } from 'react';
import type { MapNode } from '../../lib/path-layout';
import type { Point } from './route-shape';
import { columnSpan, WIDTH } from './route-shape';

/** No mapa, a largura é porcentagem e a altura é rem: acompanha o espaço e o tamanho da fonte sem medir nada. */
const percent = (x: number) => `${Math.round((x / WIDTH) * 10_000) / 100}%`;
export const rem = (px: number) => `${px / 16}rem`;

export const place = ([x, y]: Point): CSSProperties => ({ left: percent(x), top: rem(y) });

/** Lugar de um cartão: a altura vem de fora, igual para todos. */
export function span({ column, y }: MapNode, columns: number): CSSProperties {
  const { left, right } = columnSpan(column, columns);
  return { ...place([left, y]), width: percent(right - left) };
}
