import type { CloudProvider } from '@sentinela/core/browser';
import { useCallback, useState } from 'react';
import type { PanelScan } from './scan-file';
import { toHistory } from './scan-file';

export interface ScanHistory {
  readonly scans: readonly PanelScan[];
  readonly index: number;
  readonly isDemo: boolean;
  readonly goTo: (index: number) => void;
  /** Mostra as varreduras escolhidas. As do mesmo projeto que já estavam abertas continuam no histórico. */
  readonly open: (scans: readonly PanelScan[]) => void;
  readonly backToDemo: () => void;
  /** A demonstração da outra nuvem. Ausente fora da demonstração, ou quando só há uma. */
  readonly otherDemo?: { readonly provider: CloudProvider; readonly show: () => void };
}

interface Shown {
  /** Varreduras da pessoa; nulo na demonstração. */
  readonly own: readonly PanelScan[] | null;
  /** Nulo mostra a mais recente. */
  readonly index: number | null;
  /** Qual das demonstrações. */
  readonly demo: number;
}

const DEMO: Shown = { own: null, index: null, demo: 0 };

/** `demos` são as varreduras inventadas, uma lista por nuvem. A primeira é a que abre. */
export function useScans(demos: readonly (readonly PanelScan[])[]): ScanHistory {
  const [{ own, index, demo }, setShown] = useState(DEMO);
  const scans = own ?? demos[demo] ?? [];
  const last = scans.length - 1;

  // Fora do atualizador de estado: um arquivo recusado vira mensagem em ScanUpload, e não queda da página.
  const open = useCallback((next: readonly PanelScan[]) => setShown(joined(own ?? [], next)), [own]);
  const goTo = useCallback((to: number) => setShown((current) => ({ ...current, index: to })), []);
  const backToDemo = useCallback(() => setShown(DEMO), []);

  const next = (demo + 1) % demos.length;
  const provider = demos[next]?.at(-1)?.inventory.provider;
  const showOther = useCallback(() => setShown({ ...DEMO, demo: next }), [next]);

  return {
    scans,
    index: Math.min(index ?? last, last),
    isDemo: own === null,
    goTo,
    open,
    backToDemo,
    ...(own === null && next !== demo && provider !== undefined ? { otherDemo: { provider, show: showOther } } : {}),
  };
}

/** Abre na mais recente das que chegaram agora: quem escolheu o arquivo quer ver esse arquivo. */
function joined(current: readonly PanelScan[], next: readonly PanelScan[]): Shown {
  const own = toHistory([...current.filter((scan) => next.every((other) => isSameProject(scan, other))), ...next]);
  const newest = toHistory(next).at(-1)?.scanId;
  return { demo: 0, own, index: own.findIndex((scan) => scan.scanId === newest) };
}

export function isSameProject(a: PanelScan, b: PanelScan): boolean {
  return a.inventory.provider === b.inventory.provider && a.inventory.scope === b.inventory.scope;
}
