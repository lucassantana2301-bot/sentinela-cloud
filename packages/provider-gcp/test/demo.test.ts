import { describe, expect, it } from 'vitest';
import type { AttackPath } from '@sentinela/core';
import { pathsAfterFixes, RULE_CATALOG, RULE_CATEGORIES, RULE_LEVELS, securityScore } from '@sentinela/core';
import { collectGcpInventory, createDemoClient, DEMO_PROJECT_ID } from '@sentinela/provider-gcp';
import { fix, scan } from '../../core/test/fixes.js';

const shop = await collectGcpInventory(createDemoClient(), DEMO_PROJECT_ID, () => new Date('2026-11-23T12:00:00.000Z'));
const { findings, paths } = scan(shop);

describe('loja de demonstração', () => {
  it('começa mal, sem zerar a pontuação', () => {
    expect(findings.map((f) => f.ruleId)).toEqual([
      'SEN-NET-001', 'SEN-STO-001',
      'SEN-IAM-003', 'SEN-NET-002',
      'SEN-IAM-004', 'SEN-LOG-001', 'SEN-NET-003', 'SEN-SQL-003', 'SEN-VM-001',
      'SEN-IAM-002', 'SEN-STO-002', 'SEN-VM-003',
    ]);
    expect(securityScore(findings)).toBeGreaterThan(0);
    expect(shop.warnings).toEqual([]);
  });

  it('mostra falhas de todos os níveis e categorias', () => {
    const shown = RULE_CATALOG.filter(({ id }) => findings.some(({ ruleId }) => ruleId === id));
    expect(new Set(shown.map(({ level }) => level))).toEqual(new Set(RULE_LEVELS));
    expect(new Set(shown.map(({ category }) => category))).toEqual(new Set(RULE_CATEGORIES));
  });

  it('leva da internet ao projeto pela vm-site e, direto, às fotos', () => {
    expect(paths.map(({ severity, steps }) => [severity, ...steps.slice(1).map(({ label }) => label)])).toEqual([
      ...['libera-tudo', 'libera-ssh'].map((rule) => ['critica', rule, 'vm-site', '123456789012-compute@developer.gserviceaccount.com', DEMO_PROJECT_ID]),
      ['critica', 'loja-exemplo-fotos'],
      ['alta', 'libera-https', 'vm-site', '123456789012-compute@developer.gserviceaccount.com', DEMO_PROJECT_ID],
    ]);
  });

  it('só usa IP e e-mail reservados para exemplo', async () => {
    const client = createDemoClient();
    const everything = JSON.stringify([
      await client.get('https://example.com/?contentType=RESOURCE'),
      await client.get('https://example.com/?contentType=IAM_POLICY'),
      await client.post('https://example.com/', {}),
    ]);
    const ips = everything.match(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g) ?? [];
    const emails = everything.match(/[\w.-]+@[\w.-]+/g) ?? [];
    expect(ips.filter((ip) => ip !== '0.0.0.0' && !/^(?:192\.0\.2|198\.51\.100|203\.0\.113)\./.test(ip))).toEqual([]);
    expect(emails.filter((email) => !email.endsWith('@example.com') && !/^\d+-compute@developer\.gserviceaccount\.com$/.test(email))).toEqual([]);
  });
});

describe('simular um conserto da loja', () => {
  it.each(findings.map((finding) => [finding.ruleId, finding] as const))('%s não promete mais do que varrer de novo', (_ruleId, finding) => {
    const now = scan(fix(shop, finding));
    const simulated = pathsAfterFixes(paths, new Set([finding.id])).map(({ id }) => id);
    expect(simulated).toEqual(expect.arrayContaining(now.paths.map(({ id }) => id)));
    expect(securityScore(findings.filter(({ id }) => id !== finding.id))).toBeLessThanOrEqual(securityScore(now.findings));
  });
});

/** Aplica cada correção de verdade no inventário, uma depois da outra, até não sobrar achado. */
describe('corrigindo a loja aos poucos', () => {
  const route = ({ steps }: AttackPath) => steps.map(({ kind, label }) => `${kind} ${label}`).join(' > ');
  const isOpen = (path: AttackPath, now: readonly AttackPath[]) => now.some((other) => route(other).startsWith(route(path)));

  const states = [shop];
  for (const finding of findings) {
    const last = states.at(-1);
    if (last !== undefined) states.push(fix(last, finding));
  }

  it('no fim não resta achado nem caminho', () => {
    const last = states.at(-1);
    expect(last === undefined ? undefined : scan(last)).toEqual({ findings: [], paths: [] });
  });

  it.each(states.map((state, step) => [step, state] as const))('após %i correções, tudo o que o caminho promete fecha mesmo', (_step, state) => {
    const now = scan(state);
    for (const path of now.paths) {
      const listed = now.findings.filter(({ id }) => path.brokenBy.includes(id));
      expect(listed).toHaveLength(path.brokenBy.length);
      expect(listed.length).toBeGreaterThan(0);
      for (const finding of listed) expect(isOpen(path, scan(fix(state, finding)).paths)).toBe(false);
    }
  });
});
