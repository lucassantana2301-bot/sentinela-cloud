import type {
  AccountStatus,
  ComputeInstance,
  DatabaseInstance,
  FirewallRule,
  Inventory,
  ResourceKind,
  ResourceRef,
  ServiceAccountKey,
  StorageBucket,
  TrailGap,
  UnreadResource,
} from '@sentinela/core';
import { awsRegionId, awsTrailId } from '@sentinela/core';
import { z } from 'zod';
import type { AwsClient } from './client.js';
import { AwsAccessError } from './client.js';
import type { Place } from './map.js';
import {
  accountOfArn,
  accountRef,
  closesPublicAccess,
  groupRef,
  groupRuleRef,
  groupsOf,
  instanceId,
  isGone,
  mapAccessKey,
  mapBucket,
  mapDatabase,
  mapGroupRule,
  mapInstance,
  mayGetPublicIp,
  mergeBlocks,
  NO_BLOCK,
  publicAclGrants,
  publicPolicyGrants,
  recordsEverything,
  roleOf,
} from './map.js';
import { mapLimit } from './map-limit.js';
import type { AwsOperation } from './operations.js';
import { parsePolicy } from './policy.js';
import type { Principals } from './principals.js';
import { mapGrants, shortName } from './principals.js';
import type { GroupRuleData, PublicAccessBlock, RoleData, UserData } from './schemas.js';
import {
  accessKeySchema,
  accountSummarySchema,
  bucketAclSchema,
  bucketPolicySchema,
  bucketSchema,
  callerSchema,
  databaseSchema,
  eventSelectorsSchema,
  groupRuleSchema,
  groupSchema,
  instanceSchema,
  managedPolicySchema,
  ownershipSchema,
  policyStatusSchema,
  prefixEntrySchema,
  publicAccessSchema,
  regionsSchema,
  roleSchema,
  securityGroupSchema,
  trailSchema,
  trailStatusSchema,
  userSchema,
} from './schemas.js';

/** Onde ficam o IAM e as respostas que valem para a conta inteira. */
const HOME_REGION = 'us-east-1';
/** A AWS tem menos do que isto. Acima, a resposta não faz sentido. */
const MAX_REGIONS = 60;
/** Trava contra paginação sem fim. */
const MAX_PAGES = 500;
const REGIONS_AT_ONCE = 4;
const ITEMS_AT_ONCE = 8;

const REGION = /^[a-z]{2}(?:-[a-z]+)+-\d{1,2}$/;

export function isValidRegion(value: string): boolean {
  return value.length <= 32 && REGION.test(value);
}

export interface CollectOptions {
  /** Vazio lê todas as regiões ligadas na conta. */
  readonly regions?: readonly string[];
  readonly now?: () => Date;
  readonly signal?: AbortSignal;
}

/**
 * Coleta o inventário de uma conta. Falha de acesso interrompe tudo: um relatório parcial pareceria "limpo". Só recurso
 * isolado fora do formato vira aviso, e região que ficou de fora aparece como não verificada.
 */
export async function collectAwsInventory(client: AwsClient, { regions = [], now = () => new Date(), signal }: CollectOptions = {}): Promise<Inventory> {
  const invalid = regions.find((region) => !isValidRegion(region));
  if (invalid !== undefined) throw new Error('Região inválida. Use o código dela, como sa-east-1.');
  // Quando uma consulta falha, as outras param também: sem isto, seguiriam pedindo ao lado do erro.
  const failed = new AbortController();
  const scan = new Scan(client, regions[0] ?? HOME_REGION, signal === undefined ? failed.signal : AbortSignal.any([signal, failed.signal]));
  try {
    return await scan.run(regions, now);
  } finally {
    failed.abort();
  }
}

/** O que uma região tem. */
interface RegionReading {
  readonly instances: readonly ComputeInstance[];
  readonly firewallRules: readonly FirewallRule[];
  readonly databases: readonly DatabaseInstance[];
}

/** Como cada serviço pagina: o campo com os itens, o da próxima página e como pedi-la. */
interface Listing {
  readonly items: string;
  readonly next: string;
  readonly ask: string;
}

const EC2_PAGE = { next: 'NextToken', ask: 'NextToken' } as const;
const MARKER_PAGE = { next: 'Marker', ask: 'Marker' } as const;

class Scan {
  readonly #client: AwsClient;
  readonly #home: string;
  readonly #signal: AbortSignal;
  readonly #warnings: string[] = [];
  readonly #unread: UnreadResource[] = [];

  constructor(client: AwsClient, home: string, signal: AbortSignal) {
    this.#client = client;
    this.#home = home;
    this.#signal = signal;
  }

  async run(wanted: readonly string[], now: () => Date): Promise<Inventory> {
    const caller = callerSchema.parse(await this.#read('GetCallerIdentity'));
    if (!caller.Arn.startsWith('arn:aws:')) throw new Error('Esta conta é da AWS na China ou do governo dos Estados Unidos, que o Sentinela ainda não verifica.');
    const accountId = caller.Account;
    const account = accountRef(accountId);
    const regions = await this.#regions(accountId, wanted);

    const [principals, summary, buckets, trail] = await Promise.all([
      this.#principals(account.id),
      this.#read('GetAccountSummary').then((raw) => accountSummarySchema.parse(raw).SummaryMap),
      this.#buckets(accountId),
      this.#trail(accountId),
    ]);
    const [readings, keys] = await Promise.all([
      mapLimit(regions, REGIONS_AT_ONCE, (region) => this.#region({ region, accountId }, principals.roles)),
      mapLimit(principals.users, ITEMS_AT_ONCE, (user) => this.#accessKeys(user)),
    ]);

    const { grants, warnings, unread } = mapGrants(account, principals);
    this.#warnings.push(...warnings);
    this.#unread.push(...unread);
    if (trail.trail === 'unknown') {
      this.#skip(
        { id: awsTrailId(account.id), name: 'CloudTrail', part: 'access-policy' },
        'Trilha do CloudTrail não avaliada: ela é da organização, e esta conta não consegue ver se está ligada.',
      );
    }

    return {
      provider: 'aws',
      scope: `accounts/${accountId}`,
      collectedAt: now().toISOString(),
      grants,
      instances: withUniqueNames(readings.flatMap(({ instances }) => instances)),
      firewallRules: withUniqueNames(readings.flatMap(({ firewallRules }) => firewallRules)),
      buckets,
      databases: withUniqueNames(readings.flatMap(({ databases }) => databases)),
      serviceAccountKeys: keys.flat(),
      auditLogging: [],
      account: {
        resource: account,
        // Conta-membro de uma organização pode não ter senha de raiz: não há login a proteger.
        rootMfa: summary.AccountMFAEnabled > 0 || summary.AccountPasswordPresent === 0,
        rootAccessKey: summary.AccountAccessKeysPresent > 0,
        ...trail,
      },
      // As leituras em paralelo terminam em qualquer ordem; o relatório, não.
      warnings: [...this.#warnings].sort((a, b) => a.localeCompare(b)),
      unread: [...this.#unread].sort((a, b) => a.id.localeCompare(b.id)),
    };
  }

  #read(operation: AwsOperation, input: Readonly<Record<string, unknown>> = {}, region: string = this.#home): Promise<unknown> {
    this.#signal.throwIfAborted();
    return this.#client.read(operation, input, { region, signal: this.#signal });
  }

  async #list(operation: AwsOperation, { items, next, ask }: Listing, input: Readonly<Record<string, unknown>>, region?: string): Promise<unknown[]> {
    const pageSchema = z.object({
      [items]: z.array(z.unknown()).nullish(),
      [next]: z.string().nullish(),
    });
    const all: unknown[] = [];
    let token: string | undefined;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const result = pageSchema.parse(await this.#read(operation, token === undefined ? input : { ...input, [ask]: token }, region));
      all.push(...((result[items] as unknown[] | null | undefined) ?? []));
      const following = result[next] as string | null | undefined;
      if (following === undefined || following === null || following === '') return all;
      token = following;
    }
    throw new Error(`Conta grande demais: mais de ${MAX_PAGES} páginas em ${operation}.`);
  }

  /** Lê item por item: o que não tem o formato esperado vira aviso, com o que der para aproveitar do nome. */
  #parse<T>(raws: readonly unknown[], schema: z.ZodType<T>, kind: ResourceKind, label: (raw: unknown) => { id: string; name: string }): T[] {
    return raws.flatMap((raw) => {
      const parsed = schema.safeParse(raw);
      if (parsed.success) return [parsed.data];
      const { id, name } = label(raw);
      this.#skip({ id, name: name || UNNAMED, kind, part: 'resource' }, `Recurso ignorado (${id || UNNAMED}): formato inesperado.`);
      return [];
    });
  }

  #skip(resource: UnreadResource, reason: string): void {
    this.#warnings.push(reason);
    this.#unread.push(resource);
  }

  async #regions(accountId: string, wanted: readonly string[]): Promise<string[]> {
    const { Regions } = regionsSchema.parse(await this.#read('DescribeRegions'));
    const enabled = [...new Set(Regions.map(({ RegionName }) => RegionName))].sort();
    if (enabled.length > MAX_REGIONS || !enabled.every(isValidRegion)) throw new Error('A lista de regiões veio num formato inesperado.');
    const missing = wanted.find((region) => !enabled.includes(region));
    if (missing !== undefined) throw new Error(`A região ${missing} não existe ou não está ligada nesta conta. Ligadas: ${enabled.join(', ')}.`);
    if (wanted.length === 0) return enabled;
    for (const region of enabled.filter((name) => !wanted.includes(name))) {
      this.#skip(
        { id: awsRegionId(region, accountId), name: region, part: 'resource' },
        `Região não verificada (${region}): ficou fora de --regiao. Máquinas, grupos de segurança e bancos dela não aparecem.`,
      );
    }
    return enabled.filter((region) => wanted.includes(region));
  }

  async #principals(accountArn: string): Promise<Principals> {
    const lists = { UserDetailList: [], GroupDetailList: [], RoleDetailList: [], Policies: [] } as Record<string, unknown[]>;
    const schema = z.object({
      UserDetailList: z.array(z.unknown()).nullish(),
      GroupDetailList: z.array(z.unknown()).nullish(),
      RoleDetailList: z.array(z.unknown()).nullish(),
      Policies: z.array(z.unknown()).nullish(),
      IsTruncated: z.boolean().default(false),
      Marker: z.string().nullish(),
    });
    let marker: string | undefined;
    for (let page = 0; ; page += 1) {
      if (page === MAX_PAGES) throw new Error(`Conta grande demais: mais de ${MAX_PAGES} páginas de identidades.`);
      const result = schema.parse(await this.#read('GetAccountAuthorizationDetails', marker === undefined ? {} : { Marker: marker }));
      for (const [name, items] of Object.entries(lists)) items.push(...((result[name as 'Policies'] as unknown[] | null | undefined) ?? []));
      if (!result.IsTruncated) break;
      if (result.Marker === undefined || result.Marker === null) throw new Error('A lista de identidades veio pela metade.');
      marker = result.Marker;
    }
    // Sem saber o que uma identidade pode, fica em aberto quem controla a conta: o que falta é da conta inteira.
    const parse = <T>(raws: readonly unknown[] = [], itemSchema: z.ZodType<T>): T[] =>
      this.#parse(raws, itemSchema, 'project', (raw) => {
        // O que é só dela, como as chaves de um usuário, também ficou sem leitura.
        const id = labelOf(raw, 'Arn');
        if (id !== '') this.#unread.push({ id, name: shortName(id), part: 'access-policy' });
        return { id: accountArn, name: id };
      });
    const policies = parse(lists['Policies'], managedPolicySchema);
    return {
      users: parse(lists['UserDetailList'], userSchema),
      groups: parse(lists['GroupDetailList'], groupSchema),
      roles: parse(lists['RoleDetailList'], roleSchema),
      managed: new Map(
        policies.flatMap(({ Arn, PolicyVersionList }): [string, string][] => {
          const document = PolicyVersionList.find(({ IsDefaultVersion }) => IsDefaultVersion)?.Document;
          return document === undefined ? [] : [[Arn, document]];
        }),
      ),
    };
  }

  async #accessKeys({ UserName, Arn }: UserData): Promise<ServiceAccountKey[]> {
    const raws = await orNothing(this.#list('ListAccessKeys', { items: 'AccessKeyMetadata', ...MARKER_PAGE }, { UserName }), ['NoSuchEntity', 'NoSuchEntityException']);
    // Usuário apagado no meio da varredura: a chave foi junto.
    if (raws === undefined) return [];
    return this.#parse(raws, accessKeySchema, 'service-account-key', (raw) => {
      const key = labelOf(raw, 'AccessKeyId');
      return { id: key === '' ? '' : `${Arn}/access-key/${key}`, name: UserName };
    }).flatMap((key) => mapAccessKey(key, Arn));
  }

  async #region(place: Place, roles: readonly RoleData[]): Promise<RegionReading> {
    const { region, accountId } = place;
    const arn = (path: string, name: string): string => (name === '' ? '' : `arn:aws:ec2:${region}:${accountId}:${path}/${name}`);
    const [reservations, groups, rawRules, rawDatabases] = await Promise.all([
      this.#list('DescribeInstances', { items: 'Reservations', ...EC2_PAGE }, {}, region),
      this.#list('DescribeSecurityGroups', { items: 'SecurityGroups', ...EC2_PAGE }, {}, region),
      this.#list('DescribeSecurityGroupRules', { items: 'SecurityGroupRules', ...EC2_PAGE }, {}, region),
      this.#list('DescribeDBInstances', { items: 'DBInstances', ...MARKER_PAGE }, {}, region),
    ]);

    const names = new Map(
      this.#parse(groups, securityGroupSchema, 'firewall', (raw) => ({ id: arn('security-group', labelOf(raw, 'GroupId')), name: labelOf(raw, 'GroupId') }))
        .map(({ GroupId, GroupName }) => [GroupId, GroupName]),
    );
    const rules = this.#parse(rawRules, groupRuleSchema, 'firewall', (raw) => {
      const [groupId, ruleId] = [labelOf(raw, 'GroupId'), labelOf(raw, 'SecurityGroupRuleId')];
      return { id: groupId === '' || ruleId === '' ? '' : groupRuleRef(place, groupId, ruleId, ruleId).id, name: ruleId };
    }).filter(({ IsEgress }) => !IsEgress);
    const firewallRules = await this.#firewallRules(rules, place, names);

    const machines = this.#parse(
      reservations.flatMap((reservation) => reservationSchema.parse(reservation).Instances ?? []),
      instanceSchema,
      'instance',
      (raw) => ({ id: arn('instance', labelOf(raw, 'InstanceId')), name: labelOf(raw, 'InstanceId') }),
    ).filter((vm) => !isGone(vm));
    const asleep = machines.filter(mayGetPublicIp);
    if (asleep.length > 0) {
      this.#warnings.push(
        `${asleep.length === 1 ? 'Uma máquina desligada' : `${asleep.length} máquinas desligadas`} em ${region}: a AWS não diz se ganha IP público ao ligar. Varra de novo com ela ligada.`,
      );
      this.#unread.push(...asleep.map(({ InstanceId }): UnreadResource => ({ id: instanceId(place, InstanceId), name: InstanceId, kind: 'instance', part: 'access-policy', doubt: true })));
    }
    const instances = machines.map((vm) => {
      const role = roleOf(vm, roles);
      if (role === 'unknown') {
        const id = instanceId(place, vm.InstanceId);
        this.#skip({ id, name: vm.InstanceId, kind: 'instance', part: 'access-policy' }, `Papel da máquina não encontrado (${id}): não dá para saber o que ela pode fazer.`);
      }
      return mapInstance(vm, place, typeof role === 'string' ? undefined : role);
    });

    const databases = this.#parse(rawDatabases, databaseSchema, 'database', (raw) => ({ id: labelOf(raw, 'DBInstanceArn'), name: labelOf(raw, 'DBInstanceIdentifier') }));
    this.#checkGroups(place, names, [...instances.flatMap(({ networks }) => networks), ...databases.flatMap(groupsOf)]);
    // O banco é aberto ou não pelas regras dos grupos dele: sem ler todas, não dá para dizer que está fechado.
    const unclear = databases.filter((db) => db.PubliclyAccessible && groupsOf(db).some((groupId) => this.#misses(place, groupId)));
    this.#unread.push(...unclear.map(({ DBInstanceArn, DBInstanceIdentifier }): UnreadResource => ({ id: DBInstanceArn, name: DBInstanceIdentifier, kind: 'database', part: 'access-policy' })));
    return { instances, firewallRules, databases: databases.map((db) => mapDatabase(db, place, firewallRules)) };
  }

  /** Grupo em uso que não veio na lista pode ser de outra conta, numa rede compartilhada: as regras dele não foram lidas. */
  #checkGroups(place: Place, known: ReadonlyMap<string, string>, used: readonly string[]): void {
    for (const groupId of new Set(used)) {
      if (known.has(groupId)) continue;
      const { id, name } = groupRef(place, groupId);
      if (this.#unread.some((item) => item.id === id)) continue;
      this.#skip({ id, name, kind: 'firewall', part: 'resource' }, `Grupo de segurança não lido (${id}): pode ser de outra conta. O que ele abre não aparece.`);
    }
  }

  /** O grupo, ou alguma regra dele, ficou sem leitura. */
  #misses(place: Place, groupId: string): boolean {
    const group = groupRef(place, groupId).id;
    return this.#unread.some(({ id }) => id === group || id.startsWith(`${group}/`));
  }

  async #firewallRules(rules: readonly GroupRuleData[], place: Place, names: ReadonlyMap<string, string>): Promise<FirewallRule[]> {
    const listIds = [...new Set(rules.flatMap(({ PrefixListId }) => PrefixListId ?? []))];
    const prefixes = new Map(await mapLimit(listIds, ITEMS_AT_ONCE, async (id) => [id, await this.#prefixList(id, place.region)] as const));
    return rules.flatMap((rule) => {
      const { CidrIpv4, CidrIpv6, PrefixListId, GroupId, SecurityGroupRuleId } = rule;
      const listed = PrefixListId === undefined ? [] : prefixes.get(PrefixListId);
      const ranges = listed === undefined ? undefined : [CidrIpv4, CidrIpv6, ...listed].filter((range) => range !== undefined);
      try {
        // Origem que é outro grupo não traz endereço: é tráfego de dentro da rede.
        if (ranges !== undefined) return [mapGroupRule(rule, place, names.get(GroupId) ?? GroupId, ranges)];
      } catch {
        // Vira aviso logo abaixo.
      }
      const { id } = groupRuleRef(place, GroupId, SecurityGroupRuleId, SecurityGroupRuleId);
      this.#skip({ id, name: SecurityGroupRuleId, kind: 'firewall', part: 'resource' }, `Regra de grupo de segurança ignorada (${id}): não deu para ler a origem ou as portas.`);
      return [];
    });
  }

  /** Os endereços de uma lista de prefixos. Indefinido quando ela não existe mais ou é de outra conta. */
  async #prefixList(PrefixListId: string, region: string): Promise<string[] | undefined> {
    const raws = await orNothing(this.#list('GetManagedPrefixListEntries', { items: 'Entries', ...EC2_PAGE }, { PrefixListId }, region), [
      'InvalidPrefixListID.NotFound',
      'InvalidPrefixListId.NotFound',
      'InvalidPrefixListID.Malformed',
      'UnsupportedOperation',
    ]);
    const entries = z.array(prefixEntrySchema).safeParse(raws);
    return entries.success ? entries.data.map(({ Cidr }) => Cidr) : undefined;
  }

  async #buckets(accountId: string): Promise<StorageBucket[]> {
    const [raws, account] = await Promise.all([
      // Com o limite por página, a resposta traz também a região de cada bucket.
      this.#list('ListBuckets', { items: 'Buckets', next: 'ContinuationToken', ask: 'ContinuationToken' }, { MaxBuckets: 1000 }),
      orNothing(this.#read('GetAccountPublicAccessBlock', { AccountId: accountId }), [NO_BLOCK_CODE]).then(blockOf),
    ]);
    const buckets = this.#parse(raws, bucketSchema, 'bucket', (raw) => {
      const name = labelOf(raw, 'Name');
      return { id: name === '' ? '' : `arn:aws:s3:::${name}`, name };
    });
    return (await mapLimit(buckets, ITEMS_AT_ONCE, ({ Name, BucketRegion }) => this.#bucket(Name, BucketRegion, account))).flat();
  }

  async #bucket(Bucket: string, region: string | undefined, account: PublicAccessBlock): Promise<StorageBucket[]> {
    const read = (operation: AwsOperation): Promise<unknown> => this.#read(operation, { Bucket }, region ?? HOME_REGION);
    try {
      const block = mergeBlocks(account, blockOf(await orNothing(read('GetPublicAccessBlock'), [NO_BLOCK_CODE])));
      const ownership = await orNothing(read('GetBucketOwnershipControls'), ['OwnershipControlsNotFoundError']);
      const owner = ownership === undefined ? undefined : ownershipSchema.parse(ownership).OwnershipControls.Rules[0]?.ObjectOwnership;
      // Sem configuração, vale o jeito antigo, com ACL.
      const hasAcls = owner !== 'BucketOwnerEnforced';
      const isClosed = closesPublicAccess(block);
      return [
        mapBucket(Bucket, region, {
          block,
          hasAcls,
          // Com o bloqueio, ninguém de fora entra, diga a política o que disser.
          byPolicy: isClosed || block.RestrictPublicBuckets ? [] : await policyGrants(read),
          byAcl: isClosed || block.IgnorePublicAcls || !hasAcls ? [] : publicAclGrants(bucketAclSchema.parse(await read('GetBucketAcl'))),
        }),
      ];
    } catch (error) {
      if (error instanceof AwsAccessError && error.code === 'NoSuchBucket') return [];
      const isBarred = error instanceof AwsAccessError && error.deniedByResource;
      if (!isBarred && !(error instanceof z.ZodError) && !(error instanceof SyntaxError)) throw error;
      const id = `arn:aws:s3:::${Bucket}`;
      const reason = isBarred ? 'a política do próprio bucket nega a leitura.' : 'formato inesperado.';
      this.#skip({ id, name: Bucket, kind: 'bucket', part: 'resource' }, `Bucket não verificado (${id}): ${reason}`);
      return [];
    }
  }

  async #trail(accountId: string): Promise<Pick<AccountStatus, 'trail' | 'nearestTrail'>> {
    const { trailList } = z.object({ trailList: z.array(z.unknown()).nullish() }).parse(await this.#read('DescribeTrails', { includeShadowTrails: true }));
    const trails = z.array(trailSchema).parse(trailList ?? []);
    const states = await mapLimit(trails, ITEMS_AT_ONCE, async ({ Name, TrailARN, HomeRegion, IsMultiRegionTrail }) => {
      const isForeign = accountOfArn(TrailARN) !== accountId;
      try {
        const { IsLogging } = trailStatusSchema.parse(await this.#read('GetTrailStatus', { Name: TrailARN }, HomeRegion));
        const selectors = eventSelectorsSchema.parse(await this.#read('GetEventSelectors', { TrailName: TrailARN }, HomeRegion));
        const gaps: TrailGap[] = [
          ...(IsLogging ? [] : (['stopped'] as const)),
          ...(IsMultiRegionTrail ? [] : (['one-region'] as const)),
          ...(recordsEverything(selectors) ? [] : (['some-events'] as const)),
        ];
        const trail = gaps.length === 0 ? ('complete' as const) : IsLogging ? ('partial' as const) : ('none' as const);
        // A de outra conta não dá para consertar daqui.
        return { trail, ...(isForeign || Name === undefined || gaps.length === 0 ? {} : { fixable: { name: Name, region: HomeRegion, gaps } }) };
      } catch (error) {
        // Trilha da organização é de outra conta, que pode não deixar esta ver o estado dela.
        if (isForeign && error instanceof AwsAccessError && error.kind !== 'credential') return { trail: 'unknown' as const };
        throw error;
      }
    });
    const trail = (['complete', 'unknown', 'partial', 'none'] as const).find((state) => states.some((found) => found.trail === state)) ?? 'none';
    // Primeiro a que grava; entre iguais, a que tem menos a consertar.
    const [nearest] = states
      .flatMap((found) => ('fixable' in found && found.fixable !== undefined ? [found.fixable] : []))
      .sort((x, y) => Number(x.gaps.includes('stopped')) - Number(y.gaps.includes('stopped')) || x.gaps.length - y.gaps.length || x.name.localeCompare(y.name));
    return { trail, ...(nearest === undefined ? {} : { nearestTrail: nearest }) };
  }
}

/** Na AWS, o nome é livre e pode se repetir. O mapa junta pontos de mesmo nome: os repetidos levam também o ID. */
function withUniqueNames<T extends { readonly resource: ResourceRef }>(items: readonly T[]): T[] {
  const times = new Map<string, number>();
  for (const { resource } of items) times.set(resource.name, (times.get(resource.name) ?? 0) + 1);
  return items.map((item) => {
    const { id, name, location, kind } = item.resource;
    if ((times.get(name) ?? 0) < 2) return item;
    const suffix = kind === 'database' ? location : id.split('/').at(-1);
    return { ...item, resource: { ...item.resource, name: `${name} (${suffix ?? id})` } };
  });
}

const NO_BLOCK_CODE = 'NoSuchPublicAccessBlockConfiguration';

function blockOf(raw: unknown): PublicAccessBlock {
  return raw === undefined ? NO_BLOCK : publicAccessSchema.parse(raw).PublicAccessBlockConfiguration;
}

/** Quem decide se a política é pública é a própria AWS, que entende as condições. */
async function policyGrants(read: (operation: AwsOperation) => Promise<unknown>): Promise<StorageBucket['publicGrants']> {
  const status = await orNothing(read('GetBucketPolicyStatus'), ['NoSuchBucketPolicy']);
  if (status === undefined || !policyStatusSchema.parse(status).PolicyStatus.IsPublic) return [];
  const policy = await orNothing(read('GetBucketPolicy'), ['NoSuchBucketPolicy']);
  return policy === undefined ? [] : publicPolicyGrants(parsePolicy(bucketPolicySchema.parse(policy).Policy));
}

/** A AWS responde com erro quando a configuração não existe. Isso não é falha: é a resposta. */
async function orNothing<T>(work: Promise<T>, absentCodes: readonly string[]): Promise<T | undefined> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof AwsAccessError && absentCodes.includes(error.code)) return undefined;
    throw error;
  }
}

const UNNAMED = 'sem nome';
const reservationSchema = z.object({ Instances: z.array(z.unknown()).nullish() });

/** O pouco que ainda dá para aproveitar de uma resposta fora do formato. */
function labelOf(raw: unknown, field: string): string {
  const value = z.record(z.string(), z.unknown()).safeParse(raw).data?.[field];
  return typeof value === 'string' ? value : '';
}
