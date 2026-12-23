import type { SeveritySummary } from '@sentinela/core/browser';
import { SEVERITIES } from '@sentinela/core/browser';
import { severityWord } from '../lib/view';

/** Contagem por gravidade. Serve também de legenda das cores. */
export function SeverityCounts({ summary, label }: { readonly summary: SeveritySummary; readonly label: string }) {
  return (
    <ul className="counts" aria-label={label}>
      {SEVERITIES.map((severity) => {
        const count = summary.bySeverity[severity];
        return (
          <li key={severity} data-empty={count === 0}>
            <i className="key" data-severity={severity} />
            <b>{count}</b> {severityWord(severity, count)}
          </li>
        );
      })}
    </ul>
  );
}
