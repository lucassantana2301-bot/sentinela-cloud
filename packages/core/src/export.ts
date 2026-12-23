import type { Finding, Severity } from './finding.js';
import { SEVERITY_RANK } from './finding.js';
import type { Inventory } from './model.js';
import type { AttackPath } from './paths.js';

export interface ScanResult {
  readonly scanId: string;
  readonly inventory: Pick<Inventory, 'provider' | 'scope' | 'collectedAt' | 'warnings' | 'unread'>;
  readonly findings: readonly Finding[];
  readonly attackPaths: readonly AttackPath[];
}

export interface BigQueryFinding {
  readonly finding_id: string;
  readonly rule_id: string;
  readonly title: string;
  readonly severity: Severity;
  readonly severity_rank: number;
  readonly resource_kind: string;
  readonly resource_id: string;
  readonly resource_name: string;
  readonly location: string | null;
  readonly detail: string;
  readonly nist_controls: readonly string[];
  readonly lgpd_articles: readonly string[];
  readonly remediation: string;
}

/**
 * Uma linha por varredura, com os achados aninhados. Uma varredura limpa também
 * gera linha; sem ela, o painel mostraria os achados antigos como se seguissem abertos.
 * O esquema da tabela está em bigquery/varreduras.schema.json.
 */
export interface BigQueryRow {
  readonly scan_id: string;
  readonly scanned_at: string;
  readonly provider: string;
  readonly scope: string;
  readonly warnings: readonly string[];
  readonly findings: readonly BigQueryFinding[];
}

export function toBigQueryRow(result: ScanResult): BigQueryRow {
  return {
    scan_id: result.scanId,
    scanned_at: result.inventory.collectedAt,
    provider: result.inventory.provider,
    scope: result.inventory.scope,
    warnings: result.inventory.warnings,
    findings: result.findings.map((f) => ({
      finding_id: f.id,
      rule_id: f.ruleId,
      title: f.title,
      severity: f.severity,
      severity_rank: SEVERITY_RANK[f.severity],
      resource_kind: f.resource.kind,
      resource_id: f.resource.id,
      resource_name: f.resource.name,
      location: f.resource.location ?? null,
      detail: f.detail,
      nist_controls: f.nistControls,
      lgpd_articles: f.lgpdArticles,
      remediation: f.remediation,
    })),
  };
}

/** JSON delimitado por linha: formato que o `bq load` aceita direto. */
export function toNdjson(result: ScanResult): string {
  return `${JSON.stringify(toBigQueryRow(result))}\n`;
}
