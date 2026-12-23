import type { Inventory, ScanResult, StorageBucket } from '@sentinela/core';
import { evaluate, findAttackPaths } from '@sentinela/core';
import { collectAwsInventory, createDemoAwsClient } from '@sentinela/provider-aws';
import { collectGcpInventory, createDemoClient, DEMO_PROJECT_ID } from '@sentinela/provider-gcp';

type Change = (inventory: Inventory) => Inventory;

const withoutFirewall = (name: string): Change => (inventory) => ({
  ...inventory,
  firewallRules: inventory.firewallRules.filter((rule) => rule.resource.name !== name),
});

const withoutOldKeys: Change = (inventory) => ({ ...inventory, serviceAccountKeys: [] });

const withBackups: Change = (inventory) => ({
  ...inventory,
  databases: inventory.databases.map((database) => ({ ...database, automaticBackups: true })),
});

const withDataAccessLogs: Change = (inventory) => ({
  ...inventory,
  auditLogging: inventory.auditLogging.map((status) => ({ ...status, dataAccessLogged: true })),
});

const newPublicBucket: Change = (inventory) => {
  const bucket: StorageBucket = {
    resource: { provider: 'gcp', kind: 'bucket', id: '//storage.googleapis.com/loja-exemplo-notas', name: 'loja-exemplo-notas', location: 'us' },
    publicGrants: [{ role: 'roles/storage.objectViewer', member: 'allUsers' }],
    publicAccessPrevention: 'not-enforced',
    uniformAccess: true,
  };
  return { ...inventory, buckets: [...inventory.buckets, bucket] };
};

const closeBuckets: Change = (inventory) => ({
  ...inventory,
  buckets: inventory.buckets.map((bucket) => ({ ...bucket, publicGrants: [], publicAccessPrevention: 'enforced' })),
});

interface Step {
  readonly at: string;
  readonly changes: readonly Change[];
}

/**
 * Cada etapa parte do estado anterior: primeiro o que é rápido de corrigir, depois uma recaída, como acontece
 * na vida real. No fim não resta falha crítica, mas o site ainda leva a uma identidade que controla o projeto.
 */
const STEPS: readonly Step[] = [
  { at: '2026-11-23T12:00:00.000Z', changes: [] },
  { at: '2026-11-30T12:00:00.000Z', changes: [withoutFirewall('libera-tudo'), withoutOldKeys, withBackups] },
  { at: '2026-12-07T12:00:00.000Z', changes: [withoutFirewall('libera-ssh'), newPublicBucket] },
  { at: '2026-12-14T12:00:00.000Z', changes: [closeBuckets, withDataAccessLogs] },
];

/** Varreduras de uma loja inventada. Os achados saem das regras reais do scanner. */
export async function buildDemoHistory(): Promise<ScanResult[]> {
  return historyOf(await collectGcpInventory(createDemoClient(), DEMO_PROJECT_ID), STEPS, 'demo');
}

const withRootMfa: Change = (inventory) =>
  inventory.account === undefined ? inventory : { ...inventory, account: { ...inventory.account, rootMfa: true } };

const withTrail: Change = (inventory) =>
  inventory.account === undefined ? inventory : { ...inventory, account: { ...inventory.account, trail: 'complete' } };

const newPublicAwsBucket: Change = (inventory) => {
  const bucket: StorageBucket = {
    resource: { provider: 'aws', kind: 'bucket', id: 'arn:aws:s3:::example-loja-notas', name: 'example-loja-notas', location: 'sa-east-1' },
    publicGrants: [{ role: 'ler', member: 'allUsers' }],
    publicAccessPrevention: 'not-enforced',
    uniformAccess: true,
  };
  return { ...inventory, buckets: [...inventory.buckets, bucket] };
};

/** A mesma história, com os erros da AWS. No fim, o site ainda leva a um papel que controla a conta. */
const AWS_STEPS: readonly Step[] = [
  { at: '2026-11-23T12:00:00.000Z', changes: [] },
  { at: '2026-11-30T12:00:00.000Z', changes: [withRootMfa, withoutOldKeys, withBackups] },
  { at: '2026-12-07T12:00:00.000Z', changes: [withoutFirewall('site-web: tcp 22'), newPublicAwsBucket] },
  { at: '2026-12-14T12:00:00.000Z', changes: [closeBuckets, withTrail] },
];

export async function buildAwsDemoHistory(): Promise<ScanResult[]> {
  return historyOf(await collectAwsInventory(createDemoAwsClient()), AWS_STEPS, 'demo-aws');
}

function historyOf(start: Inventory, steps: readonly Step[], prefix: string): ScanResult[] {
  let inventory = start;
  return steps.map(({ at, changes }, index) => {
    inventory = changes.reduce((current, change) => change(current), { ...inventory, collectedAt: at });
    const { provider, scope, collectedAt, warnings, unread } = inventory;
    const findings = evaluate(inventory);
    return {
      scanId: `${prefix}-${index + 1}`,
      inventory: { provider, scope, collectedAt, warnings, ...(unread === undefined ? {} : { unread }) },
      findings,
      attackPaths: findAttackPaths(inventory, findings),
    };
  });
}
