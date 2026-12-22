'use client';

import type { Finding, Severity } from '@sentinela/core/browser';
import { SEVERITIES, SEVERITY_LABEL, SEVERITY_WEIGHT, summarize } from '@sentinela/core/browser';
import { useState } from 'react';

interface Props {
  readonly findings: readonly Finding[];
  readonly warnings: readonly string[];
}

export function FindingList({ findings, warnings }: Props) {
  const [filter, setFilter] = useState<Severity | null>(null);
  const { bySeverity } = summarize(findings);
  const visible = filter === null ? findings : findings.filter((f) => f.severity === filter);

  return (
    <section aria-labelledby="fix-title" className="fix">
      <h2 id="fix-title">O que corrigir primeiro</h2>
      {warnings.length > 0 && (
        <details className="warnings">
          <summary>
            {warnings.length === 1 ? '1 recurso não pôde ser lido' : `${warnings.length} recursos não puderam ser lidos`}
          </summary>
          <ul>
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </details>
      )}
      {findings.length > 0 && (
        <div className="filters" role="group" aria-label="Filtrar por gravidade">
          <button type="button" aria-pressed={filter === null} onClick={() => setFilter(null)}>
            Todos <span>{findings.length}</span>
          </button>
          {SEVERITIES.filter((s) => bySeverity[s] > 0).map((severity) => (
            <button key={severity} type="button" aria-pressed={filter === severity} onClick={() => setFilter(severity)}>
              <i className="key" data-severity={severity} />
              {SEVERITY_LABEL[severity]} <span>{bySeverity[severity]}</span>
            </button>
          ))}
        </div>
      )}
      {findings.length === 0 ? (
        <p className="empty">Nenhuma regra encontrou problema. Isso vale para o que o scanner verifica, não para tudo.</p>
      ) : (
        <ol className="findings">
          {visible.map((finding, position) => (
            <li key={finding.id}>
              <FindingItem finding={finding} open={position === 0} />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function FindingItem({ finding, open }: { readonly finding: Finding; readonly open: boolean }) {
  const { severity, resource } = finding;
  return (
    <details className="finding" open={open}>
      <summary>
        <span className="tag" data-severity={severity}>
          {SEVERITY_LABEL[severity]}
        </span>
        <span className="finding-name">
          {finding.title}
          <code>
            {resource.name}
            {resource.location === undefined ? '' : ` (${resource.location})`}
          </code>
        </span>
        <span className="weight">−{SEVERITY_WEIGHT[severity]}</span>
      </summary>
      <div className="finding-body">
        <p>{finding.detail}</p>
        <h3>Como corrigir</h3>
        <p>{finding.remediation}</p>
        <p className="refs">
          {finding.ruleId}
          {finding.nistControls.length > 0 && `, NIST ${finding.nistControls.join(', ')}`}
          {finding.lgpdArticles.length > 0 && `, LGPD ${finding.lgpdArticles.join(', ')}`}
        </p>
      </div>
    </details>
  );
}
