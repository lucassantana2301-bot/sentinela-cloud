import { describe, expect, it } from 'vitest';
import type { LabelBox, Shift } from '../lib/label-layout';
import { separateLabels } from '../lib/label-layout';

const BOUNDS = { left: 0, right: 390, top: 100, bottom: 400 };
const box = (x: number, y: number, width = 100): LabelBox => ({ x, y, width, height: 28 });
const place = (boxes: readonly LabelBox[], previous: readonly Shift[] = []) =>
  separateLabels(boxes, previous, BOUNDS).map(({ x, y }, i) => {
    const { x: atX = 0, y: atY = 0, width = 0, height = 0 } = boxes[i] ?? {};
    return { left: atX + x - width / 2, right: atX + x + width / 2, top: atY + y, bottom: atY + y + height };
  });
const overlaps = (places: ReturnType<typeof place>) =>
  places.flatMap((a, i) => places.slice(i + 1).filter((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));

describe('nomes sobre a cena', () => {
  it('quem não encosta em ninguém fica onde estava', () => {
    expect(separateLabels([box(80, 150), box(300, 150)], [], BOUNDS)).toEqual([{ x: 0, y: 0 }, { x: 0, y: 0 }]);
  });

  it('dois nomes no mesmo lugar se afastam', () => {
    expect(overlaps(place([box(200, 200), box(205, 204)]))).toEqual([]);
  });

  it('sem espaço em cima nem embaixo, o nome vai para o lado', () => {
    const wall = Array.from({ length: 10 }, (_, i) => box(150, 100 + i * 32, 80));
    const places = place([...wall.slice(0, 9), box(170, 200)]);
    expect(overlaps(places)).toEqual([]);
    expect(places.at(-1)?.left).toBeGreaterThanOrEqual(190);
  });

  it('nenhum nome sai da área livre', () => {
    for (const { left, right, top, bottom } of place([box(-50, 0), box(900, 900), box(200, 395)])) {
      expect(left).toBeGreaterThanOrEqual(BOUNDS.left);
      expect(right).toBeLessThanOrEqual(BOUNDS.right);
      expect(top).toBeGreaterThanOrEqual(BOUNDS.top);
      expect(bottom).toBeLessThanOrEqual(BOUNDS.bottom);
    }
  });

  it('entre dois lugares parecidos, fica do lado em que já estava', () => {
    const boxes = [box(200, 200), box(200, 200)];
    expect(separateLabels(boxes, [{ x: 0, y: 0 }, { x: 0, y: -32 }], BOUNDS)[1]?.y).toBe(-32);
    expect(separateLabels(boxes, [{ x: 0, y: 0 }, { x: 0, y: 32 }], BOUNDS)[1]?.y).toBe(32);
  });
});
