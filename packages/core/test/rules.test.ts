import { describe, expect, it } from 'vitest';
import type { FirewallAllow, FirewallRule, Inventory, ResourceKind, ResourceRef } from '@sentinela/core';
import { atOrAbove, evaluate, RULES, summarize, toBigQueryRow, toNdjson } from '@sentinela/core';

const ref = (kind: ResourceKind, name: string): ResourceRef => ({ provider: 'gcp', kind, id: `//teste/${name}`, name });

const inventory = (overrides: Partial<Inventory> = {}): Inventory => ({
  provider: 'gcp',
  scope: 'projects/teste-123',
  collectedAt: '2026-01-01T00:00:00.000Z',
  grants: [],
  instances: [],
  firewallRules: [],
  buckets: [],
  auditLogging: [],
  warnings: [],
  ...overrides,
});

const firewall = (allows: FirewallAllow[], overrides: Partial<FirewallRule> = {}): Inventory =>
  inventory({
    firewallRules: [
      { resource: ref('firewall', 'fw'), direction: 'ingress', disabled: false, sourceRanges: ['0.0.0.0/0'], allows, ...overrides },
    ],
  });

const ruleIds = (input: Inventory): string[] => evaluate(input).map((f) => f.ruleId);

describe('regras de IAM', () => {
  const grant = (memberType: 'user' | 'default-service-account' | 'public', broadRole: boolean) =>
    inventory({
      grants: [{ resource: ref('project', 'p'), role: 'roles/x', member: 'm', memberType, broadRole }],
    });

  it('separa pessoa, conta de serviço e público', () => {
    expect(ruleIds(grant('user', true))).toEqual(['SEN-IAM-002']);
    expect(ruleIds(grant('default-service-account', true))).toEqual(['SEN-IAM-003']);
    expect(ruleIds(grant('public', false))).toEqual(['SEN-IAM-001']);
  });

  it('ignora papel específico', () => {
    expect(ruleIds(grant('user', false))).toEqual([]);
  });

  it('gera IDs distintos para duas pessoas com o mesmo papel no mesmo projeto', () => {
    const resource = ref('project', 'p');
    const findings = evaluate(
      inventory({
        grants: ['user:a@example.com', 'user:b@example.com'].map((member) => ({
          resource, role: 'roles/owner', member, memberType: 'user' as const, broadRole: true,
        })),
      }),
    );
    expect(new Set(findings.map((f) => f.id)).size).toBe(2);
  });
});

describe('regras de firewall', () => {
  it.each<[string, FirewallAllow[], string[]]>([
    ['todos os protocolos', [{ protocol: 'all', ports: 'all' }], ['SEN-NET-001']],
    ['TCP sem porta definida', [{ protocol: 'tcp', ports: 'all' }], ['SEN-NET-001']],
    ['TCP 0-65535', [{ protocol: 'tcp', ports: [{ from: 0, to: 65535 }] }], ['SEN-NET-001']],
    ['SSH dentro de uma faixa', [{ protocol: 'tcp', ports: [{ from: 20, to: 25 }] }], ['SEN-NET-002']],
    ['RDP', [{ protocol: 'tcp', ports: [{ from: 3389, to: 3389 }] }], ['SEN-NET-002']],
    ['só HTTPS', [{ protocol: 'tcp', ports: [{ from: 443, to: 443 }] }], []],
    ['UDP na porta 22', [{ protocol: 'udp', ports: [{ from: 22, to: 22 }] }], []],
    ['ICMP', [{ protocol: 'icmp', ports: 'all' }], []],
  ])('%s', (_name, allows, expected) => {
    expect(ruleIds(firewall(allows))).toEqual(expected);
  });

  it.each<[string, Partial<FirewallRule>, number]>([
    ['regra desativada', { disabled: true }, 0],
    ['regra de saída', { direction: 'egress' }, 0],
    ['origem restrita', { sourceRanges: ['35.235.240.0/20'] }, 0],
    ['internet via IPv6', { sourceRanges: ['::/0'] }, 1],
  ])('%s', (_name, overrides, count) => {
    expect(evaluate(firewall([{ protocol: 'all', ports: 'all' }], overrides))).toHaveLength(count);
  });
});

describe('regras de máquina, bucket e registro', () => {
  it('acusa IP efêmero mesmo com a máquina desligada', () => {
    const [finding] = evaluate(inventory({ instances: [{ resource: ref('instance', 'vm'), hasPublicIp: true, publicIps: [] }] }));
    expect(finding?.ruleId).toBe('SEN-NET-003');
    expect(finding?.detail).toContain('quando a máquina liga');
  });

  it('acusa bucket público e a falta de prevenção', () => {
    const resource = ref('bucket', 'b');
    const publicGrants = [{ role: 'roles/storage.objectViewer', member: 'allUsers' }];
    expect(ruleIds(inventory({ buckets: [{ resource, publicGrants, publicAccessPrevention: 'not-enforced' }] }))).toEqual([
      'SEN-STO-001', 'SEN-STO-002',
    ]);
    expect(ruleIds(inventory({ buckets: [{ resource, publicGrants: [], publicAccessPrevention: 'enforced' }] }))).toEqual([]);
  });

  it('acusa registro de acesso a dados desligado', () => {
    const resource = ref('project', 'p');
    expect(ruleIds(inventory({ auditLogging: [{ resource, dataAccessLogged: false }] }))).toEqual(['SEN-LOG-001']);
    expect(ruleIds(inventory({ auditLogging: [{ resource, dataAccessLogged: true }] }))).toEqual([]);
  });
});

describe('resultado', () => {
  const sample = firewall([{ protocol: 'all', ports: 'all' }]);

  it('mantém o mesmo ID entre varreduras', () => {
    expect(evaluate(sample)[0]?.id).toBe(evaluate({ ...sample, collectedAt: '2026-02-01T00:00:00.000Z' })[0]?.id);
  });

  it('resume e filtra por gravidade', () => {
    const findings = evaluate(sample);
    expect(summarize(findings)).toEqual({ total: 1, bySeverity: { critica: 1, alta: 0, media: 0, baixa: 0 } });
    expect(atOrAbove(findings, 'critica')).toHaveLength(1);
  });

  it('não repete ID de regra', () => {
    expect(new Set(RULES.map((r) => r.id)).size).toBe(RULES.length);
  });

  it('gera linha no BigQuery mesmo sem achados', () => {
    const { provider, scope, collectedAt, warnings } = inventory();
    const result = { scanId: 'x', inventory: { provider, scope, collectedAt, warnings }, findings: [] };
    expect(toBigQueryRow(result)).toMatchObject({ scan_id: 'x', findings: [] });
    expect(toNdjson(result).trimEnd().split('\n')).toHaveLength(1);
  });
});
