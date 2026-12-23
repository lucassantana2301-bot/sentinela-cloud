import { useEffect, useSyncExternalStore } from 'react';

/** Ctrl K, ou ⌘ K no Mac. */
export function usePaletteShortcut(open: () => void): void {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      open();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);
}

const neverChanges = () => () => undefined;
const isApple = () => /Mac|iPhone|iPad/.test(navigator.userAgent);
const onServer = () => false;

/** O HTML do build não sabe o sistema da pessoa: sai "Ctrl K" e o navegador corrige depois de montar. */
export function useShortcutLabel(): string {
  return useSyncExternalStore(neverChanges, isApple, onServer) ? '⌘ K' : 'Ctrl K';
}
