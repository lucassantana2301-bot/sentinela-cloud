import type { Finding, Severity } from './finding.js';
import { SEVERITIES, summarize } from './finding.js';

/** Quanto cada achado aberto tira da pontuação. Critério próprio do Sentinela, não é nota oficial. */
export const SEVERITY_WEIGHT: Readonly<Record<Severity, number>> = {
  critica: 20,
  alta: 10,
  media: 4,
  baixa: 1,
};

/** De 0 a 100. Começa em 100 e perde o peso de cada achado aberto. */
export function securityScore(findings: readonly Finding[]): number {
  const { bySeverity } = summarize(findings);
  const lost = SEVERITIES.reduce((sum, severity) => sum + bySeverity[severity] * SEVERITY_WEIGHT[severity], 0);
  return Math.max(0, 100 - lost);
}

export interface ScanDiff {
  readonly opened: readonly Finding[];
  readonly fixed: readonly Finding[];
}

/** Compara pelo ID do achado, que é estável entre varreduras do mesmo projeto. */
export function diffFindings(previous: readonly Finding[], current: readonly Finding[]): ScanDiff {
  const before = new Set(previous.map((f) => f.id));
  const after = new Set(current.map((f) => f.id));
  return {
    opened: current.filter((f) => !before.has(f.id)),
    fixed: previous.filter((f) => !after.has(f.id)),
  };
}
