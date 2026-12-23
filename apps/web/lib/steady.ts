import { flushSync } from 'react-dom';

interface Anchor {
  readonly element: Element;
  readonly top: number;
}

/**
 * Aplica a mudança sem tirar do lugar o que a pessoa está olhando. O mapa, o plano e a lista mudam de altura a cada
 * varredura e a cada correção simulada; sem isto, o gráfico da reprise fugiria da tela.
 */
export function steadily(change: () => void, preferred: Element | null = null): void {
  // No topo da página não há nada acima para empurrar.
  const anchors = window.scrollY === 0 ? [] : anchorsFrom(isOnScreen(preferred) ? preferred : middleOfScreen());
  flushSync(change);
  const held = anchors.find(({ element }) => element.isConnected);
  if (held === undefined) return;
  const moved = held.element.getBoundingClientRect().top - held.top;
  if (moved !== 0) window.scrollBy({ top: moved, behavior: 'instant' });
}

/** Do menor elemento para o maior: a própria mudança pode tirar os menores da página. */
function anchorsFrom(start: Element | null): Anchor[] {
  const anchors: Anchor[] = [];
  for (let element = start; element !== null && element.tagName !== 'MAIN'; element = element.parentElement) {
    anchors.push({ element, top: element.getBoundingClientRect().top });
  }
  return anchors;
}

/** Ignora o que flutua sobre a página, como a busca e a barra da simulação. */
function middleOfScreen(): Element | null {
  const stack = document.elementsFromPoint(window.innerWidth / 2, window.innerHeight / 2);
  return stack.find((element) => element.closest('main') !== null) ?? null;
}

function isOnScreen(element: Element | null): boolean {
  if (element === null) return false;
  const { top, bottom } = element.getBoundingClientRect();
  return bottom > 0 && top < window.innerHeight;
}
