import type { ScanResult, UnreadResource } from '@sentinela/core';
import { compareScans, withoutDoubts } from '@sentinela/core';

/**
 * A varredura atual mais o que a anterior viu e desta vez não deu para verificar. Assim, o que some por falta
 * de leitura e volta depois não parece novo, e a correção de verdade ainda é contada quando a leitura voltar.
 */
export function withUnverified(previous: ScanResult | undefined, current: ScanResult): ScanResult {
  if (previous === undefined) return current;
  const { findings, paths } = compareScans(previous, current);
  return {
    ...current,
    findings: [...current.findings, ...findings.unverified],
    attackPaths: [...current.attackPaths, ...paths.unverified],
  };
}

/** Pelo comparador do núcleo, que também entende arquivo antigo, sem a lista pronta. */
export function unreadIn(scan: ScanResult): readonly UnreadResource[] {
  return compareScans(scan, scan).unread;
}

export function unreadCount(scan: ScanResult): number {
  return withoutDoubts(unreadIn(scan)).length;
}

export function unreadText(total: number): string {
  return total === 1 ? '1 recurso sem verificação' : `${total} recursos sem verificação`;
}
