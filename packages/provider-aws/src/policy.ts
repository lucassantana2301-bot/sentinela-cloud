import type { GrantPower } from '@sentinela/core';
import { z } from 'zod';

const oneOrMany = z.union([z.string().transform((text) => [text]), z.array(z.string())]);

const statementSchema = z
  .object({
    Effect: z.enum(['Allow', 'Deny']),
    Action: oneOrMany.optional(),
    NotAction: oneOrMany.optional(),
    Resource: oneOrMany.optional(),
    NotResource: oneOrMany.optional(),
    Principal: z.union([z.string(), z.record(z.string(), oneOrMany)]).optional(),
    NotPrincipal: z.unknown().optional(),
    Condition: z.record(z.string(), z.unknown()).optional(),
  })
  .refine(({ Action, NotAction }) => (Action === undefined) !== (NotAction === undefined), 'ação ausente ou repetida');
export type Statement = z.infer<typeof statementSchema>;

const documentSchema = z.object({
  Statement: z.union([statementSchema.transform((statement) => [statement]), z.array(statementSchema)]),
});

/** O IAM devolve o texto escapado como endereço; o S3, não. */
export function parsePolicy(text: string): Statement[] {
  const json = text.trimStart().startsWith('{') ? text : decodeURIComponent(text);
  return documentSchema.parse(JSON.parse(json)).Statement;
}

/** Com `maybe`, uma condição, uma negação ou um limite decide, e a varredura não calcula nenhum dos três. */
export type Answer = 'yes' | 'maybe' | 'no';

/** Uma ação num recurso de exemplo. Uma política que vale para um recurso de nome qualquer vale para todos. */
interface Probe {
  readonly action: string;
  readonly resource: string;
}

/** O que as políticas de uma identidade deixam fazer, uma política de cada vez. */
export interface Evaluated {
  /** As permissões da política avaliada. */
  readonly allows: readonly Statement[];
  /** Todas as negações da identidade: valem contra qualquer política dela. */
  readonly denies: readonly Statement[];
  /** O limite de permissão (permissions boundary). Nulo quando não há. */
  readonly boundary: readonly Statement[] | null;
  /** O que ${aws:username} vira. Ausente para papel, que não tem nome de usuário. */
  readonly username?: string;
  readonly mfa: MfaMoment;
}

/** O que o pedido diz da segunda etapa (MFA). Chave de acesso e serviço nem trazem a informação. */
type MfaMoment = 'true' | 'false' | 'absent';

/**
 * Como quem usa a política pode chegar. `can`: é gente, que entra do jeito que der mais poder, com a segunda etapa, sem ela
 * ou por chave de acesso. `never`: é um serviço. `unknown`: os dois usam, ou não se sabe.
 */
export type MfaState = 'can' | 'never' | 'unknown';

const MOMENTS: Readonly<Record<MfaState, readonly MfaMoment[]>> = {
  can: ['true', 'false', 'absent'],
  never: ['absent'],
  unknown: ['true', 'false', 'absent'],
};

/** A resposta em cada jeito de chegar vira uma só. Sem saber quem usa, só vale a que não muda. */
function overMoments(state: MfaState, answerAt: (mfa: MfaMoment) => Answer): Answer {
  const answers = new Set(MOMENTS[state].map(answerAt));
  if (state === 'unknown') return answers.size === 1 ? ([...answers][0] ?? 'maybe') : 'maybe';
  if (answers.has('yes')) return 'yes';
  return answers.has('maybe') ? 'maybe' : 'no';
}

export function decide(probe: Probe, { allows, denies, boundary, username, mfa }: Evaluated): Answer {
  const reach = (statement: Statement): Answer => covers(statement, probe, username, mfa);
  const allowing = allows.filter(({ Effect }) => Effect === 'Allow').map(reach);
  if (allowing.every((answer) => answer === 'no')) return 'no';
  const denying = denies.filter(({ Effect }) => Effect === 'Deny').map(reach);
  if (denying.includes('yes')) return 'no';
  const limit = boundary === null ? 'yes' : decide(probe, { allows: boundary, denies: boundary, boundary: null, mfa, ...(username === undefined ? {} : { username }) });
  if (limit === 'no') return 'no';
  return limit === 'yes' && !denying.includes('maybe') && allowing.includes('yes') ? 'yes' : 'maybe';
}

/** Se a permissão, ou a negação, alcança a ação naquele recurso. */
function covers({ Action, NotAction, Resource, NotResource, Condition }: Statement, { action, resource }: Probe, username: string | undefined, mfa: MfaMoment): Answer {
  const matchesAction = (pattern: string): boolean => matches(pattern.toLowerCase(), action.toLowerCase());
  if (Action === undefined ? (NotAction ?? []).some(matchesAction) : !Action.some(matchesAction)) return 'no';
  // Uma variável que não se conhece pode valer qualquer coisa: se isso muda a resposta, não dá para decidir.
  const reaches = (unknown: string): boolean => {
    const matchesResource = (pattern: string): boolean => matches(withVariables(pattern, username, unknown), resource);
    // Relação de confiança não tem recurso: vale para o próprio papel.
    return NotResource === undefined ? (Resource ?? ['*']).some(matchesResource) : !NotResource.some(matchesResource);
  };
  const answers = [reaches(NOTHING), reaches('*')];
  if (!answers.includes(true)) return 'no';
  const met = holds(Condition, action, mfa);
  return met === 'yes' && answers.includes(false) ? 'maybe' : met;
}

const MFA_KEY = 'aws:multifactorauthpresent';
const PASSED_TO_KEY = 'iam:passedtoservice';
/** Um serviço qualquer: a restrição que não o deixa passar só vale para os que ela cita. */
const ANY_SERVICE = 'sentinela-qualquer-um.amazonaws.com';

/**
 * As duas condições que se calculam, porque são comuns e tratá-las como dúvida esconderia ou acusaria demais: exigir a
 * segunda etapa e limitar a que serviço se entrega um papel. Todas têm de valer: uma que não vale já decide.
 */
function holds(condition: Statement['Condition'], action: string, mfa: MfaMoment): Answer {
  const answers = Object.entries(condition ?? {}).flatMap(([operator, tests]): Answer[] => {
    const keys = z.record(z.string(), z.union([z.array(z.unknown()), z.unknown().transform((value) => [value])])).safeParse(tests);
    // Vazia ou fora do formato: não se sabe o que ela pede.
    if (!keys.success || Object.keys(keys.data).length === 0) return ['maybe'];
    return Object.entries(keys.data).map(([key, values]) => {
      const wanted = values.map(String);
      if (key.toLowerCase() === MFA_KEY) return mfaHolds(operator.toLowerCase(), wanted, mfa);
      if (key.toLowerCase() === PASSED_TO_KEY) return serviceHolds(operator.toLowerCase(), wanted, action === 'iam:PassRole');
      return 'maybe';
    });
  });
  if (answers.includes('no')) return 'no';
  return answers.includes('maybe') ? 'maybe' : 'yes';
}

function mfaHolds(operator: string, values: readonly string[], mfa: MfaMoment): Answer {
  const value = values[0]?.toLowerCase();
  if (values.length !== 1 || (value !== 'true' && value !== 'false')) return 'maybe';
  switch (operator) {
    case 'bool':
      return mfa === value ? 'yes' : 'no';
    case 'boolifexists':
      return mfa === 'absent' || mfa === value ? 'yes' : 'no';
    case 'null':
      return (mfa === 'absent') === (value === 'true') ? 'yes' : 'no';
    default:
      return 'maybe';
  }
}

/** A informação só vem no pedido de entregar um papel. Sem ela, só passa quem a trata como opcional ou nega a comparação. */
function serviceHolds(operator: string, values: readonly string[], isPassing: boolean): Answer {
  const [, negation, comparison, optional] = /^string(not)?(equals|like|equalsignorecase)(ifexists)?$/.exec(operator) ?? [];
  if (comparison === undefined) return 'maybe';
  if (!isPassing) return negation !== undefined || optional !== undefined ? 'yes' : 'no';
  const isMatch = values.some((value) => (comparison === 'like' ? matches(value, ANY_SERVICE) : value === ANY_SERVICE));
  return isMatch === (negation === undefined) ? 'yes' : 'no';
}

/** Não existe em nome nenhum da AWS. */
const NOTHING = '\u0000';

/** Variáveis como ${aws:username} só se resolvem na hora do pedido. O nome do usuário é o único que já se sabe. */
function withVariables(pattern: string, username: string = NOTHING, unknown: string): string {
  return pattern.replace(/\$\{([^}]*)\}/g, (_text, variable: string) => {
    // ${*}, ${?} e ${$} são o próprio caractere, sem valer de curinga.
    if (/^[*?$]$/.test(variable)) return NOTHING;
    return variable.toLowerCase() === 'aws:username' ? username : unknown;
  });
}

/** `*` vale qualquer trecho e `?`, uma letra. Sem expressão regular: o padrão vem de fora e poderia travar a varredura. */
export function matches(pattern: string, text: string): boolean {
  let p = 0;
  let t = 0;
  let star = -1;
  let resume = 0;
  while (t < text.length) {
    if (pattern[p] === '*') {
      star = p;
      resume = t;
      p += 1;
    } else if (p < pattern.length && (pattern[p] === '?' || pattern[p] === text[t])) {
      p += 1;
      t += 1;
    } else if (star >= 0) {
      p = star + 1;
      resume += 1;
      t = resume;
    } else {
      return false;
    }
  }
  while (pattern[p] === '*') p += 1;
  return p === pattern.length;
}

const ANY = 'sentinela-qualquer-um';
/** Um membro qualquer do grupo, quando mexe nele mesmo. */
const ITSELF = 'sentinela-ele-mesmo';

/** Ações graves de serviços diferentes. Quem faz quase todas controla quase tudo, mesmo sem um "*" na política. */
const WIDE_ACTIONS = [
  'ec2:TerminateInstances',
  's3:GetObject',
  's3:DeleteBucket',
  'rds:DeleteDBInstance',
  'lambda:UpdateFunctionCode',
  'dynamodb:DeleteTable',
  'secretsmanager:GetSecretValue',
  'kms:ScheduleKeyDeletion',
  'cloudformation:DeleteStack',
  'logs:DeleteLogGroup',
] as const;
const ENOUGH_WIDE_ACTIONS = 7;

/** De quem são as políticas, e o que ela alcança nela mesma. */
export interface Subject {
  readonly accountId: string;
  readonly type: 'user' | 'group' | 'role';
  readonly arn: string;
  readonly mfa: MfaState;
  /** Grupos de que o usuário faz parte. */
  readonly groupArns: readonly string[];
  /** As políticas da própria conta ligadas a ela: quem troca o texto de uma delas troca o próprio poder. */
  readonly editablePolicyArns: readonly string[];
}

/** O poder que uma política dá, do maior ao menor, e o quanto se tem certeza. */
export interface PolicyPower {
  readonly power: GrantPower;
  readonly isCertain: boolean;
}

/**
 * Para em cada política no primeiro poder certo. Um maior que ficou em dúvida vem junto: o menor não pode esconder que o
 * maior não foi avaliado.
 */
export function powersOf(policies: Omit<Evaluated, 'username' | 'mfa'>, subject: Subject): PolicyPower[] {
  const { mfa } = subject;
  const at = (moment: MfaMoment): Evaluated => ({ ...policies, mfa: moment, ...(subject.type === 'role' ? {} : { username: usernameOf(subject) }) });
  const found: PolicyPower[] = [];
  for (const [power, answer] of [
    ['full', overMoments(mfa, (moment) => isWide(at(moment), subject))],
    ['policy', overMoments(mfa, (moment) => givesItselfPower(at(moment), subject))],
    ['impersonate', overMoments(mfa, (moment) => anyOf(impersonationProbes(subject), at(moment)))],
    ['attach', overMoments(mfa, (moment) => anyOf([{ action: 'iam:PassRole', resource: iamArn(subject, 'role') }], at(moment)))],
  ] as const) {
    if (answer !== 'no') found.push({ power, isCertain: answer === 'yes' });
    if (answer === 'yes') break;
  }
  return found;
}

function usernameOf({ type, arn }: Subject): string {
  return type === 'user' ? (arn.split('/').at(-1) ?? '') : ITSELF;
}

function isWide(policy: Evaluated, { accountId }: Subject): Answer {
  const answers = WIDE_ACTIONS.map((action) => decide({ action, resource: exampleResource(action, accountId) }, policy));
  const certain = answers.filter((answer) => answer === 'yes').length;
  if (certain >= ENOUGH_WIDE_ACTIONS) return 'yes';
  return answers.filter((answer) => answer !== 'no').length >= ENOUGH_WIDE_ACTIONS ? 'maybe' : 'no';
}

/** Muda as próprias permissões, direto ou pelo grupo. Com um limite que não deixa tudo, o novo poder também fica limitado. */
function givesItselfPower(policy: Evaluated, subject: Subject): Answer {
  const { type, arn, groupArns, editablePolicyArns } = subject;
  const groups = type === 'group' ? [arn] : groupArns;
  const probes: Probe[] = [
    ...(type === 'role' ? [] : onEach(['iam:AttachUserPolicy', 'iam:PutUserPolicy'], [type === 'user' ? arn : iamArn(subject, 'user', ITSELF)])),
    ...onEach(['iam:AttachGroupPolicy', 'iam:PutGroupPolicy'], groups),
    ...(type === 'role' ? onEach(['iam:AttachRolePolicy', 'iam:PutRolePolicy'], [arn]) : []),
    ...onEach(['iam:CreatePolicyVersion'], editablePolicyArns),
  ];
  const answer = anyOf(probes, policy);
  if (answer !== 'yes' || policy.boundary === null) return answer;
  return isWide({ allows: policy.boundary, denies: policy.boundary, boundary: null, mfa: policy.mfa }, subject) === 'yes' ? 'yes' : 'maybe';
}

function impersonationProbes(subject: Subject): Probe[] {
  return [
    ...onEach(['sts:AssumeRole', 'iam:UpdateAssumeRolePolicy'], [iamArn(subject, 'role')]),
    ...onEach(['iam:CreateAccessKey', 'iam:CreateLoginProfile', 'iam:UpdateLoginProfile'], [iamArn(subject, 'user')]),
    // Papel não entra em grupo.
    ...(subject.type === 'role' ? [] : onEach(['iam:AddUserToGroup'], [iamArn(subject, 'group')])),
  ];
}

function onEach(actions: readonly string[], resources: readonly string[]): Probe[] {
  return actions.flatMap((action) => resources.map((resource) => ({ action, resource })));
}

function anyOf(probes: readonly Probe[], policy: Evaluated): Answer {
  const answers = probes.map((probe) => decide(probe, policy));
  if (answers.includes('yes')) return 'yes';
  return answers.includes('maybe') ? 'maybe' : 'no';
}

function iamArn({ accountId }: Subject, type: 'user' | 'role' | 'group', name = ANY): string {
  return `arn:aws:iam::${accountId}:${type}/${name}`;
}

/** Um recurso de nome qualquer, no formato do serviço: "arn:aws:s3:::*" vale para o S3, mas não para os outros. */
function exampleResource(action: string, accountId: string): string {
  const service = action.split(':', 1)[0] ?? '';
  return service === 's3' ? `arn:aws:s3:::${ANY}` : `arn:aws:${service}:us-east-1:${accountId}:${ANY}/${ANY}`;
}

/** Se a relação de confiança do papel aceita qualquer conta da AWS. */
export function trustsAnyone(trust: readonly Statement[], roleArn: string): Answer {
  const open = trust.filter(({ Principal, NotPrincipal }) => isAnyone(Principal) || NotPrincipal !== undefined);
  return overMoments('unknown', (mfa) => decide({ action: 'sts:AssumeRole', resource: roleArn }, { allows: open, denies: trust, boundary: null, mfa }));
}

/** Só serviço da AWS assume o papel: ninguém chega nele pela segunda etapa. */
export function isOnlyForServices(trust: readonly Statement[]): boolean {
  const allowing = trust.filter(({ Effect }) => Effect === 'Allow');
  return allowing.every(({ Principal }) => typeof Principal === 'object' && Object.keys(Principal).every((kind) => kind === 'Service'));
}

export function isAnyone(principal: Statement['Principal']): boolean {
  if (principal === undefined) return false;
  return typeof principal === 'string' ? principal === '*' : (principal['AWS'] ?? []).includes('*');
}
