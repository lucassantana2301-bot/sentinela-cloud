import type { AccessGrant, GrantPower, MemberType, ResourceRef, UnreadResource } from '@sentinela/core';
import { awsGrantId, awsTrustId, INLINE_POLICY } from '@sentinela/core';
import type { MfaState, Statement, Subject } from './policy.js';
import { isOnlyForServices, parsePolicy, powersOf, trustsAnyone } from './policy.js';
import type { GroupData, RoleData, UserData } from './schemas.js';

/** Papel que o próprio serviço da AWS cria e protege: ninguém muda as permissões dele. */
const SERVICE_ROLE_PATH = '/aws-service-role/';
/** Papel do IAM Identity Center, usado por pessoas. */
const SSO_ROLE_PATH = '/aws-reserved/sso.amazonaws.com/';

export interface Principals {
  readonly users: readonly UserData[];
  readonly groups: readonly GroupData[];
  readonly roles: readonly RoleData[];
  /** O texto em vigor de cada política pronta, pela ARN. */
  readonly managed: ReadonlyMap<string, string>;
}

export interface GrantReading {
  readonly grants: readonly AccessGrant[];
  readonly warnings: readonly string[];
  /** O que não deu para ler ou avaliar. Sem isto, um achado que some por dúvida pareceria corrigido. */
  readonly unread: readonly UnreadResource[];
}

/** O nome da política como o núcleo a guarda, e o texto dela. */
interface NamedPolicy {
  readonly name: string;
  readonly document: string | undefined;
}

interface Holder {
  readonly subject: Subject;
  readonly memberType: MemberType;
  readonly policies: readonly NamedPolicy[];
  /** ARN do limite de permissão. */
  readonly boundaryArn: string | undefined;
}

export function mapGrants(account: ResourceRef, principals: Principals): GrantReading {
  const reader = new PolicyReader(
    new Map(principals.groups.map(({ Arn, GroupName }) => [Arn, principals.users.filter(({ GroupList }) => GroupList.includes(GroupName)).map((person) => person.Arn)])),
  );
  const grants = holdersOf(account.name, principals).flatMap((holder) => grantsOf(account, holder, principals, reader));
  const trusts = principals.roles.flatMap((role) => trustGrant(account, role, reader));
  return { grants: [...grants, ...trusts], warnings: reader.warnings(), unread: reader.unread(account) };
}

/** Junta os avisos por política: a mesma costuma estar ligada a muita gente. */
class PolicyReader {
  readonly #unreadable = new Map<string, Set<string>>();
  readonly #doubts = new Map<string, UnreadResource>();
  readonly #membersOf: ReadonlyMap<string, readonly string[]>;

  /** `membersOf`: de cada grupo, as pessoas, pela ARN. */
  constructor(membersOf: ReadonlyMap<string, readonly string[]>) {
    this.#membersOf = membersOf;
  }
  readonly #undecided = new Map<string, Set<string>>();
  readonly #openTrusts = new Set<string>();

  read(name: string, document: string | undefined, holder: string): Statement[] | undefined {
    try {
      if (document !== undefined) return parsePolicy(document);
    } catch {
      // Vira aviso logo abaixo, como a que não veio.
    }
    add(this.#unreadable, name, holder);
    return undefined;
  }

  doubt(policy: string, memberArn: string): void {
    add(this.#undecided, policy, shortName(memberArn));
    this.#leaveOpen(awsGrantId(memberArn, policy), memberArn);
    // O que o grupo pode, cada pessoa dele pode. Conta uma vez só, no grupo.
    for (const person of this.#membersOf.get(memberArn) ?? []) {
      const id = awsGrantId(person, policy);
      if (!this.#doubts.has(id)) this.#doubts.set(id, { id, name: shortName(person), part: 'access-policy', doubt: true });
    }
  }

  doubtTrust(roleArn: string): void {
    this.#openTrusts.add(shortName(roleArn));
    this.#leaveOpen(awsTrustId(roleArn), roleArn);
  }

  #leaveOpen(id: string, memberArn: string): void {
    this.#doubts.set(id, { id, name: shortName(memberArn), part: 'access-policy' });
  }

  /** Política que nem se lê pode dar qualquer coisa: fica em aberto a conta inteira. */
  unread(account: ResourceRef): UnreadResource[] {
    const whole: UnreadResource[] = this.#unreadable.size === 0 ? [] : [{ id: account.id, name: account.name, kind: 'project', part: 'access-policy' }];
    return [...whole, ...this.#doubts.values()];
  }

  warnings(): string[] {
    return [
      ...[...this.#unreadable].map(([name, holders]) => `Política não lida (${name}), de ${someOf(holders)}: não dá para saber o que ela permite.`),
      ...[...this.#undecided].map(
        ([name, holders]) =>
          `Política não avaliada (${name}), de ${someOf(holders)}: pode dar controle amplo, mas uma condição, uma negação ou um limite decide, e a varredura não calcula isso.`,
      ),
      ...[...this.#openTrusts].map(
        (role) => `Papel não avaliado (${role}): aceita qualquer conta da AWS, desde que cumpra uma condição ou não esbarre numa negação. Confira se ela basta.`,
      ),
    ];
  }
}

function add(map: Map<string, Set<string>>, key: string, value: string): void {
  map.set(key, (map.get(key) ?? new Set<string>()).add(value));
}

const MAX_NAMES = 3;

function someOf(names: ReadonlySet<string>): string {
  const all = [...names].sort();
  const hidden = all.length - MAX_NAMES;
  return `${all.slice(0, MAX_NAMES).join(', ')}${hidden > 0 ? ` e mais ${hidden}` : ''}`;
}

function holdersOf(accountId: string, { users, groups, roles, managed }: Principals): Holder[] {
  const groupArns = new Map(groups.map(({ GroupName, Arn }) => [GroupName, Arn]));
  const inUse = new Set(users.flatMap(({ GroupList }) => GroupList));
  const attached = (policies: readonly { readonly PolicyArn: string }[]): NamedPolicy[] =>
    policies.map(({ PolicyArn }) => ({ name: PolicyArn, document: managed.get(PolicyArn) }));
  const inline = (policies: readonly { readonly PolicyName: string; readonly PolicyDocument: string }[]): NamedPolicy[] =>
    policies.map(({ PolicyName, PolicyDocument }) => ({ name: `${INLINE_POLICY}${PolicyName}`, document: PolicyDocument }));
  const editable = (policies: readonly { readonly PolicyArn: string }[]): string[] =>
    policies.map(({ PolicyArn }) => PolicyArn).filter((arn) => arn.startsWith(`arn:aws:iam::${accountId}:`));
  const editableByGroup = new Map(groups.map(({ GroupName, AttachedManagedPolicies }) => [GroupName, editable(AttachedManagedPolicies)]));

  return [
    ...users.map((user): Holder => ({
      subject: {
        accountId,
        type: 'user',
        mfa: 'can',
        arn: user.Arn,
        groupArns: user.GroupList.flatMap((name) => groupArns.get(name) ?? []),
        editablePolicyArns: [...editable(user.AttachedManagedPolicies), ...user.GroupList.flatMap((name) => editableByGroup.get(name) ?? [])],
      },
      memberType: 'user',
      policies: [...attached(user.AttachedManagedPolicies), ...inline(user.UserPolicyList)],
      boundaryArn: user.PermissionsBoundary?.PermissionsBoundaryArn,
    })),
    // O grupo sem ninguém não dá poder a ninguém.
    ...groups
      .filter(({ GroupName }) => inUse.has(GroupName))
      .map((group): Holder => ({
        subject: { accountId, type: 'group', mfa: 'can', arn: group.Arn, groupArns: [], editablePolicyArns: editable(group.AttachedManagedPolicies) },
        memberType: 'group',
        policies: [...attached(group.AttachedManagedPolicies), ...inline(group.GroupPolicyList)],
        boundaryArn: undefined,
      })),
    ...roles
      .filter(({ Path }) => !Path.startsWith(SERVICE_ROLE_PATH))
      .map((role): Holder => ({
        subject: { accountId, type: 'role', mfa: mfaOf(role), arn: role.Arn, groupArns: [], editablePolicyArns: editable(role.AttachedManagedPolicies) },
        memberType: role.Path.startsWith(SSO_ROLE_PATH) ? 'group' : 'service-account',
        policies: [...attached(role.AttachedManagedPolicies), ...inline(role.RolePolicyList)],
        boundaryArn: role.PermissionsBoundary?.PermissionsBoundaryArn,
      })),
  ];
}

function mfaOf({ AssumeRolePolicyDocument }: RoleData): MfaState {
  try {
    return isOnlyForServices(parsePolicy(AssumeRolePolicyDocument)) ? 'never' : 'unknown';
  } catch {
    // Quem avisa que a relação de confiança não se lê é `trustGrant`.
    return 'unknown';
  }
}

function grantsOf(resource: ResourceRef, { subject, memberType, policies, boundaryArn }: Holder, { managed }: Principals, reader: PolicyReader): AccessGrant[] {
  const holder = shortName(subject.arn);
  const read = policies.map(({ name, document }) => ({ name, statements: reader.read(name, document, holder) }));
  const denies = read.flatMap(({ statements = [] }) => statements);
  const boundary = boundaryArn === undefined ? null : (reader.read(boundaryArn, managed.get(boundaryArn), holder) ?? UNKNOWN_LIMIT);
  const base = { resource, member: subject.arn, memberType };
  return read.flatMap(({ name, statements }): AccessGrant[] => {
    // A que não deu para ler pode dar tudo, e pode negar tudo.
    if (statements === undefined) return [{ ...base, role: name, broadRole: true, power: 'full', undecided: true }];
    const hasUnread = read.some((other) => other.statements === undefined);
    const powers = powersOf({ allows: statements, denies, boundary }, subject);
    const silenced = powers.length === 0 ? powersOf({ allows: statements, denies: statements, boundary }, subject)[0] : undefined;
    // Só a negação de outra política a segura: tirar aquela solta esta. Não é falha hoje, mas impede prometer que basta.
    if (silenced !== undefined) return [{ ...base, role: name, ...strength(silenced.power), undecided: true }];
    return powers.map(({ power, isCertain }) => {
      const isDecided = isCertain && !hasUnread;
      if (!isDecided) reader.doubt(name, subject.arn);
      return {
        ...base,
        role: name,
        ...strength(power),
        ...(isDecided ? {} : { undecided: true }),
      };
    });
  });
}

function strength(power: GrantPower): Pick<AccessGrant, 'broadRole' | 'power'> {
  return { broadRole: power === 'full' || power === 'policy', power };
}

/** Limite que não deu para ler: pode deixar tudo ou nada. */
const UNKNOWN_LIMIT: readonly Statement[] = [{ Effect: 'Allow', Action: ['*'], Resource: ['*'], Condition: { desconhecida: {} } }];

function trustGrant(resource: ResourceRef, role: RoleData, reader: PolicyReader): AccessGrant[] {
  const name = shortName(role.Arn);
  const trust = reader.read(`confiança de ${name}`, role.AssumeRolePolicyDocument, name);
  const answer = trust === undefined ? 'no' : trustsAnyone(trust, role.Arn);
  if (answer === 'maybe') reader.doubtTrust(role.Arn);
  return answer === 'yes' ? [{ resource, role: name, member: '*', memberType: 'public', broadRole: false }] : [];
}

/** "arn:aws:iam::123456789012:role/app" vira "role/app". */
export function shortName(arn: string): string {
  return arn.split(':').slice(5).join(':') || arn;
}
