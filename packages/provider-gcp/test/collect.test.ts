import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { GoogleAuth, OAuth2Client } from 'google-auth-library';
import { describe, expect, it, vi } from 'vitest';
import { compareScans, evaluate, findAttackPaths } from '@sentinela/core';
import type { GcpClient } from '@sentinela/provider-gcp';
import { collectGcpInventory, createDemoClient, createGcpClient, GcpAccessError } from '@sentinela/provider-gcp';
import { explain } from '../src/client.js';
import { bucketAsset, databaseAsset, firewallAsset, keyAsset, projectAsset, vmAsset } from './assets.js';

const PROJECT = 'projeto-teste';

/** Uma política comum: vazia, ela geraria um aviso próprio. */
const SOMEONE = { bindings: [{ role: 'roles/viewer', members: ['user:a@example.com'] }] };

const client = (get: (url: URL) => unknown, policy: unknown = SOMEONE): GcpClient => ({
  get: (url) => Promise.resolve(get(new URL(url))),
  post: () => Promise.resolve(policy),
});

/** Responde à consulta de recursos; a de políticas de bucket vem vazia. */
const resources = (get: (url: URL) => unknown): GcpClient =>
  client((url) => (url.searchParams.get('contentType') === 'RESOURCE' ? get(url) : {}));

/** Um projeto com esta política e estes recursos, além dele mesmo. */
const project = (policy: unknown, assets: readonly unknown[] = [], policies: readonly unknown[] = []): GcpClient =>
  client((url) => ({ assets: url.searchParams.get('contentType') === 'RESOURCE' ? [projectAsset(), ...assets] : policies }), policy);

describe('coleta', () => {
  it('percorre todas as páginas, com todos os tipos de recurso', async () => {
    const pages: Record<string, unknown> = {
      inicio: { assets: [bucketAsset('b1'), databaseAsset()], nextPageToken: 'p2' },
      p2: { assets: [vmAsset(), keyAsset()], nextPageToken: 'p3' },
      p3: { assets: [firewallAsset(), bucketAsset('b2')] },
    };
    const requested: string[][] = [];
    const inventory = await collectGcpInventory(
      resources((url) => {
        requested.push(url.searchParams.getAll('assetTypes'));
        return pages[url.searchParams.get('pageToken') ?? 'inicio'];
      }),
      PROJECT,
    );
    expect(inventory.buckets.map((b) => b.resource.name)).toEqual(['b1', 'b2']);
    expect(inventory.databases.map((d) => d.resource.name)).toEqual(['pedidos']);
    expect(inventory.serviceAccountKeys.map((k) => k.resource.name)).toEqual(['app/11112222']);
    expect(inventory.instances).toHaveLength(1);
    expect(inventory.firewallRules).toHaveLength(1);
    expect(inventory.warnings).toEqual([]);
    const types = [
      'compute.googleapis.com/Instance', 'compute.googleapis.com/Firewall', 'storage.googleapis.com/Bucket',
      'sqladmin.googleapis.com/Instance', 'iam.googleapis.com/ServiceAccountKey',
      'cloudresourcemanager.googleapis.com/Project',
    ];
    expect(requested).toEqual([types, types, types]);
  });

  it('API que o projeto não usa não é erro nem aviso', async () => {
    const inventory = await collectGcpInventory(resources(() => ({ assets: [bucketAsset('b')] })), PROJECT);
    expect(inventory).toMatchObject({ instances: [], firewallRules: [], databases: [], serviceAccountKeys: [], warnings: [] });
  });

  it('avisa sobre recurso ilegível sem perder os demais', async () => {
    const broken = [
      { name: '//quebrado', assetType: 'x' },
      vmAsset({ networkInterfaces: 'texto' }),
      firewallAsset({ priority: 'alta' }),
      databaseAsset({ ipConfiguration: { ipv4Enabled: 'sim' } }),
      keyAsset({ validAfterTime: 'ontem' }),
    ];
    const inventory = await collectGcpInventory(resources(() => ({ assets: [...broken, bucketAsset('ok')] })), PROJECT);
    expect(inventory.buckets).toHaveLength(1);
    expect(inventory.warnings).toEqual(broken.map(({ name }) => expect.stringContaining(`(${name})`)));
    expect(inventory.unread?.map(({ id, kind, part }) => [id, kind, part])).toEqual([
      ['//quebrado', undefined, 'resource'],
      ...broken.slice(1).map(({ name }, i) => [name, ['instance', 'firewall', 'database', 'service-account-key'][i], 'resource']),
    ]);
  });

  it('recurso sem nome também fica registrado como não lido', async () => {
    const nameless = { assetType: 'storage.googleapis.com/Bucket' };
    const { unread } = await collectGcpInventory(resources(() => ({ assets: [nameless, null] })), PROJECT);
    expect(unread).toEqual([
      { id: '', name: 'sem nome', part: 'resource', kind: 'bucket' },
      { id: '', name: 'sem nome', part: 'resource' },
    ]);
  });

  it.each<[string, string, unknown[], number]>([
    ['ausente', 'inherited', [], 1],
    ['ilegível', 'inherited', [{ ...bucketAsset('b'), iamPolicy: { bindings: 7 } }], 1],
    ['ausente, mas com a prevenção imposta', 'enforced', [], 0],
    ['ilegível, mas com a prevenção imposta', 'enforced', [{ ...bucketAsset('b'), iamPolicy: { bindings: 7 } }], 0],
    ['lida', 'inherited', [{ ...bucketAsset('b'), iamPolicy: {} }], 0],
  ])('política de bucket %s', async (_name, publicAccessPrevention, policies, count) => {
    const { unread, warnings } = await collectGcpInventory(
      client((url) => ({ assets: url.searchParams.get('contentType') === 'RESOURCE' ? [bucketAsset('b', { publicAccessPrevention })] : policies })),
      PROJECT,
    );
    expect(unread).toEqual(count === 0 ? [] : [{ id: '//storage.googleapis.com/b', name: 'b', part: 'access-policy', kind: 'bucket' }]);
    expect(warnings.length).toBeGreaterThanOrEqual(count);
  });

  it.each([`projects/${PROJECT}/roles/leitorDeMetricas`, 'organizations/1/roles/leitor', 'roles/iam.roleAdmin'])('avisa que não analisa %s', async (role) => {
    const policy = { bindings: [{ role, members: ['user:a@example.com'] }, { role: 'roles/viewer', members: ['user:a@example.com'] }] };
    const { warnings, unread } = await collectGcpInventory(project(policy), PROJECT);
    expect(warnings).toEqual([expect.stringContaining(role)]);
    expect(unread).toEqual([]);
  });

  it.each<[string, string, string, boolean]>([
    ['pessoa com papel de agente', 'roles/run.serviceAgent', 'user:a@example.com', true],
    ['conta comum com papel de agente', 'roles/run.serviceAgent', 'serviceAccount:app@p.iam.gserviceaccount.com', true],
    ['conta que imita o nome de um agente', 'roles/run.serviceAgent', 'serviceAccount:service-123456789012@projeto-qualquer.iam.gserviceaccount.com', true],
    ['agente de outro projeto', 'roles/run.serviceAgent', 'serviceAccount:service-666666666666@serverless-robot-prod.iam.gserviceaccount.com', true],
    ['o próprio agente', 'roles/run.serviceAgent', 'serviceAccount:service-123456789012@serverless-robot-prod.iam.gserviceaccount.com', false],
    ['agente novo do Google', 'roles/eventarc.serviceAgent', 'serviceAccount:service-123456789012@gcp-sa-eventarc.iam.gserviceaccount.com', false],
    ['conta excluída', 'roles/run.serviceAgent', 'deleted:user:a@example.com?uid=1', false],
    ['papel comum', 'roles/run.viewer', 'user:a@example.com', false],
  ])('papel feito para agente do Google: %s', async (_name, role, member, warned) => {
    const { warnings, unread } = await collectGcpInventory(project({ bindings: [{ role, members: [member] }, ...SOMEONE.bindings] }), PROJECT);
    expect(warnings).toEqual(warned ? [expect.stringContaining(`(${role})`)] : []);
    expect(unread).toEqual([]);
  });

  it('listagem vazia, sem nem o projeto, avisa que pode estar incompleta', async () => {
    const { warnings, unread } = await collectGcpInventory(resources(() => ({})), PROJECT);
    expect(warnings).toEqual([expect.stringContaining('vazia')]);
    expect(unread).toEqual([{ id: '', name: 'sem nome', part: 'resource' }]);
    // Só faltar o projeto não basta: pode ser que o Google não o devolva.
    expect((await collectGcpInventory(resources(() => ({ assets: [firewallAsset()] })), PROJECT)).warnings).toEqual([]);
    expect((await collectGcpInventory(project(SOMEONE), PROJECT)).warnings).toEqual([]);
  });

  it.each<[string, unknown]>([
    ['vazia', {}],
    ['sem membro nenhum', { bindings: [{ role: 'roles/owner', members: [] }] }],
    ['só com conta excluída', { bindings: [{ role: 'roles/owner', members: ['deleted:user:a@example.com?uid=1'] }] }],
  ])('política do projeto %s vira aviso: os papéis podem vir da organização', async (_name, policy) => {
    const { warnings, unread } = await collectGcpInventory(project(policy), PROJECT);
    const id = `//cloudresourcemanager.googleapis.com/projects/${PROJECT}`;
    expect(warnings).toEqual([expect.stringContaining(`(${id})`)]);
    expect(unread).toEqual([{ id, name: PROJECT, kind: 'project', part: 'access-policy' }]);
  });

  it('com a política do projeto vazia, o que dependia dela fica sem verificação, e não corrigido nem mais curto', async () => {
    const nic = { network: 'global/networks/default', accessConfigs: [{ natIP: '203.0.113.10' }] };
    const email = `app@${PROJECT}.iam.gserviceaccount.com`;
    const assets = [
      vmAsset({ networkInterfaces: [nic], serviceAccounts: [{ email, scopes: ['https://www.googleapis.com/auth/cloud-platform'] }] }),
      firewallAsset({ sourceRanges: ['0.0.0.0/0'], allowed: [{ IPProtocol: 'tcp', ports: ['22'] }] }),
    ];
    const scanWith = async (policy: unknown) => {
      const inventory = await collectGcpInventory(project(policy, assets), PROJECT);
      const findings = evaluate(inventory);
      return { inventory, findings, attackPaths: findAttackPaths(inventory, findings) };
    };
    const before = await scanWith({ bindings: [{ role: 'roles/editor', members: [`serviceAccount:${email}`] }] });
    const after = await scanWith({});
    expect([before, after].map(({ attackPaths }) => attackPaths.map(({ steps }) => steps.at(-1)?.kind))).toEqual([['project'], ['instance']]);

    const { findings, paths } = compareScans(before, after);
    expect([paths.unverified.length, paths.shortened, paths.closed, paths.opened]).toEqual([1, [], [], []]);
    expect([findings.unverified.map(({ ruleId }) => ruleId), findings.fixed]).toEqual([['SEN-IAM-003'], []]);
    // As views do BigQuery reconhecem o recurso não lido por este trecho do aviso.
    expect(after.inventory.warnings).toEqual([expect.stringContaining(`(${findings.unverified[0]?.resource.id})`)]);
  });

  it('recurso repetido entre páginas conta uma vez', async () => {
    const { firewallRules, buckets } = await collectGcpInventory(project(SOMEONE, [firewallAsset(), bucketAsset('b'), firewallAsset()]), PROJECT);
    expect([firewallRules.length, buckets.length]).toEqual([1, 1]);
  });

  it('política repetida: vale tudo o que qualquer uma delas abre', async () => {
    const policy = (role: string, member: string) => ({ ...bucketAsset('b'), iamPolicy: { bindings: [{ role, members: [member] }] } });
    const open = policy('roles/storage.objectViewer', 'allUsers');
    for (const policies of [[open, policy('roles/storage.admin', 'user:a@example.com')], [open, open]]) {
      const { buckets } = await collectGcpInventory(project(SOMEONE, [bucketAsset('b', { publicAccessPrevention: 'inherited' })], policies), PROJECT);
      expect(buckets[0]?.publicGrants).toEqual([{ role: 'roles/storage.objectViewer', member: 'allUsers' }]);
    }
  });

  it('Editor para todas as contas da organização alcança a conta da máquina', async () => {
    const member = 'principalSet://cloudresourcemanager.googleapis.com/organizations/999/type/ServiceAccount';
    const home = { ...projectAsset(), ancestors: ['projects/123456789012', 'folders/777', 'organizations/999'] };
    const { grants } = await collectGcpInventory(project({ bindings: [{ role: 'roles/editor', members: [member] }] }, [home]), PROJECT);
    expect(grants[0]?.everyServiceAccount).toBe(true);
  });

  it.each(['política do projeto', 'RESOURCE', 'IAM_POLICY'])('interrompe quando falta acesso só em %s, em vez de devolver relatório parcial', async (denied) => {
    const forbid = (isDenied: boolean): Promise<unknown> => (isDenied ? Promise.reject(new Error(`403 ${denied}`)) : Promise.resolve({}));
    const partial: GcpClient = {
      get: (url) => forbid(new URL(url).searchParams.get('contentType') === denied),
      post: () => forbid(denied === 'política do projeto'),
    };
    await expect(collectGcpInventory(partial, PROJECT)).rejects.toThrow(`403 ${denied}`);
  });

  it('interrompe quando a paginação não acaba', async () => {
    await expect(collectGcpInventory(client(() => ({ nextPageToken: 'mais' })), PROJECT)).rejects.toThrow('Projeto grande demais');
  });

  it('recusa ID que alteraria a URL da API', async () => {
    await expect(collectGcpInventory(createDemoClient(), '../outro')).rejects.toThrow('inválido');
  });

  const AGENTS = {
    bindings: [
      { role: 'roles/editor', members: ['serviceAccount:123456789012@cloudservices.gserviceaccount.com'] },
      { role: 'roles/iam.serviceAccountTokenCreator', members: ['serviceAccount:service-123456789012@gcp-sa-pubsub.iam.gserviceaccount.com'] },
    ],
  };
  const from = (name: string, ...ancestors: string[]) => ({
    ...bucketAsset(name, { publicAccessPrevention: 'enforced', uniformBucketLevelAccess: { enabled: true } }),
    ancestors,
  });
  const AGENTS_ACCUSED = ['SEN-IAM-003', 'SEN-IAM-005', 'SEN-LOG-001'];

  it.each<[string, unknown[], string[]]>([
    ['não são acusadas no próprio projeto', [projectAsset('123456789012')], ['SEN-LOG-001']],
    ['nem quando o número vem como número', [projectAsset(123456789012)], ['SEN-LOG-001']],
    ['nem quando o número só vem nos ancestrais', [from('b', 'projects/123456789012', 'organizations/1')], ['SEN-LOG-001']],
    ['são acusadas quando vêm de outro projeto', [projectAsset('666666666666')], AGENTS_ACCUSED],
    ['são acusadas quando não se sabe o número', [], AGENTS_ACCUSED],
    ['são acusadas quando as respostas não concordam', [from('a', 'projects/123456789012'), from('b', 'projects/666666666666')], AGENTS_ACCUSED],
  ])('contas internas do Google %s', async (_name, assets, expected) => {
    const inventory = await collectGcpInventory(
      client((url) => (url.searchParams.get('contentType') === 'RESOURCE' ? { assets } : {}), AGENTS),
      PROJECT,
    );
    expect(evaluate(inventory).map((f) => f.ruleId)).toEqual(expected);
  });
});

/** Tudo o que o Sentinela pode pedir ao Google. Pedido novo que só leia entra aqui; que altere, nunca. */
const READS = [
  /^GET https:\/\/cloudasset\.googleapis\.com\/v1\/projects\/projeto-teste\/assets$/,
  /^POST https:\/\/cloudresourcemanager\.googleapis\.com\/v3\/projects\/projeto-teste:getIamPolicy$/,
];

describe('só leitura', () => {
  it('a coleta inteira só faz consultas de leitura', async () => {
    const calls: string[] = [];
    const record = (method: string, url: string): void => {
      calls.push(`${method} ${url.split('?')[0]}`);
    };
    const assets = [projectAsset(), vmAsset(), firewallAsset(), bucketAsset('b', {}), databaseAsset(), keyAsset(), { assetType: 'quebrado' }];
    await collectGcpInventory(
      {
        get: (url) => {
          record('GET', url);
          return Promise.resolve({ assets, ...(url.includes('pageToken') ? {} : { nextPageToken: 'p2' }) });
        },
        post: (url) => {
          record('POST', url);
          return Promise.resolve(SOMEONE);
        },
      },
      PROJECT,
    );
    // Duas páginas de recursos, duas de políticas e a política do projeto.
    expect(calls).toHaveLength(5);
    expect(calls.filter((call) => !READS.some((read) => read.test(call)))).toEqual([]);
  });

  const POLICY = 'https://cloudresourcemanager.googleapis.com/v3/projects/projeto-teste';
  const ASSETS = 'https://cloudasset.googleapis.com/v1/projects/projeto-teste';
  it.each<['get' | 'post', string]>([
    ['post', `${POLICY}:setIamPolicy`],
    ['post', `${POLICY}:getIamPolicy/../projeto-teste:setIamPolicy`],
    ['post', `${POLICY}:setIamPolicy?x=:getIamPolicy`],
    ['post', `${ASSETS}/assets`],
    ['post', `${ASSETS}:exportAssets`],
    ['post', 'https://example.com/v3/projects/projeto-teste:getIamPolicy'],
    ['post', 'http://cloudresourcemanager.googleapis.com/v3/projects/projeto-teste:getIamPolicy'],
    ['get', POLICY],
    ['get', `${ASSETS}/assets/x`],
    ['get', 'https://cloudasset.googleapis.com.example.com/v1/projects/projeto-teste/assets'],
  ])('o cliente recusa, antes do login, o que não é uma das duas consultas: %s %s', async (method, url) => {
    const { get, post } = createGcpClient();
    await expect(method === 'get' ? get(url) : post(url, {})).rejects.toThrow('Consulta recusada');
  });
});

describe('mensagens de erro', () => {
  it.each([
    [new Error('Could not load the default credentials.'), 'application-default login'],
    [Object.assign(new Error('API has not been used in project'), { status: 403 }), 'gcloud services enable'],
    [Object.assign(new Error('denied'), { response: { status: 403 } }), 'roles/cloudasset.viewer'],
    [Object.assign(new Error('denied'), { status: 403 }), 'roles/iam.securityReviewer e roles/serviceusage.serviceUsageConsumer'],
    [Object.assign(new Error('x'), { status: 404 }), 'Projeto não encontrado'],
  ])('orienta como resolver: %s', (error, expected) => {
    expect(explain(error, 'cloudasset.googleapis.com').message).toContain(expected);
  });
});

describe('cancelamento', () => {
  it('para entre uma página e outra, mesmo com um cliente que ignora o sinal', async () => {
    const stop = new AbortController();
    let calls = 0;
    const endless = client(() => {
      calls += 1;
      if (calls === 5) stop.abort(new Error('chega'));
      return { nextPageToken: 'mais' };
    });
    await expect(collectGcpInventory(endless, PROJECT, undefined, stop.signal)).rejects.toThrow('chega');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(calls).toBeLessThanOrEqual(6);
  });

  it('não consulta nada se já estava cancelado', async () => {
    let calls = 0;
    const counting: GcpClient = { get: () => Promise.resolve(void (calls += 1)), post: () => Promise.resolve(void (calls += 1)) };
    await expect(collectGcpInventory(counting, PROJECT, undefined, AbortSignal.abort(new Error('chega')))).rejects.toThrow('chega');
    expect(calls).toBe(0);
  });

  it('o cliente de verdade derruba a consulta em andamento e não tenta de novo', async () => {
    const login = new OAuth2Client();
    login.setCredentials({ access_token: 'inventado' });
    const getClient = vi.spyOn(GoogleAuth.prototype, 'getClient').mockResolvedValue(login);
    const stop = new AbortController();
    let requests = 0;
    let dropped = 0;
    const server = createServer((request) => {
      requests += 1;
      request.socket.on('close', () => (dropped += 1));
      setTimeout(() => {
        stop.abort();
      }, 10);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const { port } = server.address() as AddressInfo;
      // O cliente só aceita os endereços do Google; aqui a rede leva o pedido ao servidor de mentira.
      const send = login.request.bind(login);
      vi.spyOn(login, 'request').mockImplementation((options) => send({ ...options, url: `http://127.0.0.1:${port}/` }));
      const google = createGcpClient();
      await expect(google.get('https://cloudasset.googleapis.com/v1/projects/projeto-teste/assets', stop.signal)).rejects.toBeInstanceOf(GcpAccessError);
      await vi.waitFor(() => {
        expect(dropped).toBe(1);
      });
      expect(requests).toBe(1);
      await expect(google.post('https://cloudresourcemanager.googleapis.com/v3/projects/projeto-teste:getIamPolicy', {}, stop.signal)).rejects.toBeInstanceOf(GcpAccessError);
      expect(requests).toBe(1);
    } finally {
      getClient.mockRestore();
      server.closeAllConnections();
      server.close();
    }
  });
});
