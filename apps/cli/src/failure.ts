/** Rede fora do ar, conexão que caiu ou resposta que não veio a tempo. */
const NETWORK_CODE = /^(?:E(?:CONN\w+|HOST\w+|NET\w+|AI_AGAIN|NOTFOUND|TIMEDOUT|PIPE)|UND_ERR_\w+|TimeoutError|AbortError)$/;
/** O erro que interessa costuma vir embrulhado em outros. */
const MAX_CAUSES = 5;

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Só o código: a mensagem do sistema traz o caminho completo do arquivo, com o nome do usuário. */
export function codeOf(error: unknown): string {
  return error instanceof Error && 'code' in error ? String(error.code) : 'erro inesperado';
}

/**
 * Falha que costuma passar sozinha: rede, limite de uso ou problema no serviço da nuvem.
 * Credencial, permissão, projeto errado e o que não se reconhece ficam de fora.
 */
export function isTemporary(error: unknown): boolean {
  let current = error;
  for (let depth = 0; depth < MAX_CAUSES && typeof current === 'object' && current !== null; depth += 1) {
    const status = httpStatus(current);
    if (status !== undefined) return status === 408 || status === 429 || status >= 500;
    if (isNetworkFailure(current)) return true;
    current = 'cause' in current ? current.cause : undefined;
  }
  return false;
}

function httpStatus(error: object): number | undefined {
  if ('status' in error && typeof error.status === 'number') return error.status;
  if ('response' in error && typeof error.response === 'object' && error.response !== null) {
    return httpStatus(error.response);
  }
  return undefined;
}

function isNetworkFailure(error: object): boolean {
  const code = 'code' in error ? error.code : undefined;
  const name = 'name' in error ? error.name : undefined;
  return [code, name].some((label) => typeof label === 'string' && NETWORK_CODE.test(label));
}
