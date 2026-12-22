import type { Rule, ScanResult } from '@sentinela/core';
import { SEVERITIES, SEVERITY_LABEL, summarize } from '@sentinela/core';

/** Nomes vêm da nuvem verificada: remove caracteres de controle que alterariam o terminal. */
function clean(value: string): string {
  return value.replace(/\p{Cc}/gu, '');
}

export function formatReport(result: ScanResult): string {
  const { inventory, findings } = result;
  const { total, bySeverity } = summarize(findings);
  const lines = [
    `Sentinela Cloud · ${inventory.scope} · ${inventory.collectedAt}`,
    total === 0
      ? 'Nenhum achado nas regras verificadas.'
      : `${total} achado(s): ${SEVERITIES.map((s) => `${bySeverity[s]} ${SEVERITY_LABEL[s].toLowerCase()}`).join(', ')}`,
  ];
  for (const f of findings) {
    lines.push(
      '',
      `[${SEVERITY_LABEL[f.severity].toUpperCase()}] ${f.title} (${f.ruleId})`,
      `  Recurso:  ${clean(f.resource.name)}${f.resource.location === undefined ? '' : ` (${clean(f.resource.location)})`}`,
      `  Achado:   ${clean(f.detail)}`,
      `  Corrigir: ${f.remediation}`,
      `  NIST ${f.nistControls.join(', ')} · LGPD ${f.lgpdArticles.join(', ')}`,
    );
  }
  return `${lines.join('\n')}\n`;
}

export function formatRules(rules: readonly Rule[]): string {
  return `${rules
    .map((r) => `${r.id}  ${SEVERITY_LABEL[r.severity].padEnd(7)}  ${r.nistControls.join(', ').padEnd(12)}  ${r.title}`)
    .join('\n')}\n`;
}
