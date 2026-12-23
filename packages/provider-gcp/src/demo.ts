import type { GcpClient } from './client.js';

export const DEMO_PROJECT_ID = 'loja-exemplo-demo';

const COMPUTE = `//compute.googleapis.com/projects/${DEMO_PROJECT_ID}`;
const NETWORK = `https://www.googleapis.com/compute/v1/projects/${DEMO_PROJECT_ID}/global/networks/default`;
const PROJECT_NUMBER = '123456789012';
const DEFAULT_ACCOUNT = '123456789012-compute@developer.gserviceaccount.com';

type Data = Readonly<Record<string, unknown>>;

const asset = (assetType: string, name: string, location: string, data: Data): unknown => ({
  name,
  assetType,
  ancestors: [`projects/${PROJECT_NUMBER}`],
  resource: { location, data },
});

const instance = (name: string, data: Data): unknown =>
  asset('compute.googleapis.com/Instance', `${COMPUTE}/zones/us-central1-a/instances/${name}`, 'us-central1-a', { name, ...data });

const firewall = (name: string, allowed: readonly Data[], data: Data = {}): unknown =>
  asset('compute.googleapis.com/Firewall', `${COMPUTE}/global/firewalls/${name}`, 'global', {
    name,
    network: NETWORK,
    direction: 'INGRESS',
    priority: 1000,
    disabled: false,
    sourceRanges: ['0.0.0.0/0'],
    allowed,
    logConfig: { enable: true },
    ...data,
  });

const bucket = (name: string, publicAccessPrevention: string): unknown =>
  asset('storage.googleapis.com/Bucket', `//storage.googleapis.com/${name}`, 'us', {
    name,
    iamConfiguration: { publicAccessPrevention, uniformBucketLevelAccess: { enabled: true } },
  });

const serviceAccountKey = (id: string, keyType: string, validAfterTime: string): unknown =>
  asset(
    'iam.googleapis.com/ServiceAccountKey',
    `//iam.googleapis.com/projects/${DEMO_PROJECT_ID}/serviceAccounts/123456789012/keys/${id}`,
    'global',
    { name: `projects/${DEMO_PROJECT_ID}/serviceAccounts/${DEFAULT_ACCOUNT}/keys/${id}`, keyType, validAfterTime },
  );

/** Respostas fictícias no formato das APIs. Os IPs são da faixa reservada para documentação (RFC 5737). */
const RESOURCES: readonly unknown[] = [
  asset('cloudresourcemanager.googleapis.com/Project', `//cloudresourcemanager.googleapis.com/projects/${PROJECT_NUMBER}`, 'global', {
    projectId: DEMO_PROJECT_ID,
    projectNumber: PROJECT_NUMBER,
    lifecycleState: 'ACTIVE',
  }),
  instance('vm-site', {
    networkInterfaces: [{ network: NETWORK, accessConfigs: [{ name: 'External NAT', natIP: '203.0.113.10' }] }],
    tags: { items: ['site'] },
    serviceAccounts: [{ email: DEFAULT_ACCOUNT, scopes: ['https://www.googleapis.com/auth/cloud-platform'] }],
    shieldedInstanceConfig: { enableSecureBoot: false },
  }),
  instance('vm-estoque', {
    networkInterfaces: [{ network: NETWORK }],
    shieldedInstanceConfig: { enableSecureBoot: true },
  }),
  firewall('libera-ssh', [{ IPProtocol: 'tcp', ports: ['22'] }]),
  firewall('libera-tudo', [{ IPProtocol: 'all' }]),
  firewall('libera-https', [{ IPProtocol: 'tcp', ports: ['443'] }], { targetTags: ['site'] }),
  bucket('loja-exemplo-fotos', 'inherited'),
  bucket('loja-exemplo-backups', 'enforced'),
  asset(
    'sqladmin.googleapis.com/Instance',
    `//cloudsql.googleapis.com/projects/${DEMO_PROJECT_ID}/instances/loja-pedidos`,
    'us-central1',
    {
      name: 'loja-pedidos',
      instanceType: 'CLOUD_SQL_INSTANCE',
      settings: {
        ipConfiguration: { ipv4Enabled: false, sslMode: 'ENCRYPTED_ONLY' },
        backupConfiguration: { enabled: false },
      },
    },
  ),
  serviceAccountKey('2024aaaa', 'USER_MANAGED', '2024-03-18T14:20:00Z'),
  serviceAccountKey('2026bbbb', 'SYSTEM_MANAGED', '2026-11-20T03:00:00Z'),
];

const BUCKET_POLICIES: readonly unknown[] = [
  {
    name: '//storage.googleapis.com/loja-exemplo-fotos',
    assetType: 'storage.googleapis.com/Bucket',
    iamPolicy: { bindings: [{ role: 'roles/storage.objectViewer', members: ['allUsers'] }] },
  },
];

const PROJECT_POLICY = {
  version: 3,
  bindings: [
    { role: 'roles/owner', members: ['user:dona@example.com'] },
    { role: 'roles/editor', members: [`serviceAccount:${DEFAULT_ACCOUNT}`] },
    { role: 'roles/viewer', members: ['group:suporte@example.com'] },
  ],
};

/** Simula o Google Cloud para demonstração e testes, sem rede nem credencial. */
export function createDemoClient(): GcpClient {
  return {
    get: (url) => {
      const contentType = new URL(url).searchParams.get('contentType');
      return Promise.resolve({ assets: contentType === 'IAM_POLICY' ? BUCKET_POLICIES : RESOURCES });
    },
    post: () => Promise.resolve(PROJECT_POLICY),
  };
}
