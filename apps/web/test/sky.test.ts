import { describe, expect, it } from 'vitest';
import { billows } from '../components/scene/sky';

const CUBE = 48;
const cube = billows();
const at = (x: number, y: number, z: number) => cube[z * CUBE * CUBE + y * CUBE + x] ?? Number.NaN;

describe('matéria das nuvens', () => {
  it('preenche o cubo, com cheios e vazios', () => {
    expect(cube).toHaveLength(CUBE ** 3);
    expect(Math.max(...cube)).toBeGreaterThan(200);
    expect(Math.min(...cube)).toBeLessThan(60);
  });

  it('é sempre a mesma: a varredura não muda de desenho a cada visita', () => {
    expect(billows()).toEqual(cube);
  });

  it('repete sem emenda: atravessar a borda não salta mais do que andar no meio', () => {
    const jumps = (step: (i: number, j: number) => number) => Math.max(...Array.from({ length: CUBE * CUBE }, (_, i) => step(i % CUBE, Math.floor(i / CUBE))));
    const inside = jumps((a, b) => Math.abs(at(23, a, b) - at(24, a, b)));
    for (const border of [jumps((a, b) => Math.abs(at(CUBE - 1, a, b) - at(0, a, b))), jumps((a, b) => Math.abs(at(a, CUBE - 1, b) - at(a, 0, b))), jumps((a, b) => Math.abs(at(a, b, CUBE - 1) - at(a, b, 0)))]) {
      expect(border).toBeLessThanOrEqual(inside * 1.6);
    }
  });
});
