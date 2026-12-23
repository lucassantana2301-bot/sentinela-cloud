import type {
  AccessGrant,
  AuditLoggingStatus,
  ComputeInstance,
  DatabaseInstance,
  FirewallAllow,
  FirewallRule,
  InstanceIdentity,
  IpVersion,
  PortRange,
  PublicInterface,
  ResourceKind,
  ResourceRef,
  ServiceAccountKey,
  StorageBucket,
} from '@sentinela/core';
import { isIpRange } from '@sentinela/core';
import type { ProjectIdentity } from './members.js';
import { isDefaultAccount, isPublic, memberType, reachOf } from './members.js';
import { createsMachines, isBroad, powerOf } from './roles.js';
import type { DatabaseData, FirewallData, InstanceData, Policy, ResourceAsset, TrafficData } from './schemas.js';
import { bucketSchema, databaseSchema, firewallSchema, instanceSchema, serviceAccountKeySchema } from './schemas.js';

/** O único escopo que não limita os papéis da conta. */
const FULL_SCOPE = 'https://www.googleapis.com/auth/cloud-platform';
/** Deixa criar máquina, e quem cria escolhe o escopo dela. */
const COMPUTE_SCOPE = 'https://www.googleapis.com/auth/compute';
const SERIAL_PORT_KEY = 'serial-port-enable';
/** Valores que o Compute Engine aceita como "ligado" nos metadados. */
const METADATA_TRUE = /^(?:true|yes|y|1)$/i;

const STOPPED = new Set(['STOPPING', 'STOPPED', 'TERMINATED', 'SUSPENDING', 'SUSPENDED']);

const DEFAULT_NETWORK = 'global/networks/default';
const ANYWHERE = '0.0.0.0/0';

const TLS_ONLY_MODES = new Set(['ENCRYPTED_ONLY', 'TRUSTED_CLIENT_CERTIFICATE_REQUIRED']);
/** Servidor fora da nuvem que o Cloud SQL só referencia para replicar: não há configuração do Google a verificar. */
const EXTERNAL_SERVER = 'ON_PREMISES_INSTANCE';
const REPLICA_TYPES = new Set(['READ_REPLICA_INSTANCE', 'READ_POOL_INSTANCE']);

const KEY_NAME = /\/serviceAccounts\/(([^/@]+)[^/]*)\/keys\/([^/]+)$/;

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

/** O mesmo papel pode vir em várias partes, cada uma com a sua condição. Condição não é lida, e o acesso conta uma vez. */
function membersByRole({ bindings }: Policy): [role: string, members: string[]][] {
  const byRole = new Map<string, Set<string>>();
  for (const { role, members } of bindings) byRole.set(role, new Set([...(byRole.get(role) ?? []), ...members]));
  return [...byRole].map(([role, members]) => [role, [...members]]);
}

export function mapGrants(resource: ResourceRef, policy: Policy, project: ProjectIdentity): AccessGrant[] {
  return membersByRole(policy).flatMap(([role, members]) => {
    const power = powerOf(role);
    return (
      members
        // Contas excluídas continuam na política por 30 dias, mas não dão acesso.
        .filter((member) => !member.startsWith('deleted:'))
        .map((member) => ({
          resource,
          role,
          member,
          memberType: memberType(member, role, project),
          broadRole: isBroad(power),
          ...(power === undefined ? {} : { power }),
          ...(createsMachines(role) ? { createsMachines: true } : {}),
          ...reachOf(member, project),
        }))
    );
  });
}

const DATA_ACCESS: ReadonlySet<string> = new Set(['DATA_READ', 'DATA_WRITE']);

export function mapAuditLogging(resource: ResourceRef, policy: Policy): AuditLoggingStatus {
  const enabled = new Set(
    policy.auditConfigs
      .filter((config) => config.service === 'allServices')
      .flatMap((config) => config.auditLogConfigs.map((log) => log.logType)),
  );
  // A isenção vale mesmo dada num serviço só: o que a pessoa faz nele não é registrado.
  const exempt = policy.auditConfigs
    .flatMap((config) => config.auditLogConfigs)
    .filter(({ logType }) => DATA_ACCESS.has(logType))
    .flatMap(({ exemptedMembers }) => exemptedMembers);
  return {
    resource,
    dataAccessLogged: [...DATA_ACCESS].every((type) => enabled.has(type)),
    ...(exempt.length === 0 ? {} : { exemptMembers: [...new Set(exempt)].sort() }),
  };
}

export function mapInstance(asset: ResourceAsset): ComputeInstance {
  const vm = instanceSchema.parse(asset.resource.data);
  const publicNics = vm.networkInterfaces.filter((nic) => nic.accessConfigs.length + nic.ipv6AccessConfigs.length > 0);
  const addresses = publicNics.flatMap((nic) => [
    ...nic.accessConfigs.map((config) => config.natIP),
    ...nic.ipv6AccessConfigs.map((config) => config.externalIpv6),
  ]);
  const nics = publicNics.length > 0 ? publicNics : vm.networkInterfaces;
  return {
    resource: assetRef(asset, 'instance', vm.name),
    hasPublicIp: publicNics.length > 0,
    publicIps: addresses.filter((ip): ip is string => ip !== undefined && ip !== ''),
    networks: [...new Set(nics.map((nic) => networkId(nic.network, asset)))],
    publicInterfaces: publicNics.map((nic) => mapPublicInterface(nic, asset)),
    ...(isStopped(vm) ? { stopped: true } : {}),
    tags: vm.tags?.items ?? [],
    identity: mapIdentity(vm),
    serialPortEnabled: isSerialPortEnabled(vm),
    secureBoot: vm.shieldedInstanceConfig?.enableSecureBoot ?? false,
  };
}

/** A versão vem do tipo de acesso, não do endereço: desligada, a máquina perde o IPv4 temporário. */
function mapPublicInterface(nic: InstanceData['networkInterfaces'][number], asset: ResourceAsset): PublicInterface {
  const versions: IpVersion[] = [
    ...(nic.accessConfigs.length > 0 ? (['ipv4'] as const) : []),
    ...(nic.ipv6AccessConfigs.length > 0 ? (['ipv6'] as const) : []),
  ];
  return { network: networkId(nic.network, asset), versions };
}

function isStopped({ status }: InstanceData): boolean {
  return status !== undefined && STOPPED.has(status);
}

/** Cada máquina tem no máximo uma conta de serviço. */
function mapIdentity({ serviceAccounts: [account] }: InstanceData): InstanceIdentity | undefined {
  if (account === undefined) return undefined;
  const fullScope = account.scopes.includes(FULL_SCOPE);
  return {
    email: account.email,
    isDefault: isDefaultAccount(account.email),
    fullScope,
    ...(!fullScope && account.scopes.includes(COMPUTE_SCOPE) ? { canCreateMachines: true } : {}),
  };
}

/**
 * `resourceStatus` traz o valor que vale de fato, já somado aos metadados do projeto. Sem ele, só se enxerga
 * o que está na própria máquina: a porta ligada para o projeto inteiro passaria despercebida.
 */
function isSerialPortEnabled({ metadata, resourceStatus }: InstanceData): boolean {
  const own = metadata?.items.find(({ key }) => key === SERIAL_PORT_KEY)?.value ?? '';
  return resourceStatus?.effectiveInstanceMetadata?.serialPortEnableMetadataValue ?? METADATA_TRUE.test(own);
}

/**
 * A API aceita a rede como URL completa ou parcial. Aqui vira sempre "projects/P/global/networks/N",
 * para a máquina e a regra poderem ser comparadas.
 */
function networkId(url: string | undefined, asset: ResourceAsset): string {
  const [, project, name] = /(?:projects\/([^/]+)\/)?global\/networks\/([^/]+)$/.exec(url ?? DEFAULT_NETWORK) ?? [];
  const owner = project ?? /\/projects\/([^/]+)\//.exec(asset.name)?.[1];
  if (name === undefined || owner === undefined) throw new Error(`rede inválida: ${url}`);
  return `projects/${owner}/global/networks/${name}`;
}

export function mapFirewall(asset: ResourceAsset): FirewallRule {
  const rule = firewallSchema.parse(asset.resource.data);
  return {
    resource: assetRef(asset, 'firewall', rule.name),
    direction: rule.direction === 'INGRESS' ? 'ingress' : 'egress',
    disabled: rule.disabled,
    sourceRanges: sourceRangesOf(rule),
    allows: rule.allowed.map(mapTraffic),
    denies: rule.denied.map(mapTraffic),
    priority: rule.priority,
    network: networkId(rule.network, asset),
    targetTags: rule.targetTags,
    targetServiceAccounts: rule.targetServiceAccounts,
    ...(hasLimitedDestination(rule) ? { limitedDestination: true } : {}),
    logged: rule.logConfig?.enable ?? false,
  };
}

function hasLimitedDestination({ destinationRanges }: FirewallData): boolean {
  return destinationRanges.length > 0 && !destinationRanges.some((range) => /\/0+$/.test(range.trim()));
}

/** Regra de entrada sem nenhuma origem vale para qualquer endereço. */
function sourceRangesOf({ direction, sourceRanges, sourceTags, sourceServiceAccounts }: FirewallData): string[] {
  const hasSource = sourceRanges.length + sourceTags.length + sourceServiceAccounts.length > 0;
  return direction === 'INGRESS' && !hasSource ? [ANYWHERE] : sourceRanges.map(readRange);
}

/** Faixa que não se entende não pode passar por restrita: o recurso vira "não lido". */
function readRange(value: string): string {
  if (!isIpRange(value)) throw new Error(`faixa de IP inválida: ${value}`);
  return value;
}

function mapTraffic({ IPProtocol, ipProtocol, ports }: TrafficData): FirewallAllow {
  return {
    protocol: normalizeProtocol(IPProtocol ?? ipProtocol ?? ''),
    ports: ports === undefined || ports.length === 0 ? 'all' : ports.map(parsePortRange),
  };
}

/** A API aceita o nome ou o número IANA do protocolo. */
const PROTOCOL_BY_NUMBER: ReadonlyMap<string, string> = new Map([['1', 'icmp'], ['6', 'tcp'], ['17', 'udp']]);

function normalizeProtocol(protocol: string): string {
  return PROTOCOL_BY_NUMBER.get(protocol) ?? protocol.toLowerCase();
}

export function parsePortRange(value: string): PortRange {
  const match = /^(\d+)(?:-(\d+))?$/.exec(value.trim());
  if (match?.[1] === undefined) throw new Error(`faixa de portas inválida: ${value}`);
  const from = Number(match[1]);
  return { from, to: match[2] === undefined ? from : Number(match[2]) };
}

export function mapBucket(asset: ResourceAsset, policy: Policy | undefined): StorageBucket {
  const { name, iamConfiguration } = bucketSchema.parse(asset.resource.data);
  const prevention = iamConfiguration?.publicAccessPrevention;
  const enforced = prevention === 'enforced';
  const publicGrants = (policy === undefined ? [] : membersByRole(policy)).flatMap(([role, members]) =>
    members.filter(isPublic).map((member) => ({ role, member })),
  );
  return {
    resource: assetRef(asset, 'bucket', name ?? asset.name.split('/').at(-1) ?? asset.name),
    // Com a prevenção imposta, o Google ignora concessões públicas que ainda existam.
    publicGrants: enforced ? [] : publicGrants,
    publicAccessPrevention: enforced ? 'enforced' : prevention === undefined ? 'unknown' : 'not-enforced',
    uniformAccess: iamConfiguration?.uniformBucketLevelAccess?.enabled ?? false,
  };
}

/** Vazio quando não há banco do Google por trás do recurso. */
export function mapDatabase(asset: ResourceAsset, collectedAt: string): DatabaseInstance[] {
  const { name, instanceType, settings, ipAddresses } = databaseSchema.parse(asset.resource.data);
  if (instanceType === EXTERNAL_SERVER) return [];
  const { ipv4Enabled = hasPublicAddress(ipAddresses), authorizedNetworks = [] } = settings.ipConfiguration;
  // Com o conector obrigatório, o Cloud SQL recusa conexão direta e ignora as redes autorizadas que restarem.
  const networks = authorizedNetworks.filter(({ expirationTime }) => !isExpired(expirationTime, collectedAt));
  const connectorOnly = settings.connectorEnforcement === 'REQUIRED';
  return [
    {
      resource: assetRef(asset, 'database', name),
      hasPublicIp: ipv4Enabled,
      authorizedRanges: connectorOnly ? [] : networks.map(({ value }) => readRange(value)),
      // O conector já criptografa tudo o que passa por ele.
      requiresTls: connectorOnly || rejectsPlainText(settings.ipConfiguration),
      // Réplica não faz backup próprio: os dados dela estão no backup do banco principal.
      automaticBackups: REPLICA_TYPES.has(instanceType ?? '') || (settings.backupConfiguration.enabled ?? false),
    },
  ];
}

/** A data zero é a de um campo que ninguém preencheu, não a de uma rede vencida em 1970. */
function isExpired(time: string | undefined, now: string): boolean {
  const at = time === undefined ? 0 : Date.parse(time);
  return at > 0 && at <= Date.parse(now);
}

/** Sem o campo que diz se há IP público, vale o endereço listado. Sem endereço nenhum, na dúvida, há. */
function hasPublicAddress(addresses: DatabaseData['ipAddresses']): boolean {
  return addresses.length === 0 || addresses.some(({ type }) => type === undefined || type === 'PRIMARY');
}

/** `sslMode` tem precedência; `requireSsl` é a forma antiga e pode vir sozinho. */
function rejectsPlainText({ sslMode, requireSsl = false }: DatabaseData['settings']['ipConfiguration']): boolean {
  const decidedByMode = sslMode !== undefined && sslMode !== 'SSL_MODE_UNSPECIFIED';
  return decidedByMode ? TLS_ONLY_MODES.has(sslMode) : requireSsl;
}

/** Vazio para chave que o Google gerencia e para a que já não autentica ninguém. */
export function mapServiceAccountKey(asset: ResourceAsset, collectedAt: string): ServiceAccountKey[] {
  const key = serviceAccountKeySchema.parse(asset.resource.data);
  const expired = key.validBeforeTime !== undefined && Date.parse(key.validBeforeTime) <= Date.parse(collectedAt);
  if (key.keyType !== 'USER_MANAGED' || key.disabled || expired) return [];
  const [, email, account, keyId] = KEY_NAME.exec(key.name) ?? [];
  if (email === undefined || account === undefined || keyId === undefined) {
    throw new Error(`nome de chave inválido: ${key.name}`);
  }
  return [
    {
      resource: assetRef(asset, 'service-account-key', `${account}/${keyId.slice(0, 8)}`),
      email,
      createdAt: key.validAfterTime,
    },
  ];
}
