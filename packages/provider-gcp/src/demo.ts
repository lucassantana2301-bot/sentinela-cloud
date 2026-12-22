import type { GcpClient } from './client.js';

export const DEMO_PROJECT_ID = 'loja-exemplo-demo';

const instance = (name: string, accessConfigs: unknown[]): unknown => ({
  name: `//compute.googleapis.com/projects/${DEMO_PROJECT_ID}/zones/us-central1-a/instances/${name}`,
  assetType: 'compute.googleapis.com/Instance',
  resource: { location: 'us-central1-a', data: { name, networkInterfaces: [{ accessConfigs }] } },
});

const firewall = (name: string, sourceRanges: string[], allowed: unknown[]): unknown => ({
  name: `//compute.googleapis.com/projects/${DEMO_PROJECT_ID}/global/firewalls/${name}`,
  assetType: 'compute.googleapis.com/Firewall',
  resource: { location: 'global', data: { name, direction: 'INGRESS', disabled: false, sourceRanges, allowed } },
});

const bucket = (name: string, publicAccessPrevention: string): unknown => ({
  name: `//storage.googleapis.com/${name}`,
  assetType: 'storage.googleapis.com/Bucket',
  resource: { location: 'us', data: { name, iamConfiguration: { publicAccessPrevention } } },
});

/** Respostas fictícias no formato das APIs. Os IPs são da faixa reservada para documentação (RFC 5737). */
const RESOURCES: readonly unknown[] = [
  instance('vm-site', [{ name: 'External NAT', natIP: '203.0.113.10' }]),
  instance('vm-banco', []),
  firewall('libera-ssh', ['0.0.0.0/0'], [{ IPProtocol: 'tcp', ports: ['22'] }]),
  firewall('libera-tudo', ['0.0.0.0/0'], [{ IPProtocol: 'all' }]),
  firewall('libera-https', ['0.0.0.0/0'], [{ IPProtocol: 'tcp', ports: ['443'] }]),
  bucket('loja-exemplo-fotos', 'inherited'),
  bucket('loja-exemplo-backups', 'enforced'),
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
    { role: 'roles/editor', members: ['serviceAccount:123456789012-compute@developer.gserviceaccount.com'] },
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
