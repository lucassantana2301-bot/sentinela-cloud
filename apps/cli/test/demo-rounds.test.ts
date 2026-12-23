import { describe, expect, it } from 'vitest';
import type { Inventory, ResourceKind, ResourceRef, ScanResult } from '@sentinela/core';
import { atOrAbove, compareScans } from '@sentinela/core';
import { collectGcpInventory, createDemoClient, DEMO_PROJECT_ID } from '@sentinela/provider-gcp';
import { demoRounds } from '../src/demo-rounds.js';
import { assess } from '../src/scan.js';

function scansOf(shop: Inventory): readonly [ScanResult, ScanResult, ScanResult, ScanResult, ScanResult] {
  const [start, slip, still, chained, end, ...extra] = demoRounds(shop).map(assess);
  if (!start || !slip || !still || !chained || !end || extra.length > 0) throw new Error('a sequência mudou de tamanho');
  return [start, slip, still, chained, end];
}

const seriousRules = (scan: ScanResult): string[] => atOrAbove(scan.findings, 'alta').map((finding) => finding.ruleId).sort();

// Só a forma da sequência: o conteúdo da loja de demonstração muda com as regras.
describe('sequência com a loja de demonstração', async () => {
  const shop = await collectGcpInventory(createDemoClient(), DEMO_PROJECT_ID);
  const whole = assess(shop);
  const [start, slip, still, chained, end] = scansOf(shop);

  it('começa e termina sem nada grave', () => {
    for (const scan of [start, end]) {
      expect(seriousRules(scan)).toEqual([]);
      expect(scan.attackPaths).toEqual([]);
    }
  });

  it('primeiro um erro grave, ainda sem caminho de ataque', () => {
    expect(seriousRules(slip)).toHaveLength(1);
    expect(slip.attackPaths).toEqual([]);
  });

  it('depois uma rodada parada, para mostrar que o vigia não repete aviso', () => {
    const { findings, paths, unread } = compareScans(slip, still);
    expect([...Object.values(findings), ...Object.values(paths), unread].flat()).toEqual([]);
  });

  it('em seguida piora, até formar o pior caminho de ataque da loja, se ela tiver algum', () => {
    expect(seriousRules(chained).length).toBeGreaterThan(seriousRules(still).length);
    expect(chained.attackPaths[0]?.id).toBe(whole.attackPaths[0]?.id);
  });

  it('usa só peças que existem na loja', () => {
    const known = whole.findings.map((finding) => finding.resource.id);
    for (const { resource } of chained.findings) expect(known).toContain(resource.id);
  });
});

describe('escolha dos erros', () => {
  const ref = (kind: ResourceKind, name: string): ResourceRef => ({ provider: 'gcp', kind, id: `//${name}`, name });
  const project = ref('project', 'loja');
  const email = 'maquina@loja.iam.gserviceaccount.com';

  /** Duas falhas altas e uma média que juntas dão o projeto, e um bucket público, que é um caminho mais curto. */
  const shop: Inventory = {
    provider: 'gcp',
    scope: 'projects/loja',
    collectedAt: '2026-12-22T12:00:00.000Z',
    grants: [{ resource: project, role: 'roles/editor', member: `serviceAccount:${email}`, memberType: 'default-service-account', broadRole: true }],
    instances: [
      {
        resource: ref('instance', 'vm-site'),
        hasPublicIp: true,
        publicIps: ['203.0.113.10'],
        networks: ['rede'],
        tags: [],
        identity: { email, isDefault: true, fullScope: true },
        serialPortEnabled: false,
        secureBoot: true,
      },
    ],
    firewallRules: [
      {
        resource: ref('firewall', 'libera-ssh'),
        direction: 'ingress',
        disabled: false,
        sourceRanges: ['0.0.0.0/0'],
        allows: [{ protocol: 'tcp', ports: [{ from: 22, to: 22 }] }],
        denies: [],
        priority: 1_000,
        network: 'rede',
        targetTags: [],
        targetServiceAccounts: [],
        logged: true,
      },
    ],
    buckets: [
      {
        resource: ref('bucket', 'fotos'),
        publicGrants: [{ role: 'roles/storage.objectViewer', member: 'allUsers' }],
        publicAccessPrevention: 'not-enforced',
        uniformAccess: true,
      },
    ],
    databases: [],
    serviceAccountKeys: [],
    auditLogging: [{ resource: project, dataAccessLogged: true }],
    warnings: [],
  };

  it('prefere a corrente mais longa e deixa de fora o erro que não faz parte dela', () => {
    const [start, slip, , chained] = scansOf(shop);
    expect(start.findings).toEqual([]);
    expect(seriousRules(slip)).toHaveLength(1);
    expect(seriousRules(chained)).toEqual(['SEN-IAM-003', 'SEN-NET-002']);
    expect(chained.attackPaths.map(({ steps }) => steps.map(({ kind }) => kind))).toEqual([
      ['internet', 'firewall', 'instance', 'identity', 'project'],
    ]);
  });

  it('sem caminho possível, junta todos os erros', () => {
    const [, , , chained] = scansOf({ ...shop, instances: [], buckets: [] });
    expect(seriousRules(chained)).toEqual(['SEN-IAM-003', 'SEN-NET-002']);
    expect(chained.attackPaths).toEqual([]);
  });
});
