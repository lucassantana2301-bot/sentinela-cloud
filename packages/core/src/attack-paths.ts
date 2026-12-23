import type { AnyRuleId } from './catalog-aws.js';
import type { RuleId } from './catalog.js';
import type { Exposure } from './exposure.js';
import { databaseOpenToInternet, internetExposures } from './exposure.js';
import type { Finding } from './finding.js';
import { SEVERITY_RANK } from './finding.js';
import { findingId, grantKey, stableId } from './id.js';
import { grantPower, READ_ACCESS, READ_ONLY_ROLE, UPLOAD_ONLY_ROLE } from './grants.js';
import type { AccessGrant, CloudProvider, ComputeInstance, DatabaseInstance, InstanceIdentity, Inventory, ResourceRef, StorageBucket } from './model.js';
import type { AttackPath, PathStep } from './paths.js';
import type { NamedPort } from './ports.js';
import { ADMIN_PORTS, allowsEverything, DATABASE_PORTS, describePorts, isNearlyEveryPort, namedPortsIn, subtractRanges } from './ports.js';

/** O ID do achado, se ele existe nesta varredura. */
type Cite = (ruleId: AnyRuleId, resource: ResourceRef, key?: string) => string[];

/** O que a internet alcança na máquina, do mais perigoso ao que costuma ser publicado de propósito. */
type Door = 'everything' | 'admin' | 'database' | 'service';

interface DoorText {
  /** Completa "Da internet ao controle do projeto, … vm-site". */
  readonly route: string;
  readonly arrival: string;
}

const DOOR_TEXT: Readonly<Record<Door, DoorText>> = {
  everything: {
    route: 'por qualquer porta de',
    arrival: 'Alcança todos os programas da máquina. Uma falha ou uma senha fraca em qualquer um deles pode dar o controle.',
  },
  admin: {
    route: 'pela administração remota de',
    arrival: 'Alcança o login de administração. Uma senha fraca ou uma chave vazada pode dar o controle da máquina.',
  },
  database: {
    route: 'pela porta de banco de dados de',
    arrival: 'Alcança a porta de banco de dados. Se houver um banco nela, uma senha fraca pode expor os dados e dar o controle da máquina.',
  },
  service: {
    route: 'pelo serviço publicado em',
    arrival: 'Alcança o programa publicado. Uma falha nele pode dar o controle da máquina.',
  },
};

/** O que muda de uma nuvem para a outra: como se diz e que regras acusam a identidade da máquina. */
interface Dialect {
  /** Completa "ao controle …" e "protege …". */
  readonly ofTarget: string;
  readonly target: string;
  readonly severalRoles: string;
  readonly fullAccess: (role: string) => string;
  readonly policyAccess: (role: string) => string;
  readonly anyAccount: string;
  readonly identityName: (identity: InstanceIdentity) => string;
  /** Onde o ponto da identidade é um recurso que se pode apontar. */
  readonly identityRef: (identity: InstanceIdentity, grant: AccessGrant) => Pick<PathStep, 'resourceId'>;
  readonly identityText: (vm: ComputeInstance) => string;
  readonly broadRule: AnyRuleId;
  readonly actsAsRule: AnyRuleId;
  /**
   * Segue os papéis que deixam agir por outra conta. Na AWS, depende também de quem o outro papel aceita, e a varredura
   * não decide isso: o caminho por outro papel não é montado, mas também não se promete que ele não existe.
   */
  readonly followsOthers: boolean;
}

const DIALECT: Readonly<Record<CloudProvider, Dialect>> = {
  gcp: {
    ofTarget: 'do projeto',
    target: 'o projeto',
    severalRoles: 'A conta tem mais de um papel que dá esse controle: tirar um só não basta, é preciso tirar todos.',
    fullAccess: (role) => `O papel ${role} deixa ler, alterar e apagar quase tudo.`,
    policyAccess: (role) => `O papel ${role} deixa mudar quem tem acesso: basta dar a si o controle total.`,
    anyAccount: 'Qualquer pessoa com uma conta Google',
    identityName: ({ email }) => email,
    identityRef: () => ({}),
    identityText: ({ identity }) =>
      identity?.fullScope === true
        ? 'Quem controla a máquina age com a identidade dela, sem precisar de senha.'
        : 'O acesso da máquina é limitado, mas deixa criar outra máquina com a mesma identidade e sem limite.',
    broadRule: 'SEN-IAM-003',
    actsAsRule: 'SEN-IAM-005',
    followsOthers: true,
  },
  aws: {
    ofTarget: 'da conta',
    target: 'a conta',
    severalRoles: 'O papel da máquina tem mais de uma política que dá ou pode dar esse controle: tirar uma só não basta, é preciso tirar todas.',
    fullAccess: (role) => `A política ${policyName(role)} deixa ler, alterar e apagar quase tudo.`,
    policyAccess: (role) => `A política ${policyName(role)} deixa mudar permissões: basta dar a si o controle total.`,
    anyAccount: 'Qualquer pessoa com uma conta da AWS',
    identityName: ({ email }) => email.split('/').at(-1) ?? email,
    // Sem seguir outros papéis, quem tem a política é sempre o próprio papel.
    identityRef: (_identity, { member }) => ({ resourceId: member }),
    identityText: ({ acceptsImdsV1 }) =>
      acceptsImdsV1 === true
        ? 'Quem controla a máquina usa o papel dela, sem precisar de senha. Como o IMDSv2 não é exigido, um site com falha pode entregar essa credencial mesmo sem a máquina ser tomada.'
        : 'Quem controla a máquina usa o papel dela, sem precisar de senha.',
    broadRule: 'SEN-AWS-004',
    actsAsRule: 'SEN-AWS-005',
    followsOthers: false,
  },
};

function policyName(role: string): string {
  return role.split('/').at(-1) ?? role;
}

interface SensitivePorts {
  readonly door: Door;
  readonly ruleId: RuleId;
  readonly ports: readonly NamedPort[];
}

/** Portas que não se publicam para a internet, e a regra que acusa cada grupo. */
const SENSITIVE: readonly SensitivePorts[] = [
  { door: 'admin', ruleId: 'SEN-NET-002', ports: ADMIN_PORTS },
  { door: 'database', ruleId: 'SEN-NET-004', ports: DATABASE_PORTS },
];
const SENSITIVE_RANGES = SENSITIVE.flatMap(({ ports }) => ports.map(({ port }) => ({ from: port, to: port })));

const INTERNET: PathStep = { kind: 'internet', label: 'Internet', detail: 'Qualquer pessoa, de qualquer lugar do mundo.' };

/** Uma entrada da internet para uma máquina, com o que fecharia essa entrada. */
interface Entry extends Exposure {
  readonly door: Door;
  /** Achados de rede que, corrigidos, tiram as portas perigosas do alcance da internet. */
  readonly closedBy: readonly string[];
  /** Os que só fazem isso juntos: administração e banco abertos pela mesma regra. */
  readonly closedByTogether: readonly string[];
  /**
   * A regra também publica um serviço comum, como um site. Ele continua no ar com as portas perigosas
   * fechadas, e até sem IP público: a correção manda pôr um balanceador de carga na frente. Vale para a regra
   * que libera tudo: a correção dela deixa abertas as portas usadas.
   */
  readonly publishes: boolean;
}

/**
 * Falhas que, encadeadas, levam da internet a algo valioso. Só entra o que a configuração lida mostra,
 * e em `brokenBy` só o achado cuja correção, sozinha, tira o alvo do alcance. Se nenhum basta, o caminho aparece do
 * mesmo jeito: esconder um risco por falta de conserto simples seria pior.
 */
export function findAttackPaths(inventory: Inventory, findings: readonly Finding[]): AttackPath[] {
  const dialect = DIALECT[inventory.provider];
  const known = new Set(findings.map(({ id }) => id));
  const cite: Cite = (ruleId, resource, key) => [findingId(ruleId, resource.id, key)].filter((id) => known.has(id));

  const paths = [
    ...internetExposures(inventory).flatMap((exposure) => machinePaths(entryOf(exposure, cite), inventory.grants, cite, dialect)),
    ...inventory.buckets.flatMap((bucket) => bucketPath(bucket, cite, dialect)),
    ...inventory.databases.flatMap((database) => databasePath(database, cite)),
  ];

  // Entre caminhos iguais, primeiro o que passa pelo recurso com a pior falha. Os achados já vêm em ordem.
  const worstAt = new Map<string, number>();
  for (const [index, { resource }] of findings.entries()) if (!worstAt.has(resource.id)) worstAt.set(resource.id, index);
  const worstFinding = ({ steps }: AttackPath): number =>
    Math.min(findings.length, ...steps.flatMap(({ resourceId }) => worstAt.get(resourceId ?? '') ?? []));
  return paths.sort(
    (a, b) =>
      SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] ||
      b.steps.length - a.steps.length ||
      worstFinding(a) - worstFinding(b) ||
      a.id.localeCompare(b.id),
  );
}

function entryOf(exposure: Exposure, cite: Cite): Entry {
  const { rule, vm, ports } = exposure;
  const exposed = SENSITIVE.filter((group) => namedPortsIn(ports, group.ports).length > 0);
  const opensAll = allowsEverything(rule.allows);
  const flaws: readonly RuleId[] = opensAll ? ['SEN-NET-001'] : exposed.map(({ ruleId }) => ruleId);
  const cited = flaws.map((flaw) => cite(flaw, rule.resource));
  return {
    ...exposure,
    door: isNearlyEveryPort(ports) ? 'everything' : (exposed[0]?.door ?? 'service'),
    closedBy: [
      // Com administração e banco na mesma regra, fechar um deixa o outro aberto.
      ...(cited.length === 1 ? cited.flat() : []),
      ...cite('SEN-NET-003', vm.resource),
    ],
    closedByTogether: cited.length > 1 && cited.every((ids) => ids.length > 0) ? cited.flat() : [],
    publishes: opensAll || subtractRanges(ports, SENSITIVE_RANGES).length > 0,
  };
}

/**
 * Um caminho por regra de firewall e máquina. Se ele chega ao projeto, o da máquina sozinha é o mesmo trajeto parado
 * no meio, e vai em `shorter`: é o que sobra quando só a identidade é corrigida.
 */
function machinePaths(entry: Entry, grants: readonly AccessGrant[], cite: Cite, dialect: Dialect): AttackPath[] {
  const machine = machinePath(entry);
  const project = projectPath(entry, grants, cite, dialect, machine);
  return [project ?? machine].filter((path) => path !== undefined);
}

function projectPath(
  entry: Entry,
  grants: readonly AccessGrant[],
  cite: Cite,
  dialect: Dialect,
  shorter: AttackPath | undefined,
): AttackPath | undefined {
  const { rule, vm, door, closedBy, closedByTogether, publishes } = entry;
  const { identity } = vm;
  const control = identity === undefined ? undefined : controlOf(identity, grants, cite, dialect);
  if (identity === undefined || control === undefined) return undefined;
  const { grant, cuts } = control;
  const together = [...(publishes ? [] : [closedByTogether]), ...cuts].filter((group) => group.length > 1);
  return {
    id: stableId(['internet-project', rule.resource.id, vm.resource.id, identity.email, grant.resource.id]),
    title: `Da internet ao controle ${dialect.ofTarget}, ${DOOR_TEXT[door].route} ${vm.resource.name}`,
    severity: door === 'service' ? 'alta' : 'critica',
    impact: [
      door === 'service'
        ? `Uma falha no programa publicado pode bastar para controlar ${dialect.target}: ler, alterar e apagar quase tudo.`
        : `Quem tomar a máquina controla ${dialect.target}: lê, altera e apaga quase tudo. Corrigir só a identidade protege ${dialect.target}, mas a máquina continua exposta.`,
      ...(cuts.length > 0 && cuts.every((cut) => cut.length > 1)
        ? [dialect.severalRoles]
        : []),
      ...(control.hasDoubt
        ? ['Outra política da mesma identidade pode dar o mesmo poder, e não deu para avaliar: corrigir a identidade pode não bastar.']
        : []),
    ].join(' '),
    steps: [
      ...stepsToMachine(entry),
      {
        kind: 'identity',
        label: dialect.identityName(identity),
        ...dialect.identityRef(identity, grant),
        detail: dialect.identityText(vm),
      },
      ...(control.through === undefined
        ? []
        : [
            {
              kind: 'identity' as const,
              label: nameOf(grant),
              detail:
                grantPower(control.through) === 'attach'
                  ? `O papel ${control.through.role}, dado no projeto inteiro, deixa pôr esta outra conta numa máquina nova e usar o acesso dela.`
                  : `O papel ${control.through.role}, dado no projeto inteiro, deixa agir no lugar desta outra conta.`,
            },
          ]),
      { kind: 'project', label: grant.resource.name, resourceId: grant.resource.id, detail: controlText(grant, dialect) },
    ],
    brokenBy: [
      ...(publishes ? [] : closedBy),
      // Uma conta nova não ajuda se todas as contas do projeto têm o papel.
      ...(control.anyAccount ? [] : cite('SEN-VM-001', vm.resource)),
      ...cuts.filter((cut) => cut.length === 1).flat(),
    ],
    ...(together.length === 0 ? {} : { brokenByTogether: together }),
    ...(shorter === undefined ? {} : { shorter }),
  };
}

/** Como a identidade da máquina chega ao controle do projeto. */
interface Control {
  /** O papel que dá o controle: da própria conta ou, se ela age por outra, da outra. */
  readonly grant: AccessGrant;
  /** O papel que deixa agir pela outra conta. */
  readonly through?: AccessGrant;
  /** Cada grupo de achados que, corrigido inteiro, tira esse controle. */
  readonly cuts: readonly (readonly string[])[];
  /** Há acesso que não deu para decidir: nenhum corte da identidade é garantido. */
  readonly hasDoubt: boolean;
  /** Uma conta nova do projeto, sem papel nenhum próprio, chegaria lá do mesmo jeito. */
  readonly anyAccount: boolean;
}

/** Os papéis que dão o controle a uma conta. */
interface Reach {
  /** Os que ela usa direto da máquina. */
  readonly direct: readonly AccessGrant[];
  /** Os que a deixam agir por uma conta do projeto, ela mesma inclusive. */
  readonly keys: readonly AccessGrant[];
  /** Os papéis amplos que só alcança por `keys`. Sem `keys`, vazio. */
  readonly targets: readonly AccessGrant[];
}

function controlOf(identity: InstanceIdentity, grants: readonly AccessGrant[], cite: Cite, dialect: Dialect): Control | undefined {
  const isOwn = ownedBy(identity);
  const { direct, keys, targets } = dialect.followsOthers ? reachOf(identity, grants, isOwn) : ownReach(identity, grants, isOwn);
  // Entre as alcançadas por outra conta, primeiro a própria: é o trajeto mais curto.
  const grant = direct.find(({ broadRole, undecided }) => broadRole && undecided !== true) ?? targets.find(isOwn) ?? targets[0];
  if (grant === undefined) return undefined;
  const groups = targets.length === 0 ? [direct] : [[...direct, ...keys], [...direct, ...targets]];
  const newcomer = reachOf({ ...identity, fullScope: true }, grants, ({ everyServiceAccount }) => everyServiceAccount === true);
  return {
    grant,
    ...(isOwn(grant) || keys[0] === undefined ? {} : { through: keys[0] }),
    cuts: groups.flatMap((group) => {
      const ids = group.map((item) => cite(item.broadRole ? dialect.broadRule : dialect.actsAsRule, item.resource, grantKey(item)));
      return ids.every((found) => found.length > 0) ? [ids.flat()] : [];
    }),
    hasDoubt: direct.some(({ undecided }) => undecided === true),
    anyAccount: newcomer.direct.length + newcomer.targets.length > 0,
  };
}

/**
 * Além dos papéis da própria conta, segue os que deixam agir por outra. Só os dados no projeto inteiro: permissão
 * dada dentro de uma conta não é lida. `attach` só conta com um papel que crie máquina: sozinho, não gera credencial.
 */
function reachOf(
  { fullScope, canCreateMachines }: InstanceIdentity,
  grants: readonly AccessGrant[],
  isOwn: (grant: AccessGrant) => boolean,
): Reach {
  const own = grants.filter(isOwn);
  // Com escopo que só cria máquinas, o papel precisa deixar criá-las: mudar a política ficaria fora do escopo.
  const direct = own.filter((grant) => grant.broadRole && (fullScope || (canCreateMachines === true && grantPower(grant) === 'full')));
  const canAttach = (fullScope || canCreateMachines === true) && own.some((grant) => grant.createsMachines === true);
  const keys = own.filter((grant) => {
    if (grant.resource.kind !== 'project') return false;
    const power = grantPower(grant);
    return (power === 'impersonate' && fullScope) || (power === 'attach' && canAttach);
  });
  const targets = keys.length === 0 ? [] : grants.filter((grant) => grant.broadRole && !direct.includes(grant) && canBeUsedByOthers(grant));
  return { direct, keys, targets };
}

/**
 * Só o que a própria identidade tem. O que não deu para decidir e o que deixa agir por outros entram junto: a varredura
 * não segue esses acessos, mas também não promete que tirar o resto basta.
 */
function ownReach({ fullScope }: InstanceIdentity, grants: readonly AccessGrant[], isOwn: (grant: AccessGrant) => boolean): Reach {
  const direct = fullScope ? grants.filter((grant) => isOwn(grant) && (grant.broadRole || grantPower(grant) !== undefined)) : [];
  return { direct, keys: [], targets: [] };
}

/** Os papéis da conta: os dela pelo nome e os dados a todas as contas do projeto, se ela for dele. */
function ownedBy({ email }: InstanceIdentity): (grant: AccessGrant) => boolean {
  // O provedor põe o tipo antes do e-mail, como em "serviceAccount:conta@…".
  const isNamed = ({ member }: AccessGrant): boolean => member.endsWith(`:${email}`);
  const isListed = (accounts: readonly string[]): boolean =>
    accounts.some((account) => (account.startsWith('@') ? email.endsWith(account) : email === account));
  return (grant) =>
    isNamed(grant) ||
    (grant.everyServiceAccount === true && (grant.accountsOfProject === undefined || isListed(grant.accountsOfProject)));
}

/** Permissão dada neste projeto não alcança conta criada em outro. */
function canBeUsedByOthers({ memberType, memberProject }: AccessGrant): boolean {
  return (memberType === 'service-account' || memberType === 'default-service-account') && memberProject !== 'other';
}

function nameOf({ member, everyServiceAccount }: AccessGrant): string {
  return everyServiceAccount === true ? 'qualquer conta de serviço do projeto' : member.slice(member.indexOf(':') + 1);
}

function controlText(grant: AccessGrant, { policyAccess, fullAccess }: Dialect): string {
  return grantPower(grant) === 'policy' ? policyAccess(grant.role) : fullAccess(grant.role);
}

/** Publicar um site é o uso normal de uma máquina. Sozinha, ela só vira caminho pelas portas perigosas. */
function machinePath(entry: Entry): AttackPath | undefined {
  const { rule, vm, door, closedBy, closedByTogether } = entry;
  if (door === 'service') return undefined;
  return {
    id: stableId(['internet-machine', rule.resource.id, vm.resource.id]),
    title: `Da internet ao controle da máquina, ${DOOR_TEXT[door].route} ${vm.resource.name}`,
    severity: 'alta',
    impact: 'Quem tomar a máquina vê e altera tudo o que está nela, e pode usá-la para tentar alcançar o resto da rede.',
    steps: stepsToMachine(entry),
    brokenBy: closedBy,
    ...(closedByTogether.length === 0 ? {} : { brokenByTogether: [closedByTogether] }),
  };
}

function stepsToMachine({ rule, vm, ports, door }: Entry): PathStep[] {
  const condition = vm.stopped === true || vm.publicIps.length === 0 ? ' Vale quando a máquina estiver ligada.' : '';
  return [
    INTERNET,
    { kind: 'firewall', label: rule.resource.name, resourceId: rule.resource.id, detail: `Deixa entrar, vindo da internet, por ${describePorts(ports)}.` },
    { kind: 'instance', label: vm.resource.name, resourceId: vm.resource.id, detail: `${DOOR_TEXT[door].arrival}${condition}` },
  ];
}

function bucketPath({ resource, publicGrants }: StorageBucket, cite: Cite, dialect: Dialect): AttackPath[] {
  if (publicGrants.length === 0) return [];
  const { impact, arrival } = publicAccessText(publicGrants, dialect);
  return [{
    id: stableId(['internet-bucket', resource.id]),
    title: `Da internet aos arquivos de ${resource.name}`,
    severity: 'critica',
    impact,
    steps: [INTERNET, { kind: 'bucket', label: resource.name, resourceId: resource.id, detail: arrival }],
    // Impor a prevenção também fecha: ela vale por cima das permissões públicas que ainda existirem.
    brokenBy: [...cite('SEN-STO-001', resource), ...cite('SEN-STO-002', resource)],
  }];
}

function publicAccessText(grants: StorageBucket['publicGrants'], { anyAccount }: Dialect): { readonly impact: string; readonly arrival: string } {
  const roles = grants.map(({ role }) => role);
  const who = grants.some(({ member }) => member === 'allUsers') ? 'Qualquer pessoa' : anyAccount;
  if (roles.every((role) => READ_ONLY_ROLE.test(role) || role === READ_ACCESS)) {
    return {
      impact: 'O que está no bucket pode vazar sem que ninguém precise invadir nada.',
      arrival: `${who} vê o que está guardado aqui, sem pedir permissão.`,
    };
  }
  if (roles.every((role) => role === UPLOAD_ONLY_ROLE)) {
    return {
      impact: 'Estranhos podem encher o bucket com o que quiserem, e a conta do armazenamento chega para você.',
      arrival: `${who} envia arquivos para cá, sem pedir permissão.`,
    };
  }
  return {
    impact: 'O que está no bucket pode vazar ou ser alterado sem que ninguém precise invadir nada.',
    arrival: `${who} entra sem pedir permissão, e o acesso dado pode incluir gravar, além de ler.`,
  };
}

function databasePath(database: DatabaseInstance, cite: Cite): AttackPath[] {
  if (!databaseOpenToInternet(database)) return [];
  const { resource } = database;
  return [{
    id: stableId(['internet-database', resource.id]),
    title: `Da internet aos dados de ${resource.name}`,
    severity: 'critica',
    impact: 'Quem entrar lê, altera ou apaga os dados guardados no banco.',
    steps: [
      INTERNET,
      {
        kind: 'database',
        label: resource.name,
        resourceId: resource.id,
        detail: 'Aceita conexão vinda da internet. Dali em diante, só o login do banco protege os dados.',
      },
    ],
    brokenBy: cite('SEN-SQL-001', resource),
  }];
}
