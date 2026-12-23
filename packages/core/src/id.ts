import { createHash } from 'node:crypto';
import type { AccessGrant } from './model.js';

/** Igual em toda varredura do mesmo ambiente. Mudar o cálculo quebra o histórico no BigQuery. */
export function stableId(parts: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 24);
}

/** `key` distingue achados da mesma regra no mesmo recurso. */
export function findingId(ruleId: string, resourceId: string, key = ''): string {
  return stableId([ruleId, resourceId, key]);
}

/** Distingue concessões no mesmo recurso (ex.: duas pessoas com Owner). */
export function grantKey({ member, role }: AccessGrant): string {
  return `${member}|${role}`;
}
