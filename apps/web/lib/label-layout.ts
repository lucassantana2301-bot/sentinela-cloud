/** Um nome sobre a cena: centro na horizontal, topo na vertical. */
export interface LabelBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Bounds {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/** Quanto um nome saiu do lugar dele. */
export interface Shift {
  readonly x: number;
  readonly y: number;
}

interface Placed {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

const SPACE = 4;

/**
 * Afasta os nomes que ficariam por cima de outro: para cima ou para baixo e, se não couber, para o lado. A ordem é
 * fixa, e entre dois lugares livres ganha o mais perto de onde o nome já estava: com a câmera se mexendo, eles não
 * ficam pulando.
 */
export function separateLabels(boxes: readonly LabelBox[], previous: readonly Shift[], bounds: Bounds): Shift[] {
  const placed: Placed[] = [];
  return boxes.map((box, index) => {
    const [lowX, highX] = [bounds.left + box.width / 2, bounds.right - box.width / 2];
    const [lowY, highY] = [bounds.top, bounds.bottom - box.height];
    const wanted = { x: clamp(box.x, lowX, highX), y: clamp(box.y, lowY, highY) };
    const isFree = ({ x, y }: Shift) =>
      x >= lowX && x <= highX && y >= lowY && y <= highY && placed.every((other) => !touches(other, { left: x - box.width / 2, right: x + box.width / 2, top: y, bottom: y + box.height }));
    const known = previous[index] ?? { x: 0, y: 0 };
    const cost = ({ x, y }: Shift) => distance(x - wanted.x, y - wanted.y) + distance(x - box.x - known.x, y - box.y - known.y) * 0.5;
    const nearest = (places: readonly Shift[]) => places.filter(isFree).reduce<Shift | undefined>((best, next) => (best === undefined || cost(next) < cost(best) ? next : best), undefined);
    const spot =
      nearest([wanted, ...placed.flatMap((other) => [{ x: wanted.x, y: other.bottom + SPACE }, { x: wanted.x, y: other.top - box.height - SPACE }])]) ??
      nearest(placed.flatMap((other) => [{ x: other.right + SPACE + box.width / 2, y: wanted.y }, { x: other.left - SPACE - box.width / 2, y: wanted.y }])) ??
      wanted;
    placed.push({ left: spot.x - box.width / 2, right: spot.x + box.width / 2, top: spot.y, bottom: spot.y + box.height });
    return { x: spot.x - box.x, y: spot.y - box.y };
  });
}

/** Encosta, ou fica a menos do espaço combinado. A folga de meio ponto absorve o arredondamento. */
const touches = (a: Placed, b: Placed): boolean => {
  const near = SPACE - 0.5;
  return a.left < b.right + near && b.left < a.right + near && a.top < b.bottom + near && b.top < a.bottom + near;
};
const distance = (x: number, y: number): number => Math.abs(x) + Math.abs(y);
const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));
