import type { Alert, DeliveryOptions, Notifier } from '@sentinela/notify';
import {
  createNtfyNotifier,
  createTelegramNotifier,
  NotifyConfigError,
  NotifyDeliveryError,
} from '@sentinela/notify';
import { UsageError } from './args.js';
import type { Host, Io } from './host.js';

export const CHANNELS = ['ntfy', 'telegram'] as const;
export type Channel = (typeof CHANNELS)[number];

const NTFY = {
  topic: 'SENTINELA_NTFY_TOPICO',
  server: 'SENTINELA_NTFY_SERVIDOR',
  token: 'SENTINELA_NTFY_TOKEN',
} as const;

const TELEGRAM = {
  token: 'SENTINELA_TELEGRAM_TOKEN',
  chat: 'SENTINELA_TELEGRAM_CHAT',
} as const;

/** Monta o canal com as variáveis de ambiente. O sinal, se houver, interrompe um envio em andamento. */
export function createNotifier(channel: Channel, host: Host, signal?: AbortSignal): Notifier {
  const read = (name: string): string | undefined => readVariable(host, name);
  const optional = (name: string): string | undefined => readOptional(host, name);
  const options: DeliveryOptions = { sleep: host.sleep, ...(signal === undefined ? {} : { signal }) };
  switch (channel) {
    case 'ntfy':
      return configured(NTFY, () =>
        createNtfyNotifier({ topic: read(NTFY.topic), server: optional(NTFY.server), token: optional(NTFY.token) }, options),
      );
    case 'telegram':
      return configured(TELEGRAM, () =>
        createTelegramNotifier({ token: read(TELEGRAM.token), chat: read(TELEGRAM.chat) }, options),
      );
  }
}

/** O que identifica o celular de destino. Trocar o token do bot não muda a conversa; trocar o bot, sim. */
export function destinationOf(channel: Channel, host: Host): readonly string[] {
  const read = (name: string): string => readVariable(host, name) ?? '';
  return channel === 'ntfy' ? [read(NTFY.server), read(NTFY.topic)] : [read(TELEGRAM.token).split(':', 1)[0] ?? '', read(TELEGRAM.chat)];
}

/** Envia sem derrubar o comando: a falha vai para a tela e o resultado diz se chegou. */
export async function deliverAlert(notifier: Notifier, alert: Alert, io: Io): Promise<boolean> {
  try {
    await notifier.send(alert);
    return true;
  } catch (error) {
    // Só a mensagem preparada pelo canal é garantida sem segredo.
    const reason = error instanceof NotifyDeliveryError ? error.message : 'erro inesperado no envio.';
    io.err(`Aviso não entregue: ${reason}\n`);
    return false;
  }
}

/** Configuração errada é erro de uso, com o nome da variável que a pessoa precisa corrigir. */
function configured(variables: Readonly<Record<string, string>>, create: () => Notifier): Notifier {
  try {
    return create();
  } catch (error) {
    if (!(error instanceof NotifyConfigError)) throw error;
    const lines = error.issues.map(({ field, message }) => `Variável de ambiente ${variables[field] ?? field}: ${message}`);
    throw new UsageError(lines.join('\n'));
  }
}

/** Vazia de propósito ou por engano? Seguir com o padrão mandaria ao servidor público o token do servidor próprio. */
function readOptional(host: Host, name: string): string | undefined {
  const value = readVariable(host, name);
  if (value === undefined && host.env[name] !== undefined) {
    throw new UsageError(`A variável de ambiente ${name} está vazia. Preencha, ou apague a variável se não precisa dela.`);
  }
  return value;
}

/** Variável vazia conta como ausente, e colar costuma trazer um espaço junto. */
function readVariable({ env }: Host, name: string): string | undefined {
  const value = env[name]?.trim();
  return value === '' ? undefined : value;
}
