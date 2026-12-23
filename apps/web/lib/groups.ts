import type { Finding, Severity } from '@sentinela/core/browser';
import { SEVERITY_WEIGHT } from '@sentinela/core/browser';
import type { FindingIds } from './use-scan-set';

/** Dois iguais ainda se leem num relance. Do terceiro em diante, a repetição esconde o resto da lista. */
const MIN_GROUP = 3;

export interface FindingGroup {
  readonly key: string;
  readonly ruleId: string;
  readonly severity: Severity;
  readonly title: string;
  readonly findings: readonly Finding[];
}

export type ListEntry = { readonly finding: Finding; readonly group?: undefined } | { readonly group: FindingGroup; readonly finding?: undefined };

export const groupKey = ({ ruleId, severity }: Finding): string => `${ruleId}-${severity}`;

/**
 * Junta os achados da mesma regra e gravidade, no lugar em que o primeiro deles aparece. Os do plano ficam soltos:
 * são os que a página manda corrigir pelo nome.
 */
export function groupFindings(findings: readonly Finding[], planIds: readonly string[]): ListEntry[] {
  const inPlan = new Set(planIds);
  const byKey = new Map<string, Finding[]>();
  for (const finding of findings) {
    if (inPlan.has(finding.id)) continue;
    const key = groupKey(finding);
    const same = byKey.get(key);
    if (same === undefined) byKey.set(key, [finding]);
    else same.push(finding);
  }
  return findings.flatMap((finding): ListEntry[] => {
    const key = groupKey(finding);
    const same = inPlan.has(finding.id) ? undefined : byKey.get(key);
    if (same === undefined || same.length < MIN_GROUP) return [{ finding }];
    if (same[0] !== finding) return [];
    const { ruleId, severity, title } = finding;
    return [{ group: { key, ruleId, severity, title, findings: same } }];
  });
}

export interface GroupTotals {
  readonly fixed: number;
  /** Pontos que o grupo tira com o que ainda está aberto. */
  readonly open: number;
  /** Pontos que a simulação já devolveu. */
  readonly regained: number;
}

export function totalsOf({ findings, severity }: FindingGroup, fixedIds: FindingIds): GroupTotals {
  const fixed = findings.filter(({ id }) => fixedIds.has(id)).length;
  const weight = SEVERITY_WEIGHT[severity];
  return { fixed, open: (findings.length - fixed) * weight, regained: fixed * weight };
}
