import { describe, expect, it } from 'vitest';
import { evaluate } from '@sentinela/core';
import type { GcpClient } from '@sentinela/provider-gcp';
import { collectGcpInventory, createDemoClient, DEMO_PROJECT_ID } from '@sentinela/provider-gcp';
import { explain } from '../src/client.js';
import { mapAuditLogging, mapBucket, mapFirewall, mapGrants, memberType, parsePortRange, projectRef } from '../src/map.js';
import { policySchema } from '../src/schemas.js';

const PROJECT = 'projeto-teste';
const bucketAsset = (name: string, publicAccessPrevention: string) => ({
  name: `//storage.googleapis.com/${name}`,
  assetType: 'storage.googleapis.com/Bucket',
  resource: { data: { name, iamConfiguration: { publicAccessPrevention } } },
});
const publicPolicy = policySchema.parse({ bindings: [{ role: 'roles/storage.objectViewer', members: ['allUsers'] }] });

const client = (get: (url: URL) => unknown, policy: unknown = {}): GcpClient => ({
  get: (url) => Promise.resolve(get(new URL(url))),
  post: () => Promise.resolve(policy),
});

describe('coleta', () => {
  it('encontra os 8 problemas do ambiente de demonstração', async () => {
    const findings = evaluate(await collectGcpInventory(createDemoClient(), DEMO_PROJECT_ID));
    expect(findings.map((f) => f.ruleId)).toEqual([
      'SEN-NET-001', 'SEN-STO-001', 'SEN-IAM-002', 'SEN-IAM-003',
      'SEN-NET-002', 'SEN-LOG-001', 'SEN-NET-003', 'SEN-STO-002',
    ]);
  });

  it('percorre todas as páginas', async () => {
    const inventory = await collectGcpInventory(
      client((url) => {
        if (url.searchParams.get('contentType') === 'IAM_POLICY') return {};
        return url.searchParams.get('pageToken') === 'p2'
          ? { assets: [bucketAsset('b2', 'enforced')] }
          : { assets: [bucketAsset('b1', 'enforced')], nextPageToken: 'p2' };
      }),
      PROJECT,
    );
    expect(inventory.buckets.map((b) => b.resource.name)).toEqual(['b1', 'b2']);
  });

  it('avisa sobre recurso ilegível sem perder os demais', async () => {
    const inventory = await collectGcpInventory(
      client((url) =>
        url.searchParams.get('contentType') === 'IAM_POLICY'
          ? {}
          : { assets: [{ name: '//quebrado', assetType: 'x' }, bucketAsset('ok', 'enforced')] },
      ),
      PROJECT,
    );
    expect(inventory.buckets).toHaveLength(1);
    expect(inventory.warnings).toEqual([expect.stringContaining('//quebrado')]);
  });

  it('interrompe quando falta acesso, em vez de devolver relatório vazio', async () => {
    const denied: GcpClient = { get: () => Promise.reject(new Error('403')), post: () => Promise.resolve({}) };
    await expect(collectGcpInventory(denied, PROJECT)).rejects.toThrow('403');
  });

  it('recusa ID que alteraria a URL da API', async () => {
    await expect(collectGcpInventory(createDemoClient(), '../outro')).rejects.toThrow('inválido');
  });
});

describe('tradução dos recursos', () => {
  it('classifica membros', () => {
    expect(memberType('allUsers')).toBe('public');
    expect(memberType('user:a@example.com')).toBe('user');
    expect(memberType('serviceAccount:123-compute@developer.gserviceaccount.com')).toBe('default-service-account');
    expect(memberType('serviceAccount:app@p.iam.gserviceaccount.com')).toBe('service-account');
    expect(memberType('principalSet://iam.googleapis.com/x')).toBe('other');
  });

  it('não acusa a conta interna do Google, que tem Editor por padrão', async () => {
    const agent = 'serviceAccount:123456789012@cloudservices.gserviceaccount.com';
    expect(memberType(agent)).toBe('provider-managed');
    const inventory = await collectGcpInventory(
      client(() => ({}), { bindings: [{ role: 'roles/editor', members: [agent] }] }),
      PROJECT,
    );
    expect(evaluate(inventory).map((f) => f.ruleId)).toEqual(['SEN-LOG-001']);
  });

  it('ignora conta excluída que ainda aparece na política', () => {
    const policy = policySchema.parse({
      bindings: [{ role: 'roles/owner', members: ['deleted:user:a@example.com?uid=1', 'user:b@example.com'] }],
    });
    expect(mapGrants(projectRef(PROJECT), policy).map((g) => g.member)).toEqual(['user:b@example.com']);
  });

  it('exige leitura e gravação em allServices para considerar o registro ativo', () => {
    const status = (service: string, types: string[]) =>
      mapAuditLogging(
        projectRef(PROJECT),
        policySchema.parse({ auditConfigs: [{ service, auditLogConfigs: types.map((logType) => ({ logType })) }] }),
      ).dataAccessLogged;
    expect(status('allServices', ['DATA_READ', 'DATA_WRITE'])).toBe(true);
    expect(status('allServices', ['DATA_READ'])).toBe(false);
    expect(status('storage.googleapis.com', ['DATA_READ', 'DATA_WRITE'])).toBe(false);
  });

  it('não acusa bucket público quando a prevenção está imposta', () => {
    expect(mapBucket(bucketAsset('b', 'enforced'), publicPolicy).publicGrants).toEqual([]);
    expect(mapBucket(bucketAsset('b', 'inherited'), publicPolicy).publicGrants).toHaveLength(1);
  });

  it('lê portas e o número IANA do TCP', () => {
    const rule = mapFirewall({
      name: 'fw', assetType: 'compute.googleapis.com/Firewall',
      resource: { data: { name: 'fw', sourceRanges: ['0.0.0.0/0'], allowed: [{ IPProtocol: '6', ports: ['20-25'] }] } },
    });
    expect(rule.allows).toEqual([{ protocol: 'tcp', ports: [{ from: 20, to: 25 }] }]);
    expect(() => parsePortRange('abc')).toThrow('inválida');
  });
});

describe('mensagens de erro', () => {
  it.each([
    [new Error('Could not load the default credentials.'), 'application-default login'],
    [Object.assign(new Error('API has not been used in project'), { status: 403 }), 'gcloud services enable'],
    [Object.assign(new Error('denied'), { response: { status: 403 } }), 'roles/cloudasset.viewer'],
    [Object.assign(new Error('x'), { status: 404 }), 'Projeto não encontrado'],
  ])('orienta como resolver: %s', (error, expected) => {
    expect(explain(error, 'cloudasset.googleapis.com').message).toContain(expected);
  });
});
