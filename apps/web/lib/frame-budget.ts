/** Do mais bonito ao mais leve. No último, a cena só se desenha quando algo muda. */
export const QUALITIES = ['full', 'plain', 'light', 'still'] as const;
export type Quality = (typeof QUALITIES)[number];

/** Abaixo de 30 quadros por segundo o movimento atrapalha mais do que explica. */
const SLOW_MS = 34;
const SAMPLE = 40;
/** Quem está muito lento não espera os 40 quadros: em dois segundos já dá para saber. */
const ENOUGH_MS = 2000;
const MIN_SAMPLE = 4;
/** Uma aba que ficou parada volta com um intervalo enorme, que não diz nada do aparelho. Dois seguidos já dizem. */
const IGNORE_MS = 1000;

/** Conta o tempo dos quadros e desce um degrau quando o aparelho não acompanha. Nunca sobe: ir e voltar piscaria. */
export function createFrameBudget(start: Quality): { readonly quality: () => Quality; readonly add: (elapsedMs: number) => boolean } {
  let level: number = QUALITIES.indexOf(start);
  let count = 0;
  let total = 0;
  let wasLong = false;
  return {
    quality: () => QUALITIES[level] ?? 'still',
    /** Verdadeiro quando a qualidade acabou de cair. */
    add: (elapsedMs) => {
      const isGap = elapsedMs > IGNORE_MS && !wasLong;
      wasLong = elapsedMs > IGNORE_MS;
      if (isGap || level === QUALITIES.length - 1) return false;
      count += 1;
      total += elapsedMs;
      if (count < SAMPLE && (total < ENOUGH_MS || count < MIN_SAMPLE)) return false;
      const isSlow = total / count > SLOW_MS;
      count = 0;
      total = 0;
      if (isSlow) level += 1;
      return isSlow;
    },
  };
}
