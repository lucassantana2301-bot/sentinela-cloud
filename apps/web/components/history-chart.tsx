'use client';

import type { Severity } from '@sentinela/core/browser';
import { SEVERITIES } from '@sentinela/core/browser';
import { useEffect, useRef } from 'react';
import { axisTicks } from '../lib/axis';
import type { PanelScan } from '../lib/scan-file';
import type { ScanView } from '../lib/view';
import { counted, longDate, shortDate } from '../lib/view';
import { SeverityCounts } from './severity-counts';

/** De baixo para cima: o mais grave fica no topo da coluna. */
const STACK: readonly Severity[] = [...SEVERITIES].reverse();
const SCORE_TICKS = [0, 50, 100];

export interface HistoryRow {
  readonly scan: PanelScan;
  readonly view: ScanView;
}

interface Props {
  readonly rows: readonly HistoryRow[];
  /** Varredura em tela. */
  readonly index: number;
  /** Varredura apontada; sem ponteiro, a mesma que está em tela. */
  readonly shown: number;
  readonly onSelect: (index: number) => void;
  readonly onHover: (index: number | null) => void;
}

/** Dois gráficos com o mesmo eixo de datas: a nota em linha e os achados em colunas. Um botão por varredura cobre os dois. */
export function HistoryChart({ rows, index, shown, onSelect, onHover }: Props) {
  const current = useRef<HTMLButtonElement>(null);
  const ticks = axisTicks(Math.max(...rows.map((r) => r.view.summary.total)));
  const top = ticks.at(-1) ?? 1;
  const pointed = rows[shown];

  // Com muitas varreduras o gráfico rola na horizontal; a selecionada precisa ficar à vista.
  useEffect(() => {
    const column = current.current?.parentElement;
    const scroller = column?.closest<HTMLElement>('.chart-scroll');
    if (column && scroller) scroller.scrollLeft = column.offsetLeft - (scroller.clientWidth - column.offsetWidth) / 2;
  }, [index]);

  return (
    <div className="chart">
      {pointed !== undefined && <SeverityCounts summary={pointed.view.summary} label={`Achados em ${longDate(pointed.scan.inventory.collectedAt)}`} />}
      <Ticks className="ticks-score" values={SCORE_TICKS} top={100} label="Nota" />
      <Ticks className="ticks-count" values={ticks} top={top} label="Achados abertos" />
      <div className="chart-scroll" onPointerLeave={() => onHover(null)}>
        <div className="columns" style={{ '--columns': rows.length }}>
          <ScoreLine scores={rows.map((r) => r.view.score)} />
          {rows.map(({ scan, view }, i) => (
            <div key={scan.scanId} className="column" data-current={i === index} data-shown={i === shown} onPointerEnter={() => onHover(i)}>
              {/* Os números são o gráfico; o rótulo do botão é a data. O nome lido traz os três. */}
              <span className="score-plot" aria-hidden="true">
                <span className="dot" style={{ bottom: `${view.score}%` }}>
                  <b>{view.score}</b>
                </span>
              </span>
              <span className="count-plot" aria-hidden="true">
                <span className="stack" style={{ height: `${(view.summary.total / top) * 100}%` }}>
                  <b>{view.summary.total}</b>
                  {STACK.filter((s) => view.summary.bySeverity[s] > 0).map((severity) => (
                    <i key={severity} data-severity={severity} style={{ flexGrow: view.summary.bySeverity[severity] }} />
                  ))}
                </span>
              </span>
              <button
                ref={i === index ? current : undefined}
                type="button"
                className="date"
                aria-pressed={i === index}
                aria-label={`${longDate(scan.inventory.collectedAt)}: ${counted(view.score, 'ponto', 'pontos')}, ${counted(view.summary.total, 'achado', 'achados')}, em ${shortDate(scan.inventory.collectedAt)}`}
                onClick={() => onSelect(i)}
                onFocus={() => onHover(i)}
                onBlur={() => onHover(null)}
              >
                {shortDate(scan.inventory.collectedAt)}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Ticks({ className, values, top, label }: { readonly className: string; readonly values: readonly number[]; readonly top: number; readonly label: string }) {
  return (
    <div className={`ticks ${className}`} aria-hidden="true">
      <p>{label}</p>
      {values.map((value) => (
        <span key={value} style={{ bottom: `${(value / top) * 100}%` }}>
          {value}
        </span>
      ))}
    </div>
  );
}

function ScoreLine({ scores }: { readonly scores: readonly number[] }) {
  const points = scores.map((score, i) => `${((i + 0.5) / scores.length) * 100},${100 - score}`).join(' ');
  return (
    <svg className="score-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <polyline points={points} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
