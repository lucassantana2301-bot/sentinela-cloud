import { useSyncExternalStore } from 'react';

let isSupported: boolean | undefined;

/** Nulo no HTML gerado no build, que não sabe onde vai abrir. */
export function useWebGl(): boolean | null {
  return useSyncExternalStore(neverChanges, hasWebGl, () => null);
}

const neverChanges = () => () => undefined;

function hasWebGl(): boolean {
  isSupported ??= probe();
  return isSupported;
}

function probe(): boolean {
  if (typeof WebGL2RenderingContext === 'undefined') return false;
  const context = document.createElement('canvas').getContext('webgl2');
  // Um contexto de teste esquecido conta no limite de contextos da página.
  context?.getExtension('WEBGL_lose_context')?.loseContext();
  return context !== null;
}
