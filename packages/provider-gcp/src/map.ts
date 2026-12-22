import type {
  AccessGrant,
  AuditLoggingStatus,
  ComputeInstance,
  FirewallAllow,
  FirewallRule,
  MemberType,
  PortRange,
  ResourceKind,
  ResourceRef,
  StorageBucket,
} from '@sentinela/core';
import type { Policy, ResourceAsset } from './schemas.js';
import { bucketSchema, firewallSchema, instanceSchema } from './schemas.js';

const BROAD_ROLES = new Set(['roles/owner', 'roles/editor']);
const PUBLIC_MEMBERS = new Set(['allUsers', 'allAuthenticatedUsers']);
const DEFAULT_SERVICE_ACCOUNT = /^\d+-compute@developer\.gserviceaccount\.com$|@appspot\.gserviceaccount\.com$/;
/** Agente de serviço das APIs do Google: nasce com Editor, e o Google orienta a não remover. */
const GOOGLE_APIS_SERVICE_AGENT = /^\d+@cloudservices\.gserviceaccount\.com$/;

export function projectRef(projectId: string): ResourceRef {
  return {
    provider: 'gcp',
    kind: 'project',
    id: `//cloudresourcemanager.googleapis.com/projects/${projectId}`,
    name: projectId,
  };
}

function assetRef(asset: ResourceAsset, kind: ResourceKind, name: string): ResourceRef {
  const location = asset.resource.location;
  return { provider: 'gcp', kind, id: asset.name, name, ...(location === undefined ? {} : { location }) };
}

export function memberType(member: string): MemberType {
  if (PUBLIC_MEMBERS.has(member)) return 'public';
  const separator = member.indexOf(':');
  const prefix = member.slice(0, separator);
  const value = member.slice(separator + 1);
  switch (prefix) {
    case 'user':
    case 'group':
    case 'domain':
      return prefix;
    case 'serviceAccount':
      if (GOOGLE_APIS_SERVICE_AGENT.test(value)) return 'provider-managed';
      return DEFAULT_SERVICE_ACCOUNT.test(value) ? 'default-service-account' : 'service-account';
    default:
      return 'other';
  }
}

export function mapGrants(resource: ResourceRef, policy: Policy): AccessGrant[] {
  return policy.bindings.flatMap(({ role, members }) =>
    members
      // Contas excluídas continuam na política por 30 dias, mas não dão acesso.
      .filter((member) => !member.startsWith('deleted:'))
      .map((member) => ({
        resource,
        role,
        member,
        memberType: memberType(member),
        broadRole: BROAD_ROLES.has(role),
      })),
  );
}

export function mapAuditLogging(resource: ResourceRef, policy: Policy): AuditLoggingStatus {
  const enabled = new Set(
    policy.auditConfigs
      .filter((config) => config.service === 'allServices')
      .flatMap((config) => config.auditLogConfigs.map((log) => log.logType)),
  );
  return { resource, dataAccessLogged: enabled.has('DATA_READ') && enabled.has('DATA_WRITE') };
}

export function mapInstance(asset: ResourceAsset): ComputeInstance {
  const vm = instanceSchema.parse(asset.resource.data);
  const ipv4 = vm.networkInterfaces.flatMap((nic) => nic.accessConfigs.map((c) => c.natIP));
  const ipv6 = vm.networkInterfaces.flatMap((nic) => nic.ipv6AccessConfigs.map((c) => c.externalIpv6));
  const configured = [...ipv4, ...ipv6];
  return {
    resource: assetRef(asset, 'instance', vm.name),
    hasPublicIp: configured.length > 0,
    publicIps: configured.filter((ip): ip is string => ip !== undefined && ip !== ''),
  };
}

export function mapFirewall(asset: ResourceAsset): FirewallRule {
  const rule = firewallSchema.parse(asset.resource.data);
  return {
    resource: assetRef(asset, 'firewall', rule.name),
    direction: rule.direction === 'INGRESS' ? 'ingress' : 'egress',
    disabled: rule.disabled,
    sourceRanges: rule.sourceRanges,
    allows: rule.allowed.map((allow): FirewallAllow => ({
      protocol: normalizeProtocol(allow.IPProtocol ?? allow.ipProtocol ?? ''),
      ports: allow.ports === undefined || allow.ports.length === 0 ? 'all' : allow.ports.map(parsePortRange),
    })),
  };
}

/** A API aceita o nome ou o número IANA do protocolo; 6 é TCP. */
function normalizeProtocol(protocol: string): string {
  return protocol === '6' ? 'tcp' : protocol.toLowerCase();
}

export function parsePortRange(value: string): PortRange {
  const match = /^(\d+)(?:-(\d+))?$/.exec(value.trim());
  if (match?.[1] === undefined) throw new Error(`faixa de portas inválida: ${value}`);
  const from = Number(match[1]);
  return { from, to: match[2] === undefined ? from : Number(match[2]) };
}

export function mapBucket(asset: ResourceAsset, policy: Policy | undefined): StorageBucket {
  const bucket = bucketSchema.parse(asset.resource.data);
  const prevention = bucket.iamConfiguration?.publicAccessPrevention;
  const enforced = prevention === 'enforced';
  const publicGrants = (policy?.bindings ?? []).flatMap(({ role, members }) =>
    members.filter((member) => PUBLIC_MEMBERS.has(member)).map((member) => ({ role, member })),
  );
  return {
    resource: assetRef(asset, 'bucket', bucket.name ?? asset.name.split('/').at(-1) ?? asset.name),
    // Com a prevenção imposta, o Google ignora concessões públicas que ainda existam.
    publicGrants: enforced ? [] : publicGrants,
    publicAccessPrevention: enforced ? 'enforced' : prevention === undefined ? 'unknown' : 'not-enforced',
  };
}
