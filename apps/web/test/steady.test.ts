// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { steadily } from '../lib/steady';

const scrollBy = vi.fn();
const tops = new Map<string, number>();

beforeEach(() => {
  document.body.innerHTML = '<main><section id="secao"><p id="linha"></p></section><p id="outra"></p></main><aside id="barra"></aside>';
  tops.clear();
  vi.stubGlobal('scrollY', 900);
  vi.stubGlobal('scrollBy', scrollBy);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect(this: Element) {
    const top = tops.get(this.id) ?? 0;
    return new DOMRect(0, top, 100, 20);
  });
  // A barra flutua por cima da linha.
  document.elementsFromPoint = () => ['barra', 'linha', 'secao'].flatMap((id) => document.getElementById(id) ?? []);
});
afterEach(() => {
  scrollBy.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('segurar o que está na tela', () => {
  it('rola o tanto que a linha no meio da tela andou', () => {
    tops.set('linha', 400);
    steadily(() => tops.set('linha', 520));
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 120, behavior: 'instant' });
  });

  it('se a linha some com a mudança, segura a seção em volta dela', () => {
    tops.set('linha', 400).set('secao', 300);
    steadily(() => {
      document.getElementById('linha')?.remove();
      tops.set('secao', 250);
    });
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: -50, behavior: 'instant' });
  });

  it('prefere o elemento indicado, se ele estiver na tela', () => {
    tops.set('outra', 100);
    steadily(() => tops.set('outra', 130).set('linha', 999), document.getElementById('outra'));
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 30, behavior: 'instant' });
  });

  it('no topo da página não mexe na rolagem', () => {
    vi.stubGlobal('scrollY', 0);
    tops.set('linha', 400);
    steadily(() => tops.set('linha', 520));
    expect(scrollBy).not.toHaveBeenCalled();
  });
});
