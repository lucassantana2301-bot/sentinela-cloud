import type { Host } from './host.js';
import { formatDuration } from './duration.js';

/** Um projeto grande leva poucos minutos. Um login travado nunca termina, e sem prazo o vigia ficaria mudo. */
export const SCAN_LIMIT_MS = 10 * 60_000;

export class ScanTimeoutError extends Error {
  /** O nome que `isTemporary` reconhece como falha que pode passar. */
  override readonly name = 'TimeoutError';

  constructor(login: string) {
    super(`A varredura passou de ${formatDuration(SCAN_LIMIT_MS)} sem terminar. Confira a internet e o login ${login}.`);
  }
}

/** Ao terminar, por prazo ou por erro, o sinal encerra as consultas que ainda estiverem em andamento. */
export async function withDeadline<T>(
  work: (signal: AbortSignal) => Promise<T>,
  { startTimer = nodeTimer }: Pick<Host, 'startTimer'>,
  login = 'do Google Cloud',
): Promise<T> {
  const over = new AbortController();
  let cancel = (): void => undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    cancel = startTimer(SCAN_LIMIT_MS, () => {
      reject(new ScanTimeoutError(login));
    });
  });
  try {
    return await Promise.race([work(over.signal), expired]);
  } finally {
    cancel();
    over.abort();
  }
}

function nodeTimer(ms: number, onExpire: () => void): () => void {
  const timer = setTimeout(onExpire, ms);
  return () => {
    clearTimeout(timer);
  };
}
