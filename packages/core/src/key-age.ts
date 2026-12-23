import type { Inventory, ServiceAccountKey } from './model.js';

const MAX_KEY_AGE_DAYS = 90;
const DAY_MS = 86_400_000;

/** As chaves velhas demais, com a idade em dias, contada até a data da varredura. */
export function oldKeys({ serviceAccountKeys, collectedAt }: Inventory): (ServiceAccountKey & { readonly days: number })[] {
  return serviceAccountKeys
    .map((key) => ({ ...key, days: Math.floor((Date.parse(collectedAt) - Date.parse(key.createdAt)) / DAY_MS) }))
    .filter(({ days }) => days > MAX_KEY_AGE_DAYS);
}
