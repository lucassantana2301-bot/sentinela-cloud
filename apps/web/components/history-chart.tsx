'use client';

import type { ScanResult, Severity } from '@sentinela/core/browser';
import { SEVERITIES, SEVERITY_LABEL } from '@sentinela/core/browser';
import { useState } from 'react';
import { longDate, shortDate, viewOf } from '../lib/view';

/** Mais colunas que isso não cabem no celular; a tabela mostra todas. */
const MAX_COLUMNS = 8;
/** De baixo para cima: o mais grave fica no topo da coluna. */
const STACK: readonly Severity[] = [...SEVERITIES].reverse();

interface Props {
  readonly scans: readonly ScanResult[];
  readonly selectedId: string;
  readonly onSelect: (scanId: string) => void;
}

export function axisTicks(max: number): number[] {
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((s) => max / s <= 5) ?? Math.ceil(max / 5);
  const top = Math.max(1, Math.ceil(max / step));
  return Array.from({ length: top + 1 }, (_, i) => i * step);
}

export function HistoryChart({ scans, selectedId, onSelect }: Props) {
  const [active, setActive] = useState<string | null>(null);
  const rows = scans.map((scan) => ({ scan, view: viewOf(scan) }));
  const columns = rows.slice(-MAX_COLUMNS);
  const ticks = axisTicks(Math.max(...columns.map((c) => c.view.summary.total)));
  const top = ticks.at(-1) ?? 1;
  const position = columns.findIndex((c) => c.scan.scanId === active);
  const hovered = columns[position];

  return (
    <section aria-labelledby="history-title" className="history">
      <h2 id="history-title">Evolução</h2>
      <p className="hint">
        Achados abertos por varredura{rows.length > columns.length && `, últimas ${MAX_COLUMNS}`}. Escolha uma coluna para ver os detalhes.
      </p>
      <ul className="legend">
        {SEVERITIES.map((severity) => (
          <li key={severity}>
            <i className="key" data-severity={severity} />
            {SEVERITY_LABEL[severity]}
          </li>
        ))}
      </ul>
      <div className="chart" onPointerLeave={() => setActive(null)}>
        <div className="grid" aria-hidden="true">
          {ticks.map((tick) => (
            <span key={tick} style={{ bottom: `${(tick / top) * 100}%` }}>
              {tick}
            </span>
          ))}
        </div>
        <div className="columns">
          {columns.map(({ scan, view }) => (
            <button
              key={scan.scanId}
              type="button"
              className="column"
              aria-pressed={scan.scanId === selectedId}
              aria-label={`${longDate(scan.inventory.collectedAt)}: ${view.summary.total} achados, ${view.score} pontos`}
              onClick={() => onSelect(scan.scanId)}
              onPointerEnter={() => setActive(scan.scanId)}
              onFocus={() => setActive(scan.scanId)}
              onBlur={() => setActive(null)}
            >
              <span className="plot">
                <span className="total" style={{ bottom: `${(view.summary.total / top) * 100}%` }}>
                  {view.summary.total}
                </span>
                <span className="stack" style={{ height: `${(view.summary.total / top) * 100}%` }}>
                  {STACK.filter((s) => view.summary.bySeverity[s] > 0).map((severity) => (
                    <i key={severity} data-severity={severity} style={{ flexGrow: view.summary.bySeverity[severity] }} />
                  ))}
                </span>
              </span>
              <span className="date">{shortDate(scan.inventory.collectedAt)}</span>
            </button>
          ))}
        </div>
        {hovered !== undefined && (
          <div className="tooltip" aria-hidden="true" data-side={position >= columns.length / 2 ? 'left' : 'right'} style={{ '--at': (position + 0.5) / columns.length } as React.CSSProperties}>
            <p>{longDate(hovered.scan.inventory.collectedAt)}</p>
            <p>
              <b>{hovered.view.score}</b> pontos
            </p>
            {SEVERITIES.map((severity) => (
              <p key={severity}>
                <i className="line-key" data-severity={severity} />
                <b>{hovered.view.summary.bySeverity[severity]}</b> {SEVERITY_LABEL[severity]}
              </p>
            ))}
          </div>
        )}
      </div>
      <details className="table-view">
        <summary>Ver em tabela</summary>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Data</th>
                <th scope="col">Pontos</th>
                {SEVERITIES.map((s) => (
                  <th key={s} scope="col">
                    {SEVERITY_LABEL[s]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ scan, view }) => (
                <tr key={scan.scanId}>
                  <th scope="row">{shortDate(scan.inventory.collectedAt)}</th>
                  <td>{view.score}</td>
                  {SEVERITIES.map((s) => (
                    <td key={s}>{view.summary.bySeverity[s]}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
