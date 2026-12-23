import type { CloudProvider, RuleCategory, RuleInfo, RuleLevel, Severity } from '@sentinela/core/browser';
import { catalogFor, RULE_CATEGORIES, RULE_LEVELS, SEVERITY_RANK } from '@sentinela/core/browser';
import { VERSION_1_RULES } from './rules';
import type { PanelScan } from './scan-file';

/** `limpa` quer dizer que a regra não encontrou nada, não que o ambiente é seguro. `ausente`: ela não existia quando a varredura foi feita. */
export type RuleStatus = 'problema' | 'simulada' | 'limpa' | 'ausente';

export interface RuleCheck {
  readonly rule: RuleInfo;
  /** A pior entre os achados abertos da regra. O motor pode dar uma menor que a do catálogo, e a lista mostra essa. */
  readonly severity: Severity;
  readonly status: RuleStatus;
}

export interface CoverageCell {
  readonly level: RuleLevel;
  readonly checks: readonly RuleCheck[];
  readonly failing: number;
  /** Quantas a varredura verificou de fato. */
  readonly verified: number;
}

export interface CoverageRow {
  readonly category: RuleCategory;
  readonly cells: readonly CoverageCell[];
}

export function coverageOf({ findings, fromVersion1 }: Pick<PanelScan, 'findings' | 'fromVersion1'>, fixedIds: ReadonlySet<string>, provider: CloudProvider = 'gcp'): CoverageRow[] {
  const found = new Set(findings.map((f) => f.ruleId));
  const open = new Map<string, Severity>();
  for (const { id, ruleId, severity } of findings) {
    const worst = open.get(ruleId);
    if (!fixedIds.has(id) && (worst === undefined || SEVERITY_RANK[severity] > SEVERITY_RANK[worst])) open.set(ruleId, severity);
  }
  const statusOf = (id: string): RuleStatus => {
    if (open.has(id)) return 'problema';
    if (found.has(id)) return 'simulada';
    return fromVersion1 === true && !VERSION_1_RULES.has(id) ? 'ausente' : 'limpa';
  };

  return RULE_CATEGORIES.map((category) => ({
    category,
    cells: RULE_LEVELS.map((level) => {
      const checks = catalogFor(provider).filter((rule) => rule.category === category && rule.level === level).map(
        (rule): RuleCheck => ({ rule, status: statusOf(rule.id), severity: open.get(rule.id) ?? rule.severity }),
      );
      return {
        level,
        checks,
        failing: checks.filter((c) => c.status === 'problema').length,
        verified: checks.filter((c) => c.status !== 'ausente').length,
      };
    }),
  }));
}
