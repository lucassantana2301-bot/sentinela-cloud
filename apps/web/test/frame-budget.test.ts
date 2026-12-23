import { describe, expect, it } from 'vitest';
import { createFrameBudget } from '../lib/frame-budget';

const run = (frames: number, elapsed: number, budget = createFrameBudget('full')) => {
  for (let i = 0; i < frames; i++) budget.add(elapsed);
  return budget.quality();
};

describe('qualidade da cena', () => {
  it('num aparelho que acompanha, não muda', () => {
    expect(run(2000, 16)).toBe('full');
  });

  it('num aparelho lento, desce um degrau por vez até parar o movimento', () => {
    const budget = createFrameBudget('full');
    const seen = Array.from({ length: 200 }, () => (budget.add(50) ? budget.quality() : '')).filter(Boolean);
    expect(seen).toEqual(['plain', 'light', 'still']);
  });

  it('num aparelho que mal desenha, não espera quarenta quadros', () => {
    expect(run(24, 1500)).toBe('still');
  });

  it('voltar de outra aba não conta como lentidão', () => {
    const budget = createFrameBudget('full');
    for (let i = 0; i < 400; i++) budget.add(i % 20 === 0 ? 60_000 : 16);
    expect(budget.quality()).toBe('full');
  });
});
