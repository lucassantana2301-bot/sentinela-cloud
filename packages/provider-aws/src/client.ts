import type { AwsOperation } from './operations.js';
import { OPERATIONS } from './operations.js';

export interface ReadOptions {
  readonly region: string;
  /** Desiste da consulta em andamento. */
  readonly signal?: AbortSignal;
}

/** Só o que a coleta precisa: isola a rede e permite testar sem conta na nuvem. */
export interface AwsClient {
  read(operation: AwsOperation, input: Readonly<Record<string, unknown>>, options: ReadOptions): Promise<unknown>;
}

interface Failure {
  /** O nome que a AWS dá ao erro, como "NoSuchBucketPolicy". */
  readonly code: string;
  readonly status: number | undefined;
  readonly kind: 'credential' | 'denied' | 'other';
}

export class AwsAccessError extends Error {
  override readonly name = 'AwsAccessError';
  readonly code: string;
  /** Diz a quem espera se a falha costuma passar sozinha. */
  readonly status: number | undefined;
  readonly kind: Failure['kind'];
  /** A própria política do recurso nega a leitura, a esta e a outras pessoas. */
  readonly deniedByResource: boolean;

  constructor(message: string, { code, status, kind }: Failure, deniedByResource: boolean) {
    super(message);
    this.code = code;
    this.status = status;
    this.kind = kind;
    this.deniedByResource = deniedByResource;
  }
}

/** Lê com a cadeia padrão de credenciais da AWS. O SDK só é carregado na primeira consulta: quem usa o Google Cloud não espera por ele. */
export function createAwsClient({ profile }: { readonly profile?: string } = {}): AwsClient {
  const sdk = import('./sdk.js').then(({ createSdkClient }) => createSdkClient(profile === undefined ? {} : { profile }));
  // Quem espera é a consulta; sem isto, uma falha ao carregar derrubaria o processo antes dela.
  sdk.catch(() => undefined);
  return { read: async (operation, input, options) => (await sdk).read(operation, input, options) };
}

const CREDENTIAL_CODE =
  /^(?:ExpiredToken|RequestExpired|InvalidClientTokenId|InvalidAccessKeyId|InvalidToken|UnrecognizedClient|SignatureDoesNotMatch|InvalidSignature|IncompleteSignature|MissingAuthenticationToken|AuthFailure|TokenRefreshRequired|CredentialsProviderError|TokenProviderError|ProviderError|OptInRequired|AssumeRoleDenied)/;
const DENIED_CODE = /^(?:AccessDenied|UnauthorizedOperation|Unauthorized|AuthorizationError|AllAccessDisabled)/;
const THROTTLED_CODE = /Throttl|TooManyRequests|RequestLimitExceeded|SlowDown/;

const AUDIT_POLICY = 'arn:aws:iam::aws:policy/SecurityAudit';

export function explain(error: unknown, operation: AwsOperation, region: string): AwsAccessError {
  const original = error instanceof Error ? error.message : String(error);
  const failure = failureOf(error);
  const { permission } = OPERATIONS[operation];
  if (failure.kind === 'credential') return new AwsAccessError(credentialHint(failure.code, original), failure, false);
  const detail = `Detalhe: ${withoutSecrets(original)}`;
  if (failure.kind === 'other') {
    return new AwsAccessError(`Falha ao consultar ${permission} em ${region} (${failure.code}).\n${detail}`, failure, false);
  }
  const hint = /service control policy/i.test(original)
    ? `A organização bloqueia ${permission} em ${region}. Se for só esta região, escolha as outras com --regiao: a que ficar de fora aparece como não verificada.`
    : `Sem permissão para ${permission}. A credencial precisa da política gerenciada SecurityAudit (${AUDIT_POLICY}), que só lê configuração.`;
  return new AwsAccessError(`${hint}\n${detail}`, failure, /explicit deny in a resource-based policy/i.test(original));
}

/**
 * Sem repetir o erro original: o de assinatura traz o pedido assinado, que pode levar o token da sessão, e o de
 * `credential_process` traz o comando do perfil inteiro.
 */
function credentialHint(code: string, original: string): string {
  if (code.startsWith('OptInRequired')) return 'Esta conta da AWS ainda não terminou o cadastro, ou não pode usar o serviço. Entre no console e confira.';
  if (code === 'AssumeRoleDenied') {
    return 'A AWS não deixou assumir o papel do perfil. Confira role_arn no perfil e quem a relação de confiança do papel aceita.';
  }
  if (/^(?:AuthFailure|SignatureDoesNotMatch|InvalidSignature|IncompleteSignature|InvalidClientTokenId|InvalidAccessKeyId|UnrecognizedClient|MissingAuth)/.test(code)) {
    return `A AWS recusou a credencial (${code}). Confira o relógio do computador e o perfil usado, e entre de novo.`;
  }
  if (/^(?:ExpiredToken|RequestExpired|InvalidToken|TokenRefresh)/.test(code) || /expired/i.test(original)) {
    return 'Credencial vencida. Entre de novo, por exemplo com: aws sso login';
  }
  if (/MFA|mfa_serial/.test(original)) {
    return 'O perfil pede o código da segunda etapa (MFA), e o Sentinela não pergunta. Use o AWS IAM Identity Center (aws configure sso) ou o CloudShell da AWS.';
  }
  return 'Nenhuma credencial da AWS encontrada. Rode: aws configure sso. Se você já tem um perfil, use --perfil NOME.';
}

function failureOf(error: unknown): Failure {
  const { name = 'erro', $metadata }: { name?: string; $metadata?: { httpStatusCode?: number } } =
    typeof error === 'object' && error !== null ? error : {};
  const status = THROTTLED_CODE.test(name) ? 429 : $metadata?.httpStatusCode;
  const kind = CREDENTIAL_CODE.test(name) ? 'credential' : DENIED_CODE.test(name) || status === 403 ? 'denied' : 'other';
  return { code: /^[\w.]{1,80}$/.test(name) ? name : 'erro', status, kind };
}

/** Sequência comprida sem espaço: a mensagem cifrada do EC2, uma assinatura ou um token. Nome de recurso é mais curto. */
const LONG_BLOB = /[\w+/=%-]{100,}/g;
const TOKEN_HEADER = /(x-amz-security-token|authorization|signature)\s*[:=]\s*\S+/gi;

function withoutSecrets(message: string): string {
  return message.replace(TOKEN_HEADER, '$1: [oculto]').replace(LONG_BLOB, '[oculto]').slice(0, 600);
}
