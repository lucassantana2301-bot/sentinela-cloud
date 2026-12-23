// @vitest-environment jsdom
import { act, fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { REPLAY_STEP_MS } from '../lib/use-replay';
import { bucket, button, installBrowserStandIns, mark, press, renderPanel, score } from './render-panel';

installBrowserStandIns();
beforeEach(() => {
  vi.useFakeTimers();
  renderPanel();
});

/** Um passo por vez: o próximo só é marcado depois que o React mostra o anterior. */
const wait = (steps: number) => {
  for (let i = 0; i < steps; i++) act(() => vi.advanceTimersByTime(REPLAY_STEP_MS));
};
/** Depois da primeira tela a pausa mora na barra de seções. */
const pauseInBar = () => within(screen.getByRole('navigation', { name: 'Seções' })).queryByRole('button', { name: 'Pausar a evolução' });
const pressIn = (name: string) => void fireEvent.click(within(screen.getByRole('region', { name: 'Evolução' })).getByRole('button', { name }));
const play = () => pressIn('Rever a evolução');

describe('reprise', () => {
  it('nunca começa sozinha', () => {
    wait(10);
    expect(score()).toBe(57);
    expect(pauseInBar()).toBeNull();
  });

  it('vai da primeira à última varredura e para', () => {
    play();
    expect(score()).toBe(27);
    expect(screen.getByText('1 de 3')).toBeTruthy();
    expect(pauseInBar()).toBeTruthy();
    wait(1);
    expect(score()).toBe(47);
    wait(1);
    expect(score()).toBe(57);
    expect(pauseInBar()).toBeNull();
    wait(5);
    expect(score()).toBe(57);
  });

  it('pausa onde está e continua do mesmo ponto', () => {
    play();
    wait(1);
    pressIn('Pausar a evolução');
    wait(5);
    expect(score()).toBe(47);
    pressIn('Continuar a evolução');
    expect(score()).toBe(47);
    wait(1);
    expect(score()).toBe(57);
  });

  it('escolher uma varredura no gráfico interrompe a reprise', () => {
    play();
    press(/^9 de novembro/);
    wait(5);
    expect(score()).toBe(47);
    expect(button(/^9 de novembro/).getAttribute('aria-pressed')).toBe('true');
  });

  it('começa sem as correções simuladas, para mostrar o que aconteceu de verdade', () => {
    mark(bucket.title);
    play();
    wait(2);
    expect(score()).toBe(57);
  });
});
