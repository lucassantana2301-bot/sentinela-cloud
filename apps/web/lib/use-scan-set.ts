import { useCallback, useState } from 'react';

/** A varredura em si, e não o ID dela: outro arquivo pode trazer o mesmo ID. */
type ScanKey = object;

export type FindingIds = ReadonlySet<string>;

export const NO_IDS: FindingIds = new Set();

export function toggled(ids: FindingIds, id: string): FindingIds {
  const next = new Set(ids);
  if (!next.delete(id)) next.add(id);
  return next;
}

/** Conjunto de achados que vale só para a varredura em tela. Ao trocar de varredura, volta ao inicial. */
export function useScanSet(scan: ScanKey, initial: FindingIds = NO_IDS): [FindingIds, (change: (ids: FindingIds) => FindingIds) => void] {
  const [state, setState] = useState({ scan, ids: initial });
  const isStale = state.scan !== scan;
  // Durante o render, e não num efeito: a varredura nova nunca chega a aparecer com as marcas da anterior.
  if (isStale) setState({ scan, ids: initial });

  const update = useCallback((change: (ids: FindingIds) => FindingIds) => setState((current) => ({ ...current, ids: change(current.ids) })), []);
  return [isStale ? initial : state.ids, update];
}
