import type { ResourceAsset } from '../src/schemas.js';

type Data = Record<string, unknown>;

const COMPUTE = '//compute.googleapis.com/projects/projeto-teste';

/** Recursos no formato que a Cloud Asset Inventory devolve. */
const asset = (assetType: string, name: string, data: Data): ResourceAsset => ({ name, assetType, resource: { data } });

/** Toda máquina tem ao menos uma placa de rede. */
export const vmAsset = (data: Data = {}, name = 'vm'): ResourceAsset =>
  asset('compute.googleapis.com/Instance', `${COMPUTE}/zones/us-central1-a/instances/${name}`, { name, networkInterfaces: [{}], ...data });

export const firewallAsset = (data: Data = {}, name = 'fw'): ResourceAsset =>
  asset('compute.googleapis.com/Firewall', `${COMPUTE}/global/firewalls/${name}`, {
    name,
    // Toda regra libera ou bloqueia algo.
    ...('denied' in data ? {} : { allowed: [{ IPProtocol: 'tcp', ports: ['443'] }] }),
    ...data,
  });

/** Vem na mesma listagem dos recursos. */
export const projectAsset = (projectNumber: unknown = '123456789012', projectId = 'projeto-teste'): ResourceAsset =>
  asset('cloudresourcemanager.googleapis.com/Project', '//cloudresourcemanager.googleapis.com/projects/123456789012', { projectId, projectNumber });

export const bucketAsset = (name: string, iamConfiguration: Data = { publicAccessPrevention: 'enforced' }): ResourceAsset =>
  asset('storage.googleapis.com/Bucket', `//storage.googleapis.com/${name}`, { name, iamConfiguration });

export const databaseAsset = (settings: Data = {}, data: Data = {}): ResourceAsset =>
  asset('sqladmin.googleapis.com/Instance', '//cloudsql.googleapis.com/projects/projeto-teste/instances/pedidos', {
    name: 'pedidos',
    settings,
    ...data,
  });

export const keyAsset = (data: Data = {}): ResourceAsset =>
  asset('iam.googleapis.com/ServiceAccountKey', '//iam.googleapis.com/projects/projeto-teste/serviceAccounts/1/keys/11112222', {
    name: 'projects/projeto-teste/serviceAccounts/app@projeto-teste.iam.gserviceaccount.com/keys/11112222333344445555',
    keyType: 'USER_MANAGED',
    validAfterTime: '2026-01-10T12:00:00Z',
    ...data,
  });
