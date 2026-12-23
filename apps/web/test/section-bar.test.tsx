// @vitest-environment jsdom
import { act, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBrowserStandIns, renderPanel } from './render-panel';

installBrowserStandIns();
afterEach(() => vi.unstubAllGlobals());

const bar = () => screen.getByRole('navigation', { name: 'Seções' });
const link = (name: string) => within(bar()).getByRole('link', { name });

/** O jsdom não calcula o que está na tela: aqui o teste diz o que entrou e o que saiu. */
function installObserver() {
  const report = new Map<Element, (isIntersecting: boolean, bottom?: number) => void>();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private readonly notify: (entries: unknown[]) => void) {}
      observe(target: Element) {
        const previous = report.get(target);
        report.set(target, (isIntersecting, bottom = 0) => {
          previous?.(isIntersecting, bottom);
          this.notify([{ target, isIntersecting, boundingClientRect: { bottom } }]);
        });
      }
      disconnect() {
        report.clear();
      }
    },
  );
  return (id: string, isIntersecting: boolean, bottom?: number) => {
    const target = document.getElementById(id);
    act(() => void (target && report.get(target)?.(isIntersecting, bottom)));
  };
}

describe('barra de seções', () => {
  it('só aparece depois que a primeira tela sai por cima', () => {
    const move = installObserver();
    renderPanel();
    expect(bar().dataset['shown']).toBe('false');
    move('inicio', false, -10);
    expect(bar().dataset['shown']).toBe('true');
    move('inicio', true, 300);
    expect(bar().dataset['shown']).toBe('false');
  });

  it('mostra a nota e marca a seção em que a pessoa está', () => {
    const move = installObserver();
    renderPanel();
    expect(link('57 de 100 pontos, voltar ao topo').getAttribute('href')).toBe('#inicio');

    move('achados', true);
    expect(link('Achados').getAttribute('aria-current')).toBe('true');
    move('achados', false);
    move('evolucao', true);
    expect(link('Achados').hasAttribute('aria-current')).toBe(false);
    expect(link('Evolução').getAttribute('aria-current')).toBe('true');
  });

  it('cada atalho leva a um lugar que existe', () => {
    renderPanel();
    for (const { hash } of within(bar()).getAllByRole<HTMLAnchorElement>('link')) {
      expect(document.getElementById(hash.slice(1)), hash).not.toBeNull();
    }
  });
});
