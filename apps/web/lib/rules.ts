import type { CloudProvider, RuleId, RuleInfo } from '@sentinela/core/browser';
import { AWS_RULE_CATALOG, RULE_CATALOG } from '@sentinela/core/browser';

const byId = (rules: readonly RuleInfo[]): ReadonlyMap<string, RuleInfo> => new Map(rules.map((rule) => [rule.id, rule]));
/** Uma regra que vale nas duas nuvens tem o mesmo ID, e só muda como corrigir. */
const BY_CLOUD: Readonly<Record<CloudProvider, ReadonlyMap<string, RuleInfo>>> = { gcp: byId(RULE_CATALOG), aws: byId(AWS_RULE_CATALOG) };

/** Indefinido para uma regra que esta versão do painel não conhece nesta nuvem. */
export function ruleInfo(ruleId: string, provider: CloudProvider = 'gcp'): RuleInfo | undefined {
  return BY_CLOUD[provider].get(ruleId);
}

/** Categoria e nível, que não dependem da nuvem. */
export function areaInfo(ruleId: string): Pick<RuleInfo, 'category' | 'level'> | undefined {
  return ruleInfo(ruleId) ?? ruleInfo(ruleId, 'aws');
}

/** As regras que existiam na versão 1. Num arquivo dela, as outras não foram verificadas. */
export const VERSION_1_RULES: ReadonlySet<string> = new Set<RuleId>([
  'SEN-IAM-001',
  'SEN-IAM-002',
  'SEN-IAM-003',
  'SEN-NET-001',
  'SEN-NET-002',
  'SEN-NET-003',
  'SEN-STO-001',
  'SEN-STO-002',
  'SEN-LOG-001',
]);
