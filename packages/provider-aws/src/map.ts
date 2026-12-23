import type {
  ComputeInstance,
  DatabaseInstance,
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
import type { Statement } from './policy.js';
import { isAnyone, matches } from './policy.js';
import type { DatabaseData, EventSelectors, GroupRuleData, InstanceData, PublicAccessBlock, RoleData, TrailData } from './schemas.js';
import type { accessKeySchema, bucketAclSchema } from './schemas.js';
import { shortName } from './principals.js';
import type { z } from 'zod';

export function accountRef(accountId: string): ResourceRef {
  return { provider: 'aws', kind: 'project', id: `arn:aws:iam::${accountId}:root`, name: accountId };
}

export interface Place {
  readonly region: string;
  readonly accountId: string;
}

function regionalRef({ region, accountId }: Place, service: string, kind: ResourceKind, path: string, name: string): ResourceRef {
  return { provider: 'aws', kind, id: `arn:aws:${service}:${region}:${accountId}:${path}`, name, location: region };
}

export function instanceId(place: Place, id: string): string {
  return regionalRef(place, 'ec2', 'instance', `instance/${id}`, id).id;
}

/** Desligando para sempre, ou já apagada: ainda aparece por cerca de uma hora. */
const GONE = new Set(['shutting-down', 'terminated']);
const STOPPED = new Set(['stopping', 'stopped']);

export function isGone({ State }: InstanceData): boolean {
  return GONE.has(State.Name);
}

/** O IP sorteado some com a máquina desligada, e a resposta não diz se ela ganha outro ao ligar. */
export function mayGetPublicIp(vm: InstanceData): boolean {
  return STOPPED.has(vm.State.Name) && vm.NetworkInterfaces.every((nic) => versionsOf(nic).length === 0);
}

/** Papel que a máquina usa. `unknown`: ela tem um perfil, mas o papel dele não apareceu na conta. */
export function roleOf({ IamInstanceProfile }: InstanceData, roles: readonly RoleData[]): RoleData | 'none' | 'unknown' {
  if (IamInstanceProfile === undefined) return 'none';
  return roles.find(({ InstanceProfileList }) => InstanceProfileList.some(({ Arn }) => Arn === IamInstanceProfile.Arn)) ?? 'unknown';
}

export function mapInstance(vm: InstanceData, place: Place, role: RoleData | undefined): ComputeInstance {
  const { InstanceId, Tags, State, NetworkInterfaces, MetadataOptions } = vm;
  const publicNics = NetworkInterfaces.filter((nic) => versionsOf(nic).length > 0);
  const nics = publicNics.length > 0 ? publicNics : NetworkInterfaces;
  const groups = [...new Set(nics.flatMap(({ Groups }) => Groups.map(({ GroupId }) => GroupId)))];
  const hasMetadata = MetadataOptions?.HttpEndpoint !== 'disabled';
  return {
    resource: regionalRef(place, 'ec2', 'instance', `instance/${InstanceId}`, Tags.find(({ Key }) => Key === 'Name')?.Value?.trim() || InstanceId),
    hasPublicIp: publicNics.length > 0,
    publicIps: [...new Set(publicNics.flatMap(addressesOf))],
    // Quem decide o que entra em cada placa são os grupos de segurança dela: aqui, o grupo faz o papel da rede.
    networks: groups,
    publicInterfaces: publicNics.flatMap((nic) =>
      nic.Groups.map(({ GroupId }): PublicInterface => ({ network: GroupId, versions: versionsOf(nic) })),
    ),
    ...(STOPPED.has(State.Name) ? { stopped: true } : {}),
    tags: groups,
    identity: role === undefined ? undefined : mapIdentity(role, hasMetadata),
    // As regras que usam os dois não valem na AWS.
    serialPortEnabled: false,
    secureBoot: false,
    acceptsImdsV1: hasMetadata && MetadataOptions?.HttpTokens !== 'required',
  };
}

/** Sem o serviço de metadados, os programas da máquina não têm onde pegar a credencial do papel. */
function mapIdentity({ Arn }: RoleData, hasMetadata: boolean): InstanceIdentity {
  return { email: shortName(Arn), isDefault: false, fullScope: hasMetadata };
}

type Nic = InstanceData['NetworkInterfaces'][number];

function publicIpv4Of({ Association, PrivateIpAddresses }: Nic): string[] {
  return [Association, ...PrivateIpAddresses.map((address) => address.Association)].flatMap((found) => found?.PublicIp ?? []);
}

function ipv6Of({ Ipv6Addresses }: Nic): string[] {
  return Ipv6Addresses.flatMap(({ Ipv6Address }) => Ipv6Address ?? []);
}

function addressesOf(nic: Nic): string[] {
  return [...publicIpv4Of(nic), ...ipv6Of(nic)];
}

/** Todo endereço IPv6 da AWS é público. Se a rota deixa a internet chegar, a varredura não lê. */
function versionsOf(nic: Nic): IpVersion[] {
  return [...(publicIpv4Of(nic).length > 0 ? (['ipv4'] as const) : []), ...(ipv6Of(nic).length > 0 ? (['ipv6'] as const) : [])];
}

const PROTOCOL_BY_NUMBER: ReadonlyMap<string, string> = new Map([['-1', 'all'], ['1', 'icmp'], ['6', 'tcp'], ['17', 'udp'], ['58', 'icmpv6']]);

/** ARN do grupo seguida da regra: o conserto precisa dos dois. */
export function groupRuleRef(place: Place, groupId: string, ruleId: string, name: string): ResourceRef {
  return regionalRef(place, 'ec2', 'firewall', `security-group/${groupId}/security-group-rule/${ruleId}`, name);
}

export function groupRef(place: Place, groupId: string): ResourceRef {
  return regionalRef(place, 'ec2', 'firewall', `security-group/${groupId}`, groupId);
}

/** Cada regra do grupo tem uma origem e uma faixa de portas só. `ranges` são os endereços dela, já com a lista de prefixos aberta. */
export function mapGroupRule(rule: GroupRuleData, place: Place, groupName: string, ranges: readonly string[]): FirewallRule {
  const { SecurityGroupRuleId, GroupId, IpProtocol, CidrIpv6 } = rule;
  const protocol = PROTOCOL_BY_NUMBER.get(IpProtocol) ?? IpProtocol.toLowerCase();
  const ports = portsOf(rule, protocol);
  const label = `${groupName}: ${describeTraffic(protocol, ports)}${CidrIpv6 === undefined ? '' : ' (IPv6)'}`;
  return {
    resource: groupRuleRef(place, GroupId, SecurityGroupRuleId, label),
    direction: 'ingress',
    disabled: false,
    sourceRanges: ranges.map(readRange),
    allows: [{ protocol, ports }],
    // Grupo de segurança só libera. O que bloqueia, na AWS, é a ACL da rede, que a varredura não lê.
    denies: [],
    priority: 0,
    network: GroupId,
    targetTags: [GroupId],
    targetServiceAccounts: [],
    logged: false,
  };
}

function portsOf({ FromPort, ToPort }: GroupRuleData, protocol: string): 'all' | PortRange[] {
  if (protocol !== 'tcp' && protocol !== 'udp') return 'all';
  if (FromPort === undefined || ToPort === undefined || FromPort < 0 || ToPort < FromPort) throw new Error('faixa de portas inválida');
  return [{ from: FromPort, to: ToPort }];
}

function describeTraffic(protocol: string, ports: 'all' | readonly PortRange[]): string {
  if (protocol === 'all') return 'todo o tráfego';
  if (ports === 'all') return protocol;
  return ports.map(({ from, to }) => (from === to ? `${protocol} ${from}` : `${protocol} ${from} a ${to}`)).join(', ');
}

/** Faixa que não se entende não pode passar por restrita: a regra vira "não lida". */
function readRange(value: string): string {
  if (!isIpRange(value)) throw new Error(`faixa de IP inválida: ${value}`);
  return value;
}

export function mapDatabase(db: DatabaseData, place: Place, rules: readonly FirewallRule[]): DatabaseInstance {
  const groups = groupsOf(db);
  const port = db.Endpoint?.Port;
  const isOnPort = ({ allows }: FirewallRule): boolean =>
    allows.some(({ protocol, ports }) => {
      if (protocol !== 'tcp') return protocol === 'all';
      // Banco sendo criado ainda não tem porta: na dúvida, qualquer uma pode ser a dele.
      return ports === 'all' || port === undefined || ports.some(({ from, to }) => port >= from && port <= to);
    });
  const isReplica = db.ReadReplicaSourceDBInstanceIdentifier !== undefined || db.ReadReplicaSourceDBClusterIdentifier !== undefined;
  return {
    resource: { provider: 'aws', kind: 'database', id: db.DBInstanceArn, name: db.DBInstanceIdentifier, location: place.region },
    hasPublicIp: db.PubliclyAccessible,
    authorizedRanges: rules.filter((rule) => groups.includes(rule.network) && isOnPort(rule)).flatMap(({ sourceRanges }) => sourceRanges),
    // Não lido: exigir criptografia fica no grupo de parâmetros. A regra que usa isto não vale na AWS.
    requiresTls: true,
    // Réplica não precisa de backup próprio: os dados dela estão no do banco principal.
    automaticBackups: isReplica || db.BackupRetentionPeriod > 0,
  };
}

export function groupsOf({ VpcSecurityGroups }: DatabaseData): string[] {
  return VpcSecurityGroups.map(({ VpcSecurityGroupId }) => VpcSecurityGroupId);
}

export const NO_BLOCK: PublicAccessBlock = {
  BlockPublicAcls: false,
  IgnorePublicAcls: false,
  BlockPublicPolicy: false,
  RestrictPublicBuckets: false,
};

/** Cada opção vale se estiver ligada na conta ou no bucket. */
export function mergeBlocks(account: PublicAccessBlock, bucket: PublicAccessBlock): PublicAccessBlock {
  return {
    BlockPublicAcls: account.BlockPublicAcls || bucket.BlockPublicAcls,
    IgnorePublicAcls: account.IgnorePublicAcls || bucket.IgnorePublicAcls,
    BlockPublicPolicy: account.BlockPublicPolicy || bucket.BlockPublicPolicy,
    RestrictPublicBuckets: account.RestrictPublicBuckets || bucket.RestrictPublicBuckets,
  };
}

/** Os dois que fecham o que já está aberto. Os outros dois só impedem abrir de novo. */
export function closesPublicAccess({ IgnorePublicAcls, RestrictPublicBuckets }: PublicAccessBlock): boolean {
  return IgnorePublicAcls && RestrictPublicBuckets;
}

type PublicGrants = StorageBucket['publicGrants'];

export interface BucketAccess {
  readonly block: PublicAccessBlock;
  readonly hasAcls: boolean;
  /** O que a política abre. A AWS diz se ela é pública; aqui só se lê o que ela deixa fazer. */
  readonly byPolicy: PublicGrants;
  readonly byAcl: PublicGrants;
}

export function mapBucket(name: string, region: string | undefined, { block, hasAcls, byPolicy, byAcl }: BucketAccess): StorageBucket {
  return {
    resource: { provider: 'aws', kind: 'bucket', id: `arn:aws:s3:::${name}`, name, ...(region === undefined ? {} : { location: region }) },
    publicGrants: [...(block.RestrictPublicBuckets ? [] : byPolicy), ...(block.IgnorePublicAcls || !hasAcls ? [] : byAcl)],
    publicAccessPrevention: Object.values(block).every(Boolean) ? 'enforced' : 'not-enforced',
    uniformAccess: !hasAcls,
  };
}

/** O que cada ação deixa fazer, em palavras. O núcleo soma os itens para saber se piorou. */
const S3_ABILITIES = [
  { role: 'ler', actions: ['s3:GetObject', 's3:GetObjectVersion', 's3:ListBucket'] },
  { role: 'gravar', actions: ['s3:PutObject', 's3:DeleteObject', 's3:DeleteObjectVersion'] },
  { role: 'administrar', actions: ['s3:PutBucketPolicy', 's3:PutBucketAcl', 's3:PutObjectAcl', 's3:DeleteBucket', 's3:PutBucketPublicAccessBlock'] },
] as const;

/**
 * O que uma política pública deixa qualquer pessoa fazer. Só chamada quando a AWS diz que a política é pública. Se
 * nenhuma permissão explica por quê, o bucket conta como legível: a AWS viu algo que esta leitura não viu.
 */
export function publicPolicyGrants(statements: readonly Statement[]): PublicGrants {
  const open = statements.filter(({ Effect, Principal, NotPrincipal }) => Effect === 'Allow' && (isAnyone(Principal) || NotPrincipal !== undefined));
  const can = (action: string): boolean =>
    open.some(({ Action, NotAction = [] }) => {
      const isListed = (pattern: string): boolean => matches(pattern.toLowerCase(), action.toLowerCase());
      return Action === undefined ? !NotAction.some(isListed) : Action.some(isListed);
    });
  const roles: string[] = S3_ABILITIES.filter(({ actions }) => actions.some(can)).map(({ role }) => role);
  return (roles.length === 0 ? ['ler'] : roles).map((role) => ({ role, member: 'allUsers' }));
}

const ACL_AUDIENCE: ReadonlyMap<string, string> = new Map([
  ['http://acs.amazonaws.com/groups/global/AllUsers', 'allUsers'],
  ['http://acs.amazonaws.com/groups/global/AuthenticatedUsers', 'allAuthenticatedUsers'],
]);
const ACL_ROLES: ReadonlyMap<string, readonly string[]> = new Map([
  ['READ', ['ler']],
  ['READ_ACP', ['ler']],
  ['WRITE', ['gravar']],
  ['WRITE_ACP', ['administrar']],
  ['FULL_CONTROL', ['ler', 'gravar', 'administrar']],
]);

export function publicAclGrants({ Grants }: z.infer<typeof bucketAclSchema>): PublicGrants {
  return Grants.flatMap(({ Grantee, Permission }) => {
    const member = ACL_AUDIENCE.get(Grantee?.URI ?? '');
    return member === undefined ? [] : (ACL_ROLES.get(Permission) ?? ['administrar']).map((role) => ({ role, member }));
  });
}

/** Vazio para a chave desativada, que já não entra. */
export function mapAccessKey(key: z.infer<typeof accessKeySchema>, userArn: string): ServiceAccountKey[] {
  if (key.Status !== 'Active') return [];
  const user = shortName(userArn);
  return [
    {
      resource: {
        provider: 'aws',
        kind: 'service-account-key',
        id: `${userArn}/access-key/${key.AccessKeyId}`,
        name: `${user.slice(user.lastIndexOf('/') + 1)} (final ${key.AccessKeyId.slice(-4)})`,
      },
      email: user,
      createdAt: key.CreateDate,
    },
  ];
}

/** Grava leituras e mudanças de configuração, sem deixar serviço de fora. */
export function recordsEverything({ EventSelectors, AdvancedEventSelectors }: EventSelectors): boolean {
  return (
    EventSelectors.some(({ ReadWriteType, IncludeManagementEvents }) => IncludeManagementEvents === true && ReadWriteType === 'All') ||
    AdvancedEventSelectors.some(({ FieldSelectors }) => {
      const isManagement = FieldSelectors.some(({ Field, Equals }) => Field === 'eventCategory' && Equals.includes('Management'));
      const isLimited = FieldSelectors.some(
        // Deixar de fora só a criptografia (KMS), que gera muito volume, é o que a própria AWS sugere.
        ({ Field, NotEquals }) => Field !== 'eventCategory' && !(Field === 'eventSource' && NotEquals.length > 0),
      );
      return isManagement && !isLimited;
    })
  );
}

export function accountOfArn(arn: string): string {
  return arn.split(':')[4] ?? '';
}

export type { TrailData };
