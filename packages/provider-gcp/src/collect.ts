import type { ComputeInstance, FirewallRule, Inventory, StorageBucket } from '@sentinela/core';
import type { GcpClient } from './client.js';
import { mapAuditLogging, mapBucket, mapFirewall, mapGrants, mapInstance, projectRef } from './map.js';
import type { Policy } from './schemas.js';
import { assetPageSchema, policyAssetSchema, policySchema, resourceAssetSchema } from './schemas.js';

const ASSET_API = 'https://cloudasset.googleapis.com/v1';
const RESOURCE_MANAGER_API = 'https://cloudresourcemanager.googleapis.com/v3';

const INSTANCE = 'compute.googleapis.com/Instance';
const FIREWALL = 'compute.googleapis.com/Firewall';
const BUCKET = 'storage.googleapis.com/Bucket';

const PAGE_SIZE = 1000;
/** Trava contra paginação sem fim; equivale a 500 mil recursos por consulta. */
const MAX_PAGES = 500;

const PROJECT_ID = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;

export function isValidProjectId(value: string): boolean {
  return PROJECT_ID.test(value);
}

/**
 * Coleta o inventário de um projeto. Falha de acesso interrompe tudo: um relatório
 * parcial pareceria "limpo". Só recursos isolados fora do formato viram aviso.
 */
export async function collectGcpInventory(
  client: GcpClient,
  projectId: string,
  now: () => Date = () => new Date(),
): Promise<Inventory> {
  if (!isValidProjectId(projectId)) throw new Error(`ID de projeto inválido: ${projectId}`);

  const [rawPolicy, resources, policies] = await Promise.all([
    client.post(`${RESOURCE_MANAGER_API}/projects/${projectId}:getIamPolicy`, {
      options: { requestedPolicyVersion: 3 },
    }),
    listAssets(client, projectId, 'RESOURCE', [INSTANCE, FIREWALL, BUCKET]),
    listAssets(client, projectId, 'IAM_POLICY', [BUCKET]),
  ]);

  const warnings: string[] = [];
  const bucketPolicies = new Map<string, Policy>();
  for (const raw of policies) {
    const parsed = policyAssetSchema.safeParse(raw);
    if (parsed.success) bucketPolicies.set(parsed.data.name, parsed.data.iamPolicy);
    else warnings.push(`Política de bucket ignorada (${assetName(raw)}): formato inesperado.`);
  }

  const instances: ComputeInstance[] = [];
  const firewallRules: FirewallRule[] = [];
  const buckets: StorageBucket[] = [];
  for (const raw of resources) {
    try {
      const asset = resourceAssetSchema.parse(raw);
      if (asset.assetType === INSTANCE) instances.push(mapInstance(asset));
      else if (asset.assetType === FIREWALL) firewallRules.push(mapFirewall(asset));
      else if (asset.assetType === BUCKET) buckets.push(mapBucket(asset, bucketPolicies.get(asset.name)));
    } catch {
      warnings.push(`Recurso ignorado (${assetName(raw)}): formato inesperado.`);
    }
  }

  const project = projectRef(projectId);
  const projectPolicy = policySchema.parse(rawPolicy);
  return {
    provider: 'gcp',
    scope: `projects/${projectId}`,
    collectedAt: now().toISOString(),
    grants: mapGrants(project, projectPolicy),
    instances,
    firewallRules,
    buckets,
    auditLogging: [mapAuditLogging(project, projectPolicy)],
    warnings,
  };
}

async function listAssets(
  client: GcpClient,
  projectId: string,
  contentType: 'RESOURCE' | 'IAM_POLICY',
  assetTypes: readonly string[],
): Promise<unknown[]> {
  const assets: unknown[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const query = new URLSearchParams({ contentType, pageSize: String(PAGE_SIZE) });
    for (const type of assetTypes) query.append('assetTypes', type);
    if (pageToken !== undefined) query.set('pageToken', pageToken);

    const result = assetPageSchema.parse(await client.get(`${ASSET_API}/projects/${projectId}/assets?${query}`));
    assets.push(...result.assets);
    if (result.nextPageToken === undefined || result.nextPageToken === '') return assets;
    pageToken = result.nextPageToken;
  }
  throw new Error(`Projeto grande demais: mais de ${MAX_PAGES} páginas de recursos.`);
}

function assetName(raw: unknown): string {
  return typeof raw === 'object' && raw !== null && 'name' in raw && typeof raw.name === 'string'
    ? raw.name
    : 'sem nome';
}
