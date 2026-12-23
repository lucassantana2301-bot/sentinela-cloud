import { setTimeout as delay } from 'node:timers/promises';
import type { AwsClient } from '@sentinela/provider-aws';
import type { GcpClient } from '@sentinela/provider-gcp';
import { createGcpClient } from '@sentinela/provider-gcp';

export interface Io {
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}

/** O que a CLI pede ao mundo de fora. Os testes trocam por versões de mentira. */
export interface Host {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly now: () => Date;
  /** Termina antes se o sinal disparar. */
  readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly createClient: () => GcpClient;
  /** Sem ele, vale o cliente de verdade. */
  readonly createAwsClient?: (profile: string | undefined) => AwsClient;
  /** Passa a escutar o pedido de parada (Ctrl+C ou SIGTERM). Só quem fica rodando chama. */
  readonly stopSignal: () => AbortSignal;
  /** Dispara quando quem lia a tela saiu, como em "| head". Encerra o vigia sem cortar um aviso em andamento. */
  readonly outputClosed?: AbortSignal;
  /** Chama de volta depois do tempo, e devolve como desistir. Sem ele, vale o relógio do Node. */
  readonly startTimer?: (ms: number, onExpire: () => void) => () => void;
}

const STOP_SIGNALS = ['SIGINT', 'SIGTERM'] as const;
/** O npm repassa o Ctrl+C que o terminal já entregou: repetido dentro deste tempo, é o mesmo pedido. */
const SAME_REQUEST_MS = 1_000;

export function nodeHost(stop: AbortController = new AbortController()): Host {
  return {
    env: process.env,
    now: () => new Date(),
    sleep: async (ms, signal) => {
      // A única rejeição possível é a do próprio sinal, que quem chama confere em seguida.
      await delay(ms, undefined, { signal }).catch(() => undefined);
    },
    createClient: createGcpClient,
    stopSignal: () => {
      const onSignal = (): void => {
        stop.abort();
        // Quem insiste depois disso quer sair na hora: volta a valer o jeito padrão do terminal.
        setTimeout(() => {
          for (const name of STOP_SIGNALS) process.off(name, onSignal);
        }, SAME_REQUEST_MS).unref();
      };
      for (const name of STOP_SIGNALS) process.on(name, onSignal);
      return stop.signal;
    },
  };
}
