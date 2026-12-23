import type {
  ComputeInstance,
  DatabaseInstance,
  FirewallRule,
  Inventory,
  ResourceKind,
  ServiceAccountKey,
  StorageBucket,
  UnreadResource,
} from '@sentinela/core';
import { z } from 'zod';
import type { GcpClient } from './client.js';
import {
  mapAuditLogging,
  mapBucket,
  mapDatabase,
  mapFirewall,
  mapGrants,
  mapInstance,
  mapServiceAccountKey,
  projectRef,
} from './map.js';
import type { ProjectIdentity } from './members.js';
import { isOwnAgent } from './members.js';
import { isAgentRole, isNotAnalyzed, powerOf } from './roles.js';
import type { Policy } from './schemas.js';
import { assetPageSchema, policyAssetSchema, policySchema, projectSchema, resourceAssetSchema } from './schemas.js';

const ASSET_API = 'https://cloudasset.googleapis.com/v1';
const RESOURCE_MANAGER_API = 'https://cloudresourcemanager.googleapis.com/v3';

const INSTANCE = 'compute.googleapis.com/Instance';
const FIREWALL = 'compute.googleapis.com/Firewall';
const BUCKET = 'storage.googleapis.com/Bucket';
const DATABASE = 'sqladmin.googleapis.com/Instance';
const SERVICE_ACCOUNT_KEY = 'iam.googleapis.com/ServiceAccountKey';
/** Só para saber o número do projeto, que diz de quem é cada agente de serviço. */
const PROJECT = 'cloudresourcemanager.googleapis.com/Project';

const KIND: ReadonlyMap<string, ResourceKind> = new Map<string, ResourceKind>([
  [INSTANCE, 'instance'],
  [FIREWALL, 'firewall'],
  [BUCKET, 'bucket'],
  [DATABASE, 'database'],
  [SERVICE_ACCOUNT_KEY, 'service-account-key'],
  [PROJECT, 'project'],
]);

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
  signal?: AbortSignal,
): Promise<Inventory> {
  if (!isValidProjectId(projectId)) throw new Error(`ID de projeto inválido: ${projectId}`);

  signal?.throwIfAborted();
  const [rawPolicy, resources, policies] = await Promise.all([
    client.post(`${RESOURCE_MANAGER_API}/projects/${projectId}:getIamPolicy`, {
      options: { requestedPolicyVersion: 3 },
    }, signal),
    // Uma API que o projeto não usa só não devolve recursos; não é falta de acesso.
    listAssets(client, projectId, 'RESOURCE', [INSTANCE, FIREWALL, BUCKET, DATABASE, SERVICE_ACCOUNT_KEY, PROJECT], signal),
    listAssets(client, projectId, 'IAM_POLICY', [BUCKET], signal),
  ]);

  const collectedAt = now().toISOString();
  const warnings: string[] = [];
  const unread: UnreadResource[] = [];
  const skip = (raw: unknown, part: UnreadResource['part'], reason: string): void => {
    warnings.push(reason);
    unread.push(unreadResource(raw, part));
  };

  const bucketPolicies = new Map<string, Policy>();
  const brokenPolicies = new Set<string>();
  const closedBuckets = new Set<string>();
  for (const raw of policies) {
    const parsed = policyAssetSchema.safeParse(raw);
    if (parsed.success) {
      const { name, iamPolicy } = parsed.data;
      // Repetida entre páginas: sem saber qual vale, conta o que qualquer uma delas abre.
      const earlier = bucketPolicies.get(name)?.bindings ?? [];
      bucketPolicies.set(name, { ...iamPolicy, bindings: [...earlier, ...iamPolicy.bindings] });
    } else {
      brokenPolicies.add(assetName(raw));
      skip(raw, 'access-policy', `Política de bucket ignorada (${assetName(raw)}): formato inesperado.`);
    }
  }

  const instances: ComputeInstance[] = [];
  const firewallRules: FirewallRule[] = [];
  const buckets: StorageBucket[] = [];
  const databases: DatabaseInstance[] = [];
  const serviceAccountKeys: ServiceAccountKey[] = [];
  for (const raw of withoutRepeats(resources)) {
    try {
      const asset = resourceAssetSchema.parse(raw);
      if (asset.assetType === INSTANCE) instances.push(mapInstance(asset));
      else if (asset.assetType === FIREWALL) firewallRules.push(mapFirewall(asset));
      else if (asset.assetType === BUCKET) {
        const bucket = mapBucket(asset, bucketPolicies.get(asset.name));
        buckets.push(bucket);
        // Com a prevenção imposta, ninguém de fora entra, diga a política o que disser.
        if (bucket.publicAccessPrevention === 'enforced') closedBuckets.add(asset.name);
        else if (!bucketPolicies.has(asset.name) && !brokenPolicies.has(asset.name)) {
          skip(raw, 'access-policy', `Política de bucket ausente (${asset.name}): não dá para saber se ele é público.`);
        }
      }
      else if (asset.assetType === DATABASE) databases.push(...mapDatabase(asset, collectedAt));
      else if (asset.assetType === SERVICE_ACCOUNT_KEY) serviceAccountKeys.push(...mapServiceAccountKey(asset, collectedAt));
    } catch {
      skip(raw, 'resource', `Recurso ignorado (${assetName(raw)}): formato inesperado.`);
    }
  }

  if (resources.length === 0) {
    skip({}, 'resource', 'A lista de recursos veio vazia, sem nem o projeto: ela pode estar incompleta.');
  }

  const project = projectRef(projectId);
  const projectPolicy = policySchema.parse(rawPolicy);
  const identity: ProjectIdentity = { id: projectId, number: projectNumber(projectId, resources), parents: parentsOf(resources) };
  const grants = mapGrants(project, projectPolicy, identity);
  if (grants.length === 0) {
    warnings.push(
      `Política do projeto vazia (${project.id}): ninguém tem acesso dado direto nele. Os papéis podem vir da pasta ou da organização, que a varredura não lê.`,
    );
    unread.push({ id: project.id, name: project.name, kind: 'project', part: 'access-policy' });
  }
  const misplaced = projectPolicy.bindings.filter(
    ({ role, members }) =>
      isAgentRole(role) &&
      // Com poder conhecido, já vira achado.
      powerOf(role) === undefined &&
      members.some((member) => !member.startsWith('deleted:') && !isOwnAgent(member, identity)),
  );
  for (const role of new Set(misplaced.map((binding) => binding.role))) {
    warnings.push(`Papel não analisado (${role}): é feito só para contas internas do Google, e outra conta o tem. Confira quem é.`);
  }
  for (const role of new Set(projectPolicy.bindings.map((binding) => binding.role).filter(isNotAnalyzed))) {
    warnings.push(`Papel não analisado (${role}): confira no Google Cloud o que ele permite a quem o tem.`);
  }
  return {
    provider: 'gcp',
    scope: `projects/${projectId}`,
    collectedAt,
    grants,
    instances,
    firewallRules,
    buckets,
    databases,
    serviceAccountKeys,
    auditLogging: [mapAuditLogging(project, projectPolicy)],
    warnings,
    unread: unread.filter(({ id, part }) => part === 'resource' || !closedBuckets.has(id)),
  };
}

async function listAssets(
  client: GcpClient,
  projectId: string,
  contentType: 'RESOURCE' | 'IAM_POLICY',
  assetTypes: readonly string[],
  signal: AbortSignal | undefined,
): Promise<unknown[]> {
  const assets: unknown[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    // Sem isto, a coleta abandonada seguiria pedindo páginas ao lado da próxima.
    signal?.throwIfAborted();
    const query = new URLSearchParams({ contentType, pageSize: String(PAGE_SIZE) });
    for (const type of assetTypes) query.append('assetTypes', type);
    if (pageToken !== undefined) query.set('pageToken', pageToken);

    const result = assetPageSchema.parse(await client.get(`${ASSET_API}/projects/${projectId}/assets?${query}`, signal));
    assets.push(...result.assets);
    if (result.nextPageToken === undefined || result.nextPageToken === '') return assets;
    pageToken = result.nextPageToken;
  }
  throw new Error(`Projeto grande demais: mais de ${MAX_PAGES} páginas de recursos.`);
}

/** Contado duas vezes, o mesmo recurso tiraria pontos em dobro. Vale a última leitura. */
function withoutRepeats(resources: readonly unknown[]): unknown[] {
  const byName = new Map<unknown, unknown>();
  for (const raw of resources) byName.set(assetLabel.parse(raw).name || raw, raw);
  return [...byName.values()];
}

const assetOrigin = z.object({ ancestors: z.array(z.string()) });

/**
 * O número vem do próprio projeto na listagem ou, na falta dele, do primeiro ancestral dos recursos. Se as respostas
 * não concordam, é como não saber.
 */
function projectNumber(projectId: string, resources: readonly unknown[]): string | undefined {
  for (const raw of resources) {
    const asset = resourceAssetSchema.safeParse(raw);
    if (!asset.success || asset.data.assetType !== PROJECT) continue;
    const project = projectSchema.safeParse(asset.data.resource.data);
    if (project.success && project.data.projectId === projectId) return project.data.projectNumber;
  }
  const owners = new Set(
    resources.flatMap((raw) => {
      const origin = assetOrigin.safeParse(raw);
      return (origin.success && /^projects\/(\d+)$/.exec(origin.data.ancestors[0] ?? '')?.[1]) || [];
    }),
  );
  return owners.size === 1 ? [...owners][0] : undefined;
}

/** O projeto, as pastas e a organização. Indefinido quando a listagem não diz. */
function parentsOf(resources: readonly unknown[]): string[] | undefined {
  const parents = new Set(
    resources.flatMap((raw) => {
      const origin = assetOrigin.safeParse(raw);
      return origin.success ? origin.data.ancestors : [];
    }),
  );
  return parents.size === 0 ? undefined : [...parents];
}

const UNNAMED = 'sem nome';
/** O pouco que ainda dá para aproveitar de uma resposta fora do formato. */
const assetLabel = z.object({
  name: z.string().catch(''),
  assetType: z.string().catch(''),
}).catch({ name: '', assetType: '' });

function assetName(raw: unknown): string {
  return assetLabel.parse(raw).name || UNNAMED;
}

function unreadResource(raw: unknown, part: UnreadResource['part']): UnreadResource {
  const { name, assetType } = assetLabel.parse(raw);
  const kind = KIND.get(assetType);
  return { id: name, name: name.split('/').at(-1) || UNNAMED, part, ...(kind === undefined ? {} : { kind }) };
}
