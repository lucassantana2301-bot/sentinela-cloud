'use client';

import { useEffect, useMemo, useRef } from 'react';
import type { PanelScan } from '../lib/scan-file';
import { longDate, shortDate, viewOf } from '../lib/view';

interface Props {
  readonly scans: readonly PanelScan[];
  readonly index: number;
  readonly onSelect: (index: number) => void;
}

/** Uma varredura por botão, da mais antiga à mais nova. O que mudou entre elas está na Evolução. */
export function Timeline({ scans, index, onSelect }: Props) {
  const current = useRef<HTMLButtonElement>(null);
  const days = useMemo(() => scans.map((scan) => ({ id: scan.scanId, at: scan.inventory.collectedAt, score: viewOf(scan).score })), [scans]);

  // Com muitas varreduras a faixa rola de lado, e a escolhida precisa ficar à vista. A página não pode andar junto.
  useEffect(() => {
    const strip = current.current?.parentElement;
    if (current.current && strip) strip.scrollLeft = current.current.offsetLeft - (strip.clientWidth - current.current.offsetWidth) / 2;
  }, [index]);

  if (scans.length < 2) return null;
  return (
    <nav className="timeline" aria-label="Varreduras">
      {days.map(({ id, at, score }, i) => (
        <button key={id} ref={i === index ? current : undefined} type="button" aria-current={i === index ? 'true' : undefined} style={{ '--score': score }} onClick={() => onSelect(i)}>
          {shortDate(at)} <b>{score}</b>
          <span className="sr-only"> de 100, varredura de {longDate(at)}</span>
        </button>
      ))}
    </nav>
  );
}
