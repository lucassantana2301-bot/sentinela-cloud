import { GoogleAuth } from 'google-auth-library';

/** Só o que a coleta precisa: isola a rede e permite testar sem conta na nuvem. */
export interface GcpClient {
  /** O sinal desiste da consulta em andamento. */
  get(url: string, signal?: AbortSignal): Promise<unknown>;
  /** Usado apenas em métodos de leitura que a API expõe como POST (getIamPolicy). */
  post(url: string, body: unknown, signal?: AbortSignal): Promise<unknown>;
}

export class GcpAccessError extends Error {
  override readonly name = 'GcpAccessError';
}

/** As duas únicas consultas do Sentinela. As duas só leem; a política é lida por POST porque a API é assim. */
const READS = {
  GET: { origin: 'https://cloudasset.googleapis.com', path: /^\/v1\/projects\/[^/]+\/assets$/ },
  POST: { origin: 'https://cloudresourcemanager.googleapis.com', path: /^\/v3\/projects\/[^/:]+:getIamPolicy$/ },
} as const;

/** A credencial da pessoa pode mais do que ler. Esta trava vale mesmo que um erro de programação peça outra coisa. */
function assertRead(method: 'GET' | 'POST', url: string): void {
  const { origin, pathname } = new URL(url);
  const read = READS[method];
  if (origin !== read.origin || !read.path.test(pathname)) {
    throw new Error(`Consulta recusada: ${method} ${origin}${pathname} não é uma das leituras do Sentinela.`);
  }
}

const TIMEOUT_MS = 30_000;

/**
 * Usa as Application Default Credentials. O escopo cloud-platform serve para as
 * duas APIs consultadas; o limite de só leitura vem dos papéis de IAM.
 */
export function createGcpClient(): GcpClient {
  const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });

  async function request(method: 'GET' | 'POST', url: string, signal?: AbortSignal, data?: unknown): Promise<unknown> {
    assertRead(method, url);
    try {
      const client = await auth.getClient();
      // O login pode ter demorado além do prazo.
      signal?.throwIfAborted();
      const response = await client.request<unknown>({
        url,
        method,
        timeout: TIMEOUT_MS,
        retry: method === 'GET',
        ...(signal === undefined ? {} : { signal }),
        ...(data === undefined ? {} : { data }),
      });
      return response.data;
    } catch (error) {
      throw explain(error, new URL(url).hostname);
    }
  }

  return {
    get: (url, signal) => request('GET', url, signal),
    post: (url, body, signal) => request('POST', url, signal, body),
  };
}

export function explain(error: unknown, host: string): GcpAccessError {
  const status = httpStatus(error);
  const original = error instanceof Error ? error.message : String(error);
  const hint = hintFor(status, original, host);
  return new GcpAccessError(hint === undefined ? `Falha ao consultar ${host}: ${original}` : `${hint}\nDetalhe: ${original}`, {
    cause: error,
  });
}

function hintFor(status: number | undefined, message: string, host: string): string | undefined {
  if (/could not load the default credentials/i.test(message)) {
    return 'Nenhuma credencial encontrada. Rode: gcloud auth application-default login';
  }
  if (/invalid_grant|invalid_rapt/i.test(message) || status === 401) {
    return 'Credencial expirada ou inválida. Rode de novo: gcloud auth application-default login';
  }
  if (status === 403 && /has not been used|is disabled|SERVICE_DISABLED/i.test(message)) {
    return `A API ${host} está desativada. Rode: gcloud services enable ${host}`;
  }
  if (status === 403 && /quota project/i.test(message)) {
    return 'Falta o projeto de cota. Rode: gcloud auth application-default set-quota-project SEU_PROJETO';
  }
  if (status === 403) {
    return 'Sem permissão. A conta precisa destes papéis no projeto: roles/cloudasset.viewer, roles/iam.securityReviewer e roles/serviceusage.serviceUsageConsumer.';
  }
  if (status === 404) return 'Projeto não encontrado. Confira o ID (não é o nome de exibição).';
  return undefined;
}

function httpStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  if ('status' in error && typeof error.status === 'number') return error.status;
  if ('response' in error && typeof error.response === 'object' && error.response !== null) {
    const { response } = error;
    if ('status' in response && typeof response.status === 'number') return response.status;
  }
  return undefined;
}
