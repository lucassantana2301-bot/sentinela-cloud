/** Duração da contagem da nota. */
export const MOVE_MS = 700;

/** Começa depressa e chega devagar. */
export function easeOut(progress: number): number {
  return 1 - (1 - progress) ** 3;
}

export function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
