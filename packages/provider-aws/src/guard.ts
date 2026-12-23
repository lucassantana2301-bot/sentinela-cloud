import type { AwsService } from './operations.js';
import { operationsOf } from './operations.js';

/** O pedido HTTP como o SDK o entrega para sair pela rede. */
export interface OutgoingRequest {
  readonly protocol: string;
  readonly method: string;
  readonly hostname: string;
  readonly path: string;
  readonly query?: Readonly<Record<string, unknown>>;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: unknown;
}

/** O que o S3 mostra de um bucket pela opção no endereço. Sem uma delas, o pedido leria arquivo. */
const BUCKET_SETTINGS: ReadonlySet<string> = new Set(['publicAccessBlock', 'policyStatus', 'policy', 'acl', 'ownershipControls']);
const BUCKET_LIST_OPTIONS: ReadonlySet<string> = new Set(['max-buckets', 'continuation-token']);
/** Só repete o nome da operação. */
const LABEL = 'x-id';
/** O código de uma região, como sa-east-1. Aceitar qualquer palavra deixaria passar o bucket "sts" em sts.s3.amazonaws.com. */
const REGION = '[a-z]{2}(?:-[a-z]+)+-\\d{1,2}';

const TRAIL_TARGET = /^(?:[\w.]+\.)?CloudTrail_20131101\.(\w+)$/;

/**
 * A credencial da pessoa pode mais do que ler. Esta trava confere o pedido pronto, no último ponto antes da rede: vale
 * mesmo que um erro de programação, ou uma versão nova do SDK, peça outra coisa.
 */
export function assertRead(service: AwsService, request: OutgoingRequest): void {
  if (!isOfficialHost(service, request)) {
    throw new Error(`Consulta recusada: ${request.hostname} não é o endereço oficial do serviço ${service} da AWS. Confira se há um endereço próprio em AWS_ENDPOINT_URL ou no perfil.`);
  }
  if (!isRead(service, request)) {
    throw new Error(`Consulta recusada: ${request.method} em ${request.hostname} não é uma das leituras do Sentinela.`);
  }
}

/** Por onde o SDK troca o que a pessoa já tem por uma credencial. Nenhum lê nem muda a conta. */
const LOGINS: readonly { readonly host: RegExp; readonly accepts: (request: OutgoingRequest) => boolean }[] = [
  { host: new RegExp(`^sts(?:\\.${REGION})?\\.amazonaws\\.com$`), accepts: (request) => ['AssumeRole', 'AssumeRoleWithWebIdentity'].includes(formAction(request) ?? '') },
  { host: new RegExp(`^portal\\.sso\\.${REGION}\\.amazonaws\\.com$`), accepts: ({ method, path }) => method === 'GET' && path === '/federation/credentials' },
  { host: new RegExp(`^oidc\\.${REGION}\\.amazonaws\\.com$`), accepts: ({ method, path }) => method === 'POST' && path === '/token' },
  { host: new RegExp(`^${REGION}\\.signin\\.aws\\.amazon\\.com$`), accepts: ({ method, path }) => method === 'POST' && path === '/v1/token' },
];

/** A trava do login, separada da coleta: o que uma aceita, a outra recusa. */
export function assertLogin(request: OutgoingRequest): void {
  const { protocol, hostname, method } = request;
  if (protocol === 'https:' && LOGINS.some(({ host, accepts }) => host.test(hostname) && accepts(request))) return;
  throw new Error(`Login recusado: ${method} em ${hostname} não é uma das trocas de credencial que o Sentinela aceita.`);
}

function isOfficialHost(service: AwsService, { protocol, hostname }: OutgoingRequest): boolean {
  // O S3 põe o nome do bucket ou o número da conta na frente.
  const before = service === 's3' || service === 's3-control' ? '(?:[a-z0-9.-]+\\.)?' : '';
  return protocol === 'https:' && new RegExp(`^${before}${service}(?:\\.${REGION})?\\.amazonaws\\.com$`).test(hostname);
}

function isRead(service: AwsService, request: OutgoingRequest): boolean {
  switch (service) {
    case 'ec2':
    case 'iam':
    case 'rds':
    case 'sts':
      return isListed(service, formAction(request));
    case 'cloudtrail':
      return isListed(service, TRAIL_TARGET.exec(headerOf(request, 'x-amz-target') ?? '')?.[1]);
    case 's3':
      return isBucketRead(request);
    case 's3-control':
      return request.method === 'GET' && request.path === '/v20180820/configuration/publicAccessBlock' && optionsOf(request).length === 0;
  }
}

function isListed(service: AwsService, action: string | undefined): boolean {
  return action !== undefined && operationsOf(service).includes(action);
}

/** Uma ação só: com duas, não daria para saber qual o serviço obedece. */
function formAction({ method, path, query = {}, body }: OutgoingRequest): string | undefined {
  // A ação também poderia vir no endereço, e valeria no lugar da do corpo.
  if (Object.keys(query).length > 0) return undefined;
  if (method !== 'POST' || path !== '/' || typeof body !== 'string') return undefined;
  const actions = new URLSearchParams(body).getAll('Action');
  return actions.length === 1 ? actions[0] : undefined;
}

function isBucketRead(request: OutgoingRequest): boolean {
  if (request.method !== 'GET') return false;
  const options = optionsOf(request);
  const isInHost = !/^s3[.]/.test(request.hostname);
  const isBucketRoot = isInHost ? request.path === '/' : /^\/[a-z0-9.-]+\/?$/.test(request.path);
  if (isBucketRoot) return options.length === 1 && options.every((option) => BUCKET_SETTINGS.has(option));
  return !isInHost && request.path === '/' && options.every((option) => BUCKET_LIST_OPTIONS.has(option));
}

function optionsOf({ query = {} }: OutgoingRequest): string[] {
  return Object.keys(query).filter((name) => name !== LABEL);
}

function headerOf({ headers }: OutgoingRequest, name: string): string | undefined {
  return Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];
}
