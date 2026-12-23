import type { Finding } from './finding.js';

/** O `role` de um acesso da AWS que não vem de política pronta: o nome dela, com este começo. */
export const INLINE_POLICY = 'embutida/';

/** O achado não guarda dono, política nem trilha em campos próprios: eles saem do texto escrito em rules-aws.ts. */
const POLICY_IN_TEXT = /^(user|group|role)\/(\S+) tem a política (?:embutida (\S+)|\S+ \((arn:\S+)\)), que /;
const TRUST_IN_TEXT = /^A relação de confiança de role\/(\S+) aceita /;
const TRAIL_IN_TEXT = /^A trilha (\S+), de ([a-z0-9-]+), /;

export interface AwsTextParts {
  readonly ownerType?: string;
  /** Com o caminho: "time/ana". */
  readonly owner?: string;
  readonly inlinePolicy?: string;
  readonly policyArn?: string;
  readonly isTrust?: boolean;
  readonly trail?: { readonly name: string; readonly region: string };
}

export function readAwsText(detail: string): AwsTextParts {
  const [, ownerType, owner, inlinePolicy, policyArn] = POLICY_IN_TEXT.exec(detail) ?? [];
  if (owner !== undefined) return { ownerType, owner, inlinePolicy, policyArn };
  const trusted = TRUST_IN_TEXT.exec(detail)?.[1];
  if (trusted !== undefined) return { ownerType: 'role', owner: trusted, isTrust: true };
  const [, name, region] = TRAIL_IN_TEXT.exec(detail) ?? [];
  return name === undefined || region === undefined ? {} : { trail: { name, region } };
}

const TRUST = 'confiança';
const TRAIL = 'cloudtrail';

/** O ID do que ficou sem avaliação e não é um recurso: uma política de uma identidade. */
export const awsGrantId = (memberArn: string, role: string): string => `${memberArn}|${role}`;
export const awsTrustId = (roleArn: string): string => awsGrantId(roleArn, TRUST);
export const awsTrailId = (accountArn: string): string => awsGrantId(accountArn, TRAIL);

/** O mesmo ID, a partir do achado. Indefinido quando o próprio recurso já diz do que ele fala. */
export function awsSubjectOf({ ruleId, resource: { id }, detail }: Finding): string | undefined {
  if (ruleId === 'SEN-AWS-009') return awsTrailId(id);
  const { ownerType, owner, inlinePolicy, policyArn, isTrust } = readAwsText(detail);
  if (ownerType === undefined || owner === undefined) return undefined;
  const arn = `${id.slice(0, id.lastIndexOf(':') + 1)}${ownerType}/${owner}`;
  if (isTrust === true) return awsTrustId(arn);
  return awsGrantId(arn, policyArn ?? `${INLINE_POLICY}${inlinePolicy ?? ''}`);
}

const REGION_ID = /^arn:aws:\*:([a-z0-9-]+):(\d{12}):\*$/;

/** O ID de uma região inteira, para dizer que ela não foi lida. */
export function awsRegionId(region: string, accountId: string): string {
  return `arn:aws:*:${region}:${accountId}:*`;
}

/** Diz se o que não foi lido contém o recurso: uma região, ou um grupo de segurança com as regras dele. */
export function holdsAwsResource(unreadId: string, resourceId: string): boolean {
  if (!unreadId.startsWith('arn:')) return false;
  const [, region, account] = REGION_ID.exec(unreadId) ?? [];
  if (region === undefined) return resourceId.startsWith(`${unreadId}/`);
  const parts = resourceId.split(':');
  return parts[0] === 'arn' && parts[3] === region && parts[4] === account;
}

/** Diz se a dúvida é do poder desta identidade. Quem pode assumi-la é outra pergunta. */
export function isAboutAwsIdentity(unreadId: string, identityArn: string): boolean {
  return unreadId.startsWith(`${identityArn}|`) && unreadId !== awsTrustId(identityArn);
}

/**
 * Diz se um achado que sumiu pode ter só mudado de lugar: a mesma identidade tem agora outra política em dúvida. O poder de
 * um grupo pode ter ido para qualquer pessoa, e a varredura não sabe quem saiu dele.
 */
export function mayHaveMoved(unreadId: string, subject: string): boolean {
  const [identity = '', policy = ''] = subject.split('|');
  if (unreadId === subject) return true;
  if (policy === TRUST || policy === TRAIL) return false;
  const isPerson = /^arn:aws:iam::\d{12}:user\//;
  return isAboutAwsIdentity(unreadId, identity) || (/:group\//.test(identity) && isPerson.test(unreadId) && unreadId.includes('|'));
}
