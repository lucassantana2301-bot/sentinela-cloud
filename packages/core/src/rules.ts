import type { RuleId, RuleInfo } from './catalog.js';
import { RULE_CATALOG } from './catalog.js';
import { databaseOpenToInternet, openToInternet } from './exposure.js';
import type { Finding, Severity } from './finding.js';
import { SEVERITY_RANK } from './finding.js';
import { grantPower, isOwnerRole, OWNER_MARK, publicReach } from './grants.js';
import { findingId, grantKey } from './id.js';
import { oldKeys } from './key-age.js';
import type { AccessGrant, AuditLoggingStatus, FirewallRule, GrantPower, Inventory, MemberType, ResourceRef } from './model.js';
import type { NamedPort } from './ports.js';
import { ADMIN_PORTS, allowsEverything, DATABASE_PORTS, joinNames, namedPortsIn, tcpRanges } from './ports.js';
import { internetReach } from './ranges.js';
import { awsRules } from './rules-aws.js';

export interface Match {
  readonly resource: ResourceRef;
  readonly detail: string;
  /** Distingue achados da mesma regra no mesmo recurso (ex.: duas pessoas com Owner). */
  readonly key?: string;
  /** Quando o caso é mais leve do que a regra costuma ser. */
  readonly severity?: Severity;
  /** O que está aberto, um item por parte: é como se vê que um achado conhecido piorou. */
  readonly exposes?: readonly string[];
}

export interface Rule extends RuleInfo {
  readonly match: (inventory: Inventory) => Match[];
}

const HUMAN: ReadonlySet<MemberType> = new Set<MemberType>(['user', 'group', 'domain', 'other']);

/** No projeto, valem para todas as contas de serviço dele. */
const ACTS_AS_OTHERS: ReadonlySet<GrantPower | undefined> = new Set<GrantPower>(['impersonate', 'attach']);

function broadGrants(inventory: Inventory, accepts: (grant: AccessGrant) => boolean): (Match & { readonly grant: AccessGrant })[] {
  return inventory.grants
    .filter((g) => g.broadRole && accepts(g))
    .map((g) => ({
      grant: g,
      resource: g.resource,
      detail:
        grantPower(g) === 'policy'
          ? `${g.member} tem o papel ${g.role}, que deixa mudar quem tem acesso a ${g.resource.name}: pode dar a si o controle total.`
          : `${g.member} tem o papel ${g.role}, que dá controle amplo sobre ${g.resource.name}.`,
      key: grantKey(g),
    }));
}

/** A única pessoa dona do projeto. Grupo não conta: pode ter muita gente. */
function soleOwner({ grants }: Inventory): string | undefined {
  const owners = grants.filter((g) => HUMAN.has(g.memberType) && isOwnerRole(g.role));
  const [first] = owners;
  return first?.memberType === 'user' && owners.every(({ member }) => member === first.member) ? first.member : undefined;
}

const NOTHING_MORE = 'Quem o tem já é a única pessoa dona do projeto: o papel sobra, mas não dá nada a mais.';

/** Todo projeto precisa de um dono. Quando só uma pessoa é, isso não é falha grave: é o que tem de haver. */
function broadPeople(inventory: Inventory): Match[] {
  const owner = soleOwner(inventory);
  return broadGrants(inventory, (g) => HUMAN.has(g.memberType)).map(({ grant, ...match }) => {
    const isOwner = isOwnerRole(grant.role);
    const exposes = isOwner ? { exposes: [`${OWNER_MARK}${grant.member}`] } : {};
    if (grant.member !== owner) return { ...match, ...exposes };
    const note = isOwner ? 'É a única pessoa dona do projeto, e ter uma é normal. Mantenha, desde que você a reconheça.' : NOTHING_MORE;
    return { ...match, ...exposes, severity: 'baixa', detail: `${match.detail} ${note}` };
  });
}

function impersonators(inventory: Inventory): Match[] {
  const owner = soleOwner(inventory);
  return inventory.grants
    .filter((g) => g.resource.kind === 'project' && ACTS_AS_OTHERS.has(grantPower(g)))
    // O público já é a SEN-IAM-001. O provedor precisa do acesso que deu à conta interna dele.
    .filter((g) => g.memberType !== 'public' && g.memberType !== 'provider-managed')
    .map((g) => {
      const detail = `${g.member} tem o papel ${g.role} no projeto inteiro. Pode agir no lugar de qualquer programa dele, com as permissões desse programa.`;
      const match = { resource: g.resource, detail, key: grantKey(g) };
      return g.member === owner ? { ...match, severity: 'baixa', detail: `${detail} ${NOTHING_MORE}` } : match;
    });
}

/** O alcance da regra, em itens que só crescem quando ela se abre mais. */
function reachOf({ sourceRanges, targetTags, targetServiceAccounts }: FirewallRule): string[] {
  const isForAll = targetTags.length + targetServiceAccounts.length === 0;
  return [...internetReach(sourceRanges), ...(isForAll ? ['todas as máquinas da rede'] : [])];
}

/** Regra que libera tudo fica só com a SEN-NET-001; repetir porta por porta contaria a mesma falha várias vezes. */
function exposedPorts(inventory: Inventory, named: readonly NamedPort[]): Match[] {
  return inventory.firewallRules
    .filter((rule) => openToInternet(rule) && !allowsEverything(rule.allows))
    .map((rule) => ({ rule, ports: namedPortsIn(tcpRanges(rule.allows), named) }))
    .filter(({ ports }) => ports.length > 0)
    .map(({ rule, ports }) => ({
      resource: rule.resource,
      detail: `Computadores da internet podem tentar entrar por: ${joinNames(ports)}.`,
      exposes: [...ports, ...reachOf(rule)],
    }));
}

const PUBLIC_NAME: ReadonlyMap<string, string> = new Map([
  ['allUsers', 'qualquer pessoa na internet'],
  ['allAuthenticatedUsers', 'qualquer pessoa com uma conta Google'],
]);

/** Quantas contas isentas cabem na frase antes de virar "e mais N". */
const MAX_EXEMPT = 3;

function auditGap({ resource, dataAccessLogged, exemptMembers = [] }: AuditLoggingStatus): Match[] {
  if (dataAccessLogged && exemptMembers.length === 0) return [];
  const hidden = exemptMembers.length - MAX_EXEMPT;
  const names = joinNames([...exemptMembers.slice(0, MAX_EXEMPT), ...(hidden > 0 ? [`mais ${hidden}`] : [])]);
  const detail = [
    ...(dataAccessLogged
      ? []
      : ['O registro de quem lê e grava dados não está ligado para todos os serviços. Num vazamento, pode faltar a prova do que foi acessado.']),
    ...(exemptMembers.length === 0 ? [] : [`Contas isentas: o que elas fazem com os dados não fica registrado. São elas: ${names}.`]),
  ].join(' ');
  return [{ resource, detail, exposes: [...(dataAccessLogged ? [] : ['serviços sem registro']), ...exemptMembers] }];
}

const MATCHERS: Readonly<Record<RuleId, Rule['match']>> = {
  'SEN-IAM-001': (inventory) =>
    inventory.grants
      .filter((g) => g.memberType === 'public')
      .map((g) => ({
        resource: g.resource,
        detail: `${g.member} tem o papel ${g.role}: ${PUBLIC_NAME.get(g.member) ?? 'qualquer pessoa'} pode usar esse acesso.`,
        key: grantKey(g),
      })),
  'SEN-IAM-002': broadPeople,
  'SEN-IAM-003': (inventory) =>
    broadGrants(inventory, (g) => g.memberType === 'service-account' || g.memberType === 'default-service-account'),
  'SEN-IAM-004': (inventory) =>
    oldKeys(inventory).map(({ resource, email, days }) => ({
      resource,
      detail: `A chave é um arquivo que vale como senha de ${email}. Foi criada há ${days} dias, e quem tiver uma cópia ainda consegue usá-la.`,
    })),
  'SEN-IAM-005': impersonators,
  'SEN-NET-001': (inventory) =>
    inventory.firewallRules
      .filter((rule) => openToInternet(rule) && allowsEverything(rule.allows))
      .map((rule) => ({
        resource: rule.resource,
        detail: 'A regra aceita conexão da internet em todas as portas, ou quase todas.',
        exposes: reachOf(rule),
      })),
  'SEN-NET-002': (inventory) => exposedPorts(inventory, ADMIN_PORTS),
  'SEN-NET-003': (inventory) =>
    inventory.instances
      .filter((vm) => vm.hasPublicIp)
      .map((vm) => ({
        resource: vm.resource,
        detail:
          vm.publicIps.length > 0
            ? `Tem endereço na internet: ${vm.publicIps.join(', ')}. O que dá para acessar depende do firewall.`
            : 'Configurada com IP público, atribuído quando a máquina liga.',
      })),
  'SEN-NET-004': (inventory) => exposedPorts(inventory, DATABASE_PORTS),
  'SEN-NET-005': (inventory) =>
    inventory.firewallRules
      .filter((rule) => openToInternet(rule) && !rule.logged)
      // O registro do firewall só cobre TCP e UDP: numa regra só de ping, ligar não mudaria nada.
      .filter((rule) => rule.allows.some(({ protocol }) => ['all', 'tcp', 'udp'].includes(protocol.toLowerCase())))
      .map((rule) => ({
        resource: rule.resource,
        detail: 'Esta regra não guarda registro. Numa investigação, pode faltar saber quais endereços entraram por ela.',
      })),
  'SEN-VM-001': (inventory) =>
    inventory.instances.flatMap(({ resource, identity }) =>
      identity?.isDefault === true && identity.fullScope
        ? [{ resource, detail: `Quem controlar a máquina herda tudo o que ${identity.email} pode fazer no projeto.` }]
        : [],
    ),
  'SEN-VM-002': (inventory) =>
    inventory.instances
      .filter((vm) => vm.serialPortEnabled)
      .map((vm) => ({
        resource: vm.resource,
        detail: 'Aceita tentativa de conexão pela porta serial, que não passa pelas regras de firewall.',
      })),
  'SEN-VM-003': (inventory) =>
    inventory.instances
      .filter((vm) => !vm.secureBoot)
      .map((vm) => ({
        resource: vm.resource,
        detail: 'Um programa malicioso que altere a inicialização do sistema não seria barrado.',
      })),
  'SEN-STO-001': (inventory) =>
    inventory.buckets
      .filter((bucket) => bucket.publicGrants.length > 0)
      .map((bucket) => ({
        resource: bucket.resource,
        detail: `Aberto para ${joinNames(
          bucket.publicGrants
            .map(({ member, role }) => `${PUBLIC_NAME.get(member) ?? 'o público'} (${member}, com o papel ${role})`)
            // A ordem da resposta muda sozinha; a frase, não.
            .sort((a, b) => a.localeCompare(b)),
        )}.`,
        exposes: [...new Set(bucket.publicGrants.flatMap(publicReach))].sort(),
      })),
  'SEN-STO-002': (inventory) =>
    inventory.buckets
      .filter((bucket) => bucket.publicAccessPrevention === 'not-enforced')
      .map((bucket) => ({
        resource: bucket.resource,
        detail: 'A trava que impede abrir os arquivos ao público não está ligada neste bucket. Ela pode já vir da organização: confira antes.',
      })),
  'SEN-STO-003': (inventory) =>
    inventory.buckets
      .filter((bucket) => !bucket.uniformAccess)
      .map((bucket) => ({
        resource: bucket.resource,
        detail: 'Cada arquivo pode ter permissão própria (ACL), que esta varredura não vê.',
      })),
  'SEN-SQL-001': (inventory) =>
    inventory.databases.filter(databaseOpenToInternet).map((db) => ({
      resource: db.resource,
      detail: 'Tem IP público, e as redes autorizadas somam a internet inteira ou boa parte dela.',
      exposes: internetReach(db.authorizedRanges),
    })),
  'SEN-SQL-002': (inventory) =>
    inventory.databases
      .filter((db) => !db.requiresTls)
      .map((db) => ({
        resource: db.resource,
        detail: 'Senhas e dados podem passar pela rede sem proteção, legíveis para quem estiver no caminho.',
      })),
  'SEN-SQL-003': (inventory) =>
    inventory.databases
      .filter((db) => !db.automaticBackups)
      .map((db) => ({
        resource: db.resource,
        detail: 'Um erro ou um ataque que apague os dados pode ser definitivo.',
      })),
  'SEN-LOG-001': (inventory) => inventory.auditLogging.flatMap(auditGap),
};

export const RULES: readonly Rule[] = RULE_CATALOG.map((info) => ({ ...info, match: MATCHERS[info.id] }));

export const AWS_RULES: readonly Rule[] = awsRules(RULES);

/** Sem `rules`, valem as da nuvem do inventário. */
export function evaluate(inventory: Inventory, rules: readonly Rule[] = inventory.provider === 'aws' ? AWS_RULES : RULES): Finding[] {
  const findings = rules.flatMap((rule) =>
    rule.match(inventory).map((match): Finding => ({
      id: findingId(rule.id, match.resource.id, match.key),
      ruleId: rule.id,
      title: rule.title,
      severity: match.severity ?? rule.severity,
      resource: match.resource,
      detail: match.detail,
      nistControls: rule.nistControls,
      lgpdArticles: rule.lgpdArticles,
      remediation: rule.remediation,
      ...(match.exposes === undefined ? {} : { exposes: match.exposes }),
    })),
  );
  return findings.sort(
    (a, b) =>
      SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] ||
      a.ruleId.localeCompare(b.ruleId) ||
      a.resource.id.localeCompare(b.resource.id),
  );
}
