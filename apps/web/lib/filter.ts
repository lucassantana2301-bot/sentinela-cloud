import type { Finding, RuleCategory, RuleLevel, Severity } from '@sentinela/core/browser';
import { CATEGORY_LABEL, LEVEL_LABEL, SEVERITY_LABEL } from '@sentinela/core/browser';
import { resourceLabel } from './finding-text';
import { areaInfo } from './rules';
import { fold, matchesFolded } from './search';

export interface FindingFilter {
  readonly severity: Severity | null;
  readonly category: RuleCategory | null;
  readonly level: RuleLevel | null;
  readonly query: string;
}

export const NO_FILTER: FindingFilter = { severity: null, category: null, level: null, query: '' };

export function isFiltering({ severity, category, level, query }: FindingFilter): boolean {
  return severity !== null || category !== null || level !== null || query.trim() !== '';
}

export function filterFindings(findings: readonly Finding[], filter: FindingFilter): readonly Finding[] {
  if (!isFiltering(filter)) return findings;
  const query = filter.query.trim();
  return findings.filter((finding) => {
    const rule = areaInfo(finding.ruleId);
    return (
      (filter.severity === null || finding.severity === filter.severity) &&
      (filter.category === null || rule?.category === filter.category) &&
      (filter.level === null || rule?.level === filter.level) &&
      (query === '' || matchesFolded(foldedOf(finding), query))
    );
  });
}

/** Tirar acento de milhares de textos a cada letra digitada atrasaria a resposta: cada achado passa por isso uma vez. */
const FOLDED = new WeakMap<Finding, string>();

function foldedOf(finding: Finding): string {
  const known = FOLDED.get(finding) ?? fold(searchable(finding));
  FOLDED.set(finding, known);
  return known;
}

/** O que a busca lê de um achado, a mesma coisa na lista e na paleta. */
export function searchable(finding: Finding): string {
  const rule = areaInfo(finding.ruleId);
  return [
    finding.title,
    resourceLabel(finding),
    SEVERITY_LABEL[finding.severity],
    finding.detail,
    finding.remediation,
    finding.ruleId,
    rule && CATEGORY_LABEL[rule.category],
    rule && LEVEL_LABEL[rule.level],
  ].join(' ');
}
