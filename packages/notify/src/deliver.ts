import { setTimeout as delay } from 'node:timers/promises';
import type { DeliveryFailureReason } from './errors.js';
import { NotifyDeliveryError } from './errors.js';

const TIMEOUT_MS = 10_000;
const MAX_ATTEMPTS = 3;
const FIRST_BACKOFF_MS = 1_000;
/** Se o serviço pede mais do que isto, desiste: insistir antes da hora só prolonga o bloqueio. */
const MAX_RETRY_AFTER_MS = 30_000;
/** O recibo tem poucas linhas. Conta já descomprimido: 4 MB podem virar gigabytes na memória. */
const MAX_REPLY_BYTES = 64 * 1024;

export interface DeliveryOptions {
  readonly timeoutMs?: number;
  /** Interrompe o envio, inclusive a espera entre tentativas. */
  readonly signal?: AbortSignal;
  /** Espera entre tentativas. Deve terminar antes se o sinal disparar. */
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export interface Delivery {
  readonly channel: string;
  /** Pode conter segredo: nunca entra em mensagem de erro. */
  readonly url: URL;
  readonly headers?: Readonly<Record<string, string>>;
  readonly payload: unknown;
  /** Confere se a resposta é mesmo do serviço: uma página de login de Wi-Fi também devolve 200. */
  readonly isReceipt: (body: unknown) => boolean;
  /** O que a pessoa deve conferir quando o serviço recusa com este status. */
  readonly adviceFor: (status: number) => string | undefined;
  /** Espera pedida no corpo da resposta, em segundos, para quem não usa só o cabeçalho Retry-After. */
  readonly retryAfterIn?: (body: unknown) => number | undefined;
}

interface Failure {
  readonly error: NotifyDeliveryError;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;
}

/** Envia e só volta quando o serviço confirma. Repete apenas o que pode passar sozinho. */
export async function deliver(delivery: Delivery, options: DeliveryOptions = {}): Promise<void> {
  const sleep = options.sleep ?? waitUnlessAborted;
  for (let attempt = 1; ; attempt += 1) {
    const failure = await post(delivery, options);
    if (failure === undefined) return;
    const pause = attempt < MAX_ATTEMPTS ? pauseBeforeRetry(failure, attempt) : undefined;
    if (pause === undefined) throw failure.error;
    await sleep(pause, options.signal);
  }
}

function pauseBeforeRetry({ retryable, retryAfterMs = 0 }: Failure, attempt: number): number | undefined {
  if (!retryable || retryAfterMs > MAX_RETRY_AFTER_MS) return undefined;
  return Math.max(retryAfterMs, FIRST_BACKOFF_MS * 2 ** (attempt - 1));
}

async function post(delivery: Delivery, options: DeliveryOptions): Promise<Failure | undefined> {
  const timeout = AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS);
  try {
    const response = await fetch(delivery.url, {
      method: 'POST',
      headers: { ...delivery.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(delivery.payload),
      // Seguir um redirecionamento levaria o aviso e o token para outro endereço.
      redirect: 'manual',
      signal: options.signal === undefined ? timeout : AbortSignal.any([timeout, options.signal]),
    });
    return judge(delivery, response, parseJson(await readReply(response)));
  } catch (error) {
    if (options.signal?.aborted === true) return failure('Envio interrompido.', 'cancelled');
    return networkFailure(delivery.channel, error);
  }
}

function judge(delivery: Delivery, response: Response, body: unknown): Failure | undefined {
  const { channel, isReceipt, adviceFor } = delivery;
  const { ok, status } = response;
  if (ok) {
    return isReceipt(body)
      ? undefined
      : failure(`A resposta não veio do ${channel}. Confira o endereço e se a rede pede login.`, 'unexpected-response', { status });
  }
  if (status === 429 || status >= 500) {
    const retryAfterMs = retryAfter(response.headers.get('retry-after')) ?? secondsToMs(delivery.retryAfterIn?.(body));
    return status === 429
      ? failure(`O ${channel} recusou por excesso de envios.${waitHint(retryAfterMs)}`, 'rate-limited', { status, retryAfterMs, retryable: true })
      : failure(`O ${channel} está com problema (HTTP ${status}).`, 'server-error', { status, retryAfterMs, retryable: true });
  }
  if (status >= 300 && status < 400) {
    return failure(`O ${channel} mandou para outro endereço (HTTP ${status}). Configure o endereço final.`, 'redirected', { status });
  }
  return failure(`O ${channel} recusou o aviso (HTTP ${status}). ${adviceFor(status) ?? ''}`.trimEnd(), 'rejected', { status });
}

function networkFailure(channel: string, error: unknown): Failure {
  if (error instanceof Error && error.name === 'TimeoutError') {
    return failure(`O ${channel} não respondeu a tempo.`, 'timeout', { retryable: true });
  }
  const code = networkCode(error);
  const suffix = code === undefined ? '' : ` (${code})`;
  return failure(`Não consegui falar com o ${channel}${suffix}. Confira a internet deste computador.`, 'network', { retryable: true });
}

/** Do erro original só passa o código, ex.: ECONNREFUSED. O texto poderia trazer a URL. */
function networkCode(error: unknown): string | undefined {
  const cause = error instanceof Error ? error.cause : undefined;
  if (typeof cause !== 'object' || cause === null || !('code' in cause)) return undefined;
  return typeof cause.code === 'string' && /^[A-Z0-9_]{2,60}$/.test(cause.code) ? cause.code : undefined;
}

function failure(
  message: string,
  reason: DeliveryFailureReason,
  { status, retryAfterMs, retryable = false }: { status?: number; retryAfterMs?: number | undefined; retryable?: boolean } = {},
): Failure {
  return {
    error: new NotifyDeliveryError(message, reason, status),
    retryable,
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
  };
}

/** Resposta grande demais volta como nada: o serviço de verdade nunca manda isso. */
async function readReply({ body }: Response): Promise<string | undefined> {
  if (body === null) return undefined;
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Sair do laço também encerra a conexão.
  for await (const chunk of body as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > MAX_REPLY_BYTES) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseJson(text: string | undefined): unknown {
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    // Não ser JSON já diz o que importa: a resposta não é do serviço.
    return undefined;
  }
}

/** O cabeçalho vem em segundos ou como data. */
function retryAfter(header: string | null): number | undefined {
  if (header === null) return undefined;
  if (/^\d{1,9}$/.test(header.trim())) return secondsToMs(Number(header));
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

function secondsToMs(seconds: number | undefined): number | undefined {
  return seconds === undefined ? undefined : seconds * 1_000;
}

function waitHint(retryAfterMs: number | undefined): string {
  return retryAfterMs === undefined ? '' : ` Ele pede para esperar ${Math.ceil(retryAfterMs / 1_000)} s.`;
}

async function waitUnlessAborted(ms: number, signal?: AbortSignal): Promise<void> {
  // A única rejeição possível é a do próprio sinal, e a tentativa seguinte já o confere.
  await delay(ms, undefined, { signal }).catch(() => undefined);
}
