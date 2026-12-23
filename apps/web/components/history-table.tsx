import { SEVERITIES, SEVERITY_LABEL } from '@sentinela/core/browser';
import { shortDate } from '../lib/view';
import type { HistoryRow } from './history-chart';

export function HistoryTable({ rows }: { readonly rows: readonly HistoryRow[] }) {
  return (
    <details className="table-view">
      <summary className="disclosure">Ver em tabela</summary>
      <div className="table-scroll" tabIndex={0} role="region" aria-label="Tabela de varreduras">
        <table>
          <thead>
            <tr>
              <th scope="col">Data</th>
              <th scope="col">Nota</th>
              {SEVERITIES.map((s) => (
                <th key={s} scope="col">
                  {SEVERITY_LABEL[s]}
                </th>
              ))}
              <th scope="col">Caminhos</th>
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
                <td>{scan.fromVersion1 === true && view.openPaths === 0 ? 'não calculado' : view.openPaths}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
