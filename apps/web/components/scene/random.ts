export type Random = () => number;

/** Sorteio com semente: a mesma varredura desenha sempre a mesma cena. */
export function randomFrom(seed: number): Random {
  let state = seed;
  return () => (state = (state * 16_807) % 2_147_483_647) / 2_147_483_647;
}
