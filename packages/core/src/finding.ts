import type { ResourceRef } from './model.js';

export const SEVERITIES = ['critica', 'alta', 'media', 'baixa'] as const;
export type Severity = (typeof SEVERITIES)[number];

/** Maior = mais grave. Usado para ordenar e para o `--falhar-em` da CLI. */
export const SEVERITY_RANK: Readonly<Record<Severity, number>> = {
  critica: 4,
  alta: 3,
  media: 2,
  baixa: 1,
};

export const SEVERITY_LABEL: Readonly<Record<Severity, string>> = {
  critica: 'Crítica',
  alta: 'Alta',
  media: 'Média',
  baixa: 'Baixa',
};

export interface Finding {
  /** Estável entre varreduras: permite acompanhar no BigQuery quando um achado surgiu e foi corrigido. */
  readonly id: string;
  readonly ruleId: string;
  readonly title: string;
  readonly severity: Severity;
  readonly resource: ResourceRef;
  readonly detail: string;
  readonly nistControls: readonly string[];
  readonly lgpdArticles: readonly string[];
  readonly remediation: string;
  /**
   * O que a falha deixa aberto, um item por porta, permissão ou pessoa. O ID não muda quando ela piora;
   * um item a mais aqui é o que mostra a piora. Ausente quando a falha não tem partes.
   */
  readonly exposes?: readonly string[];
}

export interface SeveritySummary {
  readonly total: number;
  readonly bySeverity: Readonly<Record<Severity, number>>;
}

export function summarize(findings: readonly Finding[]): SeveritySummary {
  const bySeverity: Record<Severity, number> = { critica: 0, alta: 0, media: 0, baixa: 0 };
  for (const finding of findings) bySeverity[finding.severity] += 1;
  return { total: findings.length, bySeverity };
}

export function atOrAbove(findings: readonly Finding[], minimum: Severity): Finding[] {
  return findings.filter((f) => SEVERITY_RANK[f.severity] >= SEVERITY_RANK[minimum]);
}
