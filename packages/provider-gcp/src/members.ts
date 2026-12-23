import type { AccessGrant, MemberType } from '@sentinela/core';

/** O projeto verificado. Sem o número, não dá para saber de quem é um agente de serviço, e nenhum é dispensado. */
export interface ProjectIdentity {
  readonly id: string;
  readonly number?: string;
  /** O projeto e o que há acima dele, como em "folders/123". */
  readonly parents?: readonly string[];
}

const PUBLIC_MEMBERS = new Set(['allUsers', 'allAuthenticatedUsers']);
const DEFAULT_SERVICE_ACCOUNT = /^\d+-compute@developer\.gserviceaccount\.com$|@appspot\.gserviceaccount\.com$/;
/** Todas as contas, ou todos os agentes, de serviço de um projeto, de uma pasta ou da organização. */
const SERVICE_ACCOUNT_SET =
  /^\/\/cloudresourcemanager\.googleapis\.com\/(projects|folders|organizations)\/(\d+)\/type\/(ServiceAccount|ServiceAgent)$/;

/**
 * Agentes que o Google cria no projeto, com o papel poderoso que a documentação dele manda manter. Qualquer outro
 * par é acusado: nenhum agente precisa de Owner, e o de outro projeto obedece a outra pessoa.
 *
 * - Agente das APIs do Google com Editor: https://docs.cloud.google.com/iam/docs/service-account-types
 * - Cloud Functions com o papel dele: https://docs.cloud.google.com/functions/docs/concepts/iam
 * - Pub/Sub com Criador de token: https://docs.cloud.google.com/pubsub/docs/create-push-subscription
 */
const EXPECTED_AGENT: ReadonlyMap<string, (projectNumber: string) => string> = new Map([
  ['roles/editor', (n) => `${n}@cloudservices.gserviceaccount.com`],
  ['roles/iam.serviceAccountTokenCreator', (n) => `service-${n}@gcp-sa-pubsub.iam.gserviceaccount.com`],
  ['roles/cloudfunctions.serviceAgent', (n) => `service-${n}@gcf-admin-robot.iam.gserviceaccount.com`],
]);

/**
 * Projetos do Google onde moram os agentes dos produtos. Serve só para calar um aviso: quem não está aqui é avisado
 * a mais, e nenhum achado é dispensado por esta lista.
 */
const AGENT_HOSTS = [
  'gcp-sa-[a-z0-9-]+',
  '[a-z0-9-]+\\.google\\.com',
  'cloudcomposer-accounts',
  'compute-system',
  'container-engine-robot',
  'containerregistry',
  'dataflow-service-producer-prod',
  'dataproc-accounts',
  'gcf-admin-robot',
  'serverless-robot-prod',
];
const AGENT = new RegExp(`^serviceAccount:service-(\\d+)@(?:${AGENT_HOSTS.join('|')})\\.iam\\.gserviceaccount\\.com$`);

/** Tem cara de agente que o Google criou neste projeto. */
export function isOwnAgent(member: string, { number }: ProjectIdentity): boolean {
  const [, owner] = AGENT.exec(member) ?? [];
  return owner !== undefined && (number === undefined || owner === number);
}

export function isPublic(member: string): boolean {
  return PUBLIC_MEMBERS.has(member);
}

export function isDefaultAccount(email: string): boolean {
  return DEFAULT_SERVICE_ACCOUNT.test(email);
}

export function memberType(member: string, role: string, project: ProjectIdentity): MemberType {
  if (isPublic(member)) return 'public';
  const [prefix, value] = splitMember(member);
  switch (prefix) {
    case 'user':
    case 'group':
    case 'domain':
      return prefix;
    case 'serviceAccount':
      if (isExpectedAgent(value, role, project)) return 'provider-managed';
      return isDefaultAccount(value) ? 'default-service-account' : 'service-account';
    case 'principalSet':
      return SERVICE_ACCOUNT_SET.test(value) ? 'service-account' : 'other';
    default:
      return 'other';
  }
}

function isExpectedAgent(email: string, role: string, { number }: ProjectIdentity): boolean {
  return number !== undefined && EXPECTED_AGENT.get(role)?.(number) === email;
}

function accountsOf(id: string, number: string): string[] {
  return [`@${id}.iam.gserviceaccount.com`, `${id}@appspot.gserviceaccount.com`, `${number}-compute@developer.gserviceaccount.com`];
}

/** De onde é a conta de serviço, quando dá para saber. */
export function reachOf(member: string, project: ProjectIdentity): Pick<AccessGrant, 'memberProject' | 'everyServiceAccount' | 'accountsOfProject'> {
  const [prefix, value] = splitMember(member);
  if (prefix === 'principalSet') {
    const [, level, id, type] = SERVICE_ACCOUNT_SET.exec(value) ?? [];
    // Sem saber o número do projeto ou o que há acima dele, pode ser este: melhor mostrar o risco do que calar.
    const includesThis =
      level === 'projects'
        ? project.number === undefined || id === project.number
        : project.parents === undefined || project.parents.includes(`${level}/${id}`);
    if (level === undefined) return {};
    if (type !== 'ServiceAccount' || !includesThis) return { memberProject: 'other' };
    // O conjunto de uma pasta ou da organização inclui contas de outros projetos, que não dá para listar.
    const isExact = level === 'projects' && project.number !== undefined;
    return { everyServiceAccount: true, ...(isExact ? { accountsOfProject: accountsOf(project.id, project.number) } : {}) };
  }
  if (prefix !== 'serviceAccount') return {};
  if (value.endsWith(`@${project.id}.iam.gserviceaccount.com`) || value === `${project.id}@appspot.gserviceaccount.com`) {
    return { memberProject: 'same' };
  }
  const [, number] = /^(\d+)-compute@developer\.gserviceaccount\.com$/.exec(value) ?? [];
  // Sem o número do projeto, não dá para saber de quem é a conta padrão.
  if (number !== undefined && project.number === undefined) return {};
  return { memberProject: number !== undefined && number === project.number ? 'same' : 'other' };
}

function splitMember(member: string): readonly [prefix: string, value: string] {
  const separator = member.indexOf(':');
  return [member.slice(0, separator), member.slice(separator + 1)];
}
