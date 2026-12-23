import { INLINE_POLICY } from './aws-text.js';
import type { AwsOwnRuleId, AwsRuleId } from './catalog-aws.js';
import { AWS_RULE_CATALOG } from './catalog-aws.js';
import { databaseOpenToInternet } from './exposure.js';
import { grantPower } from './grants.js';
import { grantKey } from './id.js';
import { oldKeys } from './key-age.js';
import type { AccessGrant, AccountStatus, Inventory, MemberType, TrailGap } from './model.js';
import { joinNames } from './ports.js';
import { internetReach } from './ranges.js';
import type { Rule } from './rules.js';

type Matcher = Rule['match'];

const PEOPLE: ReadonlySet<MemberType> = new Set<MemberType>(['user', 'group']);

/** Uma parte da ARN, depois do número da conta: "role/app-site". */
export function awsShortName(arn: string): string {
  return arn.split(':').slice(5).join(':') || arn;
}

/** Ex.: "a política AdministratorAccess (arn:aws:iam::aws:policy/AdministratorAccess)". O conserto lê o texto de volta. */
function policyText(role: string): string {
  if (role.startsWith(INLINE_POLICY)) return `a política embutida ${role.slice(INLINE_POLICY.length)}`;
  return `a política ${role.split('/').at(-1) ?? role} (${role})`;
}

/** O que não deu para decidir vira aviso na coleta, nunca achado. */
function grantsWith(inventory: Inventory, accepts: (grant: AccessGrant) => boolean): AccessGrant[] {
  return inventory.grants.filter((grant) => grant.undecided !== true && accepts(grant));
}

function broad(types: (type: MemberType) => boolean): Matcher {
  return (inventory) =>
    grantsWith(inventory, ({ broadRole, memberType }) => broadRole && types(memberType)).map((grant) => {
      const effect =
        grantPower(grant) === 'policy'
          ? 'que deixa mudar permissões: pode dar a si o controle total.'
          : 'que dá controle amplo sobre a conta.';
      return {
        resource: grant.resource,
        detail: `${awsShortName(grant.member)} tem ${policyText(grant.role)}, ${effect}`,
        key: grantKey(grant),
      };
    });
}

const ACTS_AS = {
  attach: 'que deixa entregar qualquer papel a um serviço (iam:PassRole). Com a permissão de criar uma máquina ou função, usa o acesso desse papel.',
  impersonate: 'que deixa assumir qualquer papel que confie nesta conta, criar senha ou chave de outro usuário, ou entrar em qualquer grupo.',
} as const;

const actingAsOthers: Matcher = (inventory) =>
  grantsWith(inventory, ({ memberType }) => memberType !== 'provider-managed').flatMap((grant) => {
    const power = grantPower(grant);
    if (power !== 'attach' && power !== 'impersonate') return [];
    return [{ resource: grant.resource, detail: `${awsShortName(grant.member)} tem ${policyText(grant.role)}, ${ACTS_AS[power]}`, key: grantKey(grant) }];
  });

function onAccount(detailOf: (account: AccountStatus) => string | undefined): Matcher {
  return ({ account }) => {
    const detail = account === undefined ? undefined : detailOf(account);
    return account === undefined || detail === undefined ? [] : [{ resource: account.resource, detail }];
  };
}

const PUBLIC_NAME: ReadonlyMap<string, string> = new Map([
  ['allUsers', 'qualquer pessoa na internet'],
  ['allAuthenticatedUsers', 'qualquer pessoa com uma conta da AWS'],
]);

/** Aberto a qualquer pessoa é aberto também a quem tem conta: assim, fechar um pouco não parece piora. */
function publicReach({ member, role }: { readonly member: string; readonly role: string }): string[] {
  const withAccount = `${PUBLIC_NAME.get('allAuthenticatedUsers') ?? ''}: ${role}`;
  return member === 'allUsers' ? [`${PUBLIC_NAME.get(member) ?? ''}: ${role}`, withAccount] : [withAccount];
}

const GAP_TEXT: Readonly<Record<TrailGap, string>> = {
  stopped: 'está desligada',
  'one-region': 'só vale para uma região',
  'some-events': 'não grava todas as leituras e mudanças',
};

const TRAIL_GAP: Readonly<Partial<Record<AccountStatus['trail'], string>>> = {
  none: 'Não há trilha ligada que valha para todas as regiões. Sem ela, a AWS só guarda as mudanças de configuração, por 90 dias e em cada região. Depois disso, falta a prova do que foi feito.',
  partial: 'Há trilha ligada, mas nenhuma cobre todas as regiões gravando leituras e mudanças. O que ficou de fora só aparece no histórico de 90 dias da região, que não guarda leituras.',
};

const OWN: Readonly<Record<AwsOwnRuleId, Matcher>> = {
  'SEN-AWS-001': onAccount(({ rootMfa }) =>
    rootMfa ? undefined : 'Só a senha protege o usuário que pode tudo nesta conta, até fechá-la. Quem descobrir a senha entra.',
  ),
  'SEN-AWS-002': onAccount(({ rootAccessKey }) =>
    rootAccessKey ? 'Existe uma chave que pode tudo nesta conta, sem pedir segunda etapa. Uma cópia dela basta para tomar a conta.' : undefined,
  ),
  'SEN-AWS-003': broad((type) => PEOPLE.has(type)),
  'SEN-AWS-004': broad((type) => type === 'service-account'),
  'SEN-AWS-005': actingAsOthers,
  'SEN-AWS-006': (inventory) =>
    grantsWith(inventory, ({ memberType }) => memberType === 'public').map((grant) => ({
      resource: grant.resource,
      detail: `A relação de confiança de ${grant.role} aceita qualquer conta da AWS, sem condição. Quem descobrir o nome do papel usa tudo o que ele permite.`,
      key: grantKey(grant),
    })),
  'SEN-AWS-007': (inventory) =>
    oldKeys(inventory).map(({ resource, email, days }) => ({
      resource,
      detail: `A chave vale como senha de ${email}. Foi criada há ${days} dias, e quem tiver uma cópia ainda consegue usá-la.`,
    })),
  'SEN-AWS-008': (inventory) =>
    inventory.instances
      .filter(({ acceptsImdsV1, identity }) => acceptsImdsV1 === true && identity !== undefined)
      .map(({ resource, identity }) => ({
        resource,
        detail: `Aceita o jeito antigo (IMDSv1) de pegar a credencial de ${identity?.email ?? 'um papel'}. Um site com falha que busque um endereço a pedido de estranhos pode entregá-la.`,
      })),
  'SEN-AWS-009': onAccount(({ trail, nearestTrail }) => {
    const what = TRAIL_GAP[trail];
    if (what === undefined || nearestTrail === undefined) return what;
    const { name, region, gaps } = nearestTrail;
    return `A trilha ${name}, de ${region}, ${joinNames(gaps.map((gap) => GAP_TEXT[gap]))}. ${what}`;
  }),
};

/** Mesma falha do Google Cloud, contada com os nomes da AWS. */
const REWORDED: Readonly<Partial<Record<AwsRuleId, Matcher>>> = {
  'SEN-STO-001': (inventory) =>
    inventory.buckets
      .filter(({ publicGrants }) => publicGrants.length > 0)
      .map(({ resource, publicGrants }) => ({
        resource,
        detail: `Aberto para ${joinNames(
          [...new Set(publicGrants.map(({ member, role }) => `${PUBLIC_NAME.get(member) ?? 'o público'} (${role})`))].sort((a, b) => a.localeCompare(b)),
        )}.`,
        exposes: [...new Set(publicGrants.flatMap(publicReach))].sort(),
      })),
  'SEN-STO-002': (inventory) =>
    inventory.buckets
      .filter(({ publicAccessPrevention }) => publicAccessPrevention === 'not-enforced')
      .map(({ resource }) => ({
        resource,
        detail: 'O bloqueio que impede abrir os arquivos ao público não está inteiro, nem neste bucket nem na conta.',
      })),
  'SEN-SQL-001': (inventory) =>
    inventory.databases.filter(databaseOpenToInternet).map((db) => ({
      resource: db.resource,
      detail: 'Tem endereço público, e os grupos de segurança dele aceitam a internet inteira ou boa parte dela.',
      exposes: internetReach(db.authorizedRanges),
    })),
};

const MATCHERS: Readonly<Partial<Record<AwsRuleId, Matcher>>> = { ...OWN, ...REWORDED };

/** `known` são as regras do Google Cloud: as que querem dizer o mesmo emprestam a verificação. */
export function awsRules(known: readonly Rule[]): Rule[] {
  const borrowed = new Map(known.map(({ id, match }) => [id, match]));
  return AWS_RULE_CATALOG.map((info) => {
    const match = MATCHERS[info.id] ?? borrowed.get(info.id);
    if (match === undefined) throw new Error(`Regra sem verificação: ${info.id}`);
    return { ...info, match };
  });
}
