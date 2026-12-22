import type { Inventory, ScanResult, StorageBucket } from '@sentinela/core';
import { evaluate } from '@sentinela/core';
import { collectGcpInventory, createDemoClient, DEMO_PROJECT_ID } from '@sentinela/provider-gcp';

type Change = (inventory: Inventory) => Inventory;

const withoutFirewall = (name: string): Change => (inventory) => ({
  ...inventory,
  firewallRules: inventory.firewallRules.filter((rule) => rule.resource.name !== name),
});

const newPublicBucket: Change = (inventory) => {
  const bucket: StorageBucket = {
    resource: { provider: 'gcp', kind: 'bucket', id: '//storage.googleapis.com/loja-exemplo-notas', name: 'loja-exemplo-notas', location: 'us' },
    publicGrants: [{ role: 'roles/storage.objectViewer', member: 'allUsers' }],
    publicAccessPrevention: 'not-enforced',
  };
  return { ...inventory, buckets: [...inventory.buckets, bucket] };
};

const closeBuckets: Change = (inventory) => ({
  ...inventory,
  buckets: inventory.buckets.map((bucket) =>
    bucket.resource.name === 'loja-exemplo-notas'
      ? { ...bucket, publicGrants: [], publicAccessPrevention: 'enforced' }
      : { ...bucket, publicGrants: [] },
  ),
});

/** Cada etapa parte do estado anterior. A terceira traz uma recaída, como acontece na vida real. */
const STEPS: readonly { readonly at: string; readonly changes: readonly Change[] }[] = [
  { at: '2026-11-23T12:00:00.000Z', changes: [] },
  { at: '2026-11-30T12:00:00.000Z', changes: [withoutFirewall('libera-tudo')] },
  { at: '2026-12-07T12:00:00.000Z', changes: [withoutFirewall('libera-ssh'), newPublicBucket] },
  { at: '2026-12-14T12:00:00.000Z', changes: [closeBuckets] },
];

/** Varreduras de uma loja inventada. Os achados saem das regras reais do scanner. */
export async function buildDemoHistory(): Promise<ScanResult[]> {
  let inventory = await collectGcpInventory(createDemoClient(), DEMO_PROJECT_ID);
  return STEPS.map(({ at, changes }, index) => {
    inventory = changes.reduce((current, change) => change(current), { ...inventory, collectedAt: at });
    const { provider, scope, collectedAt, warnings } = inventory;
    return {
      scanId: `demo-${index + 1}`,
      inventory: { provider, scope, collectedAt, warnings },
      findings: evaluate(inventory),
    };
  });
}
