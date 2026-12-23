import { z } from 'zod';
import type { DeliveryOptions } from './deliver.js';
import { deliver } from './deliver.js';
import type { Alert, Notifier } from './index.js';
import { parseSettings, serverSchema } from './settings.js';

export interface TelegramSettings {
  /** Quem tem o token controla o bot. Ele faz parte da URL, então a URL também é segredo. */
  readonly token: string | undefined;
  readonly chat: string | undefined;
  /** Só para servidor próprio da Bot API. */
  readonly server?: string | undefined;
}

const settingsSchema = z.object({
  token: z
    .string({ error: 'Falta o token do bot. O @BotFather entrega um quando você cria o bot.' })
    .regex(/^\d{5,20}:[A-Za-z0-9_-]{30,100}$/, 'Não parece um token de bot. Copie inteiro, do jeito que o @BotFather enviou.'),
  chat: z
    .string({ error: 'Falta o número da sua conversa com o bot.' })
    // Canal público (@nome) fica de fora: qualquer pessoa leria os avisos.
    .regex(/^-?\d{1,15}$/, 'Use o número da conversa, ex.: 123456789. Nome de canal público (@nome) não é aceito.')
    .transform(Number),
  server: serverSchema.default('https://api.telegram.org'),
});

const replySchema = z.object({
  ok: z.boolean(),
  parameters: z.object({ retry_after: z.number().nonnegative().optional() }).optional(),
});

export function createTelegramNotifier(settings: TelegramSettings, options: DeliveryOptions = {}): Notifier {
  const { token, chat, server } = parseSettings(settingsSchema, settings);
  return {
    name: 'Telegram',
    send: (alert) =>
      deliver(
        {
          channel: 'Telegram',
          url: new URL(`/bot${token}/sendMessage`, server),
          payload: message(chat, alert),
          isReceipt: (body) => replySchema.safeParse(body).data?.ok === true,
          retryAfterIn: (body) => replySchema.safeParse(body).data?.parameters?.retry_after,
          adviceFor,
        },
        options,
      ),
  };
}

function message(chat: number, { title, body, urgency }: Alert) {
  return {
    chat_id: chat,
    text: `${title}\n\n${body}`,
    // Negrito por posição, sem Markdown nem HTML: não há texto para escapar.
    entities: [{ type: 'bold', offset: 0, length: title.length }],
    disable_notification: urgency === 'normal',
  };
}

function adviceFor(status: number): string | undefined {
  if (status === 401 || status === 404) return 'Token recusado. Copie de novo no @BotFather.';
  if (status === 403) return 'Abra a conversa com o bot no celular e toque em Iniciar.';
  if (status === 400) return 'Confira o número da conversa e se você já tocou em Iniciar no bot.';
  return undefined;
}
