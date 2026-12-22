import { GoogleAuth } from 'google-auth-library';

/** Só o que a coleta precisa: isola a rede e permite testar sem conta na nuvem. */
export interface GcpClient {
  get(url: string): Promise<unknown>;
  /** Usado apenas em métodos de leitura que a API expõe como POST (getIamPolicy). */
  post(url: string, body: unknown): Promise<unknown>;
}

export class GcpAccessError extends Error {
  override readonly name = 'GcpAccessError';
}

const TIMEOUT_MS = 30_000;

/**
 * Usa as Application Default Credentials. O escopo cloud-platform é o único que a
 * Cloud Asset Inventory aceita; o limite de só leitura vem dos papéis de IAM.
 */
export function createGcpClient(): GcpClient {
  const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });

  async function request(method: 'GET' | 'POST', url: string, data?: unknown): Promise<unknown> {
    try {
      const client = await auth.getClient();
      const response = await client.request<unknown>({
        url,
        method,
        timeout: TIMEOUT_MS,
        retry: method === 'GET',
        ...(data === undefined ? {} : { data }),
      });
      return response.data;
    } catch (error) {
      throw explain(error, new URL(url).hostname);
    }
  }

  return {
    get: (url) => request('GET', url),
    post: (url, body) => request('POST', url, body),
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
    return 'Sem permissão. A conta precisa dos papéis roles/cloudasset.viewer e roles/iam.securityReviewer no projeto.';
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
