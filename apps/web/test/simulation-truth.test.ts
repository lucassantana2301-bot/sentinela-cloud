import { collectGcpInventory, createDemoClient, DEMO_PROJECT_ID } from '@sentinela/provider-gcp';
import type { Finding, Inventory } from '@sentinela/core';
import { describe, expect, it } from 'vitest';
import { fix, scan } from '../../../packages/core/test/fixes';
import { bestPlan } from '../lib/plan';
import { viewOf, withFixes } from '../lib/view';
import { scanOf } from './fixture';

/** Conserta o inventário de verdade e varre de novo, para comparar com o que o painel tinha prometido. */
const inventory = await collectGcpInventory(createDemoClient(), DEMO_PROJECT_ID);
const panelScan = (from: Inventory) => {
  const { findings, paths } = scan(from);
  return scanOf('x', '2026-12-01T12:00:00.000Z', findings, paths);
};
const today = panelScan(inventory);

function compare(fixed: readonly Finding[]) {
  const promised = viewOf(withFixes(today, new Set(fixed.map((f) => f.id))), true);
  const confirmed = viewOf(panelScan(fixed.reduce(fix, inventory)));
  return { promised, confirmed };
}

describe('a simulação não promete mais do que a varredura seguinte confirma', () => {
  it.each(today.findings.map((finding) => [`${finding.ruleId} em ${finding.resource.name}`, finding] as const))('%s', (_, finding) => {
    const { promised, confirmed } = compare([finding]);
    expect(promised.score).toBeLessThanOrEqual(confirmed.score);
    expect(promised.openPaths).toBeGreaterThanOrEqual(confirmed.openPaths);
  });

  it('o plano inteiro', () => {
    const { promised, confirmed } = compare(bestPlan(today.findings, today.attackPaths).map((step) => step.finding));
    expect(promised.score).toBeLessThanOrEqual(confirmed.score);
    expect(promised.openPaths).toBeGreaterThanOrEqual(confirmed.openPaths);
  });
});
