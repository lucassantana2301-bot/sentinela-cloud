import { z } from 'zod';
import type { DeliveryOptions } from './deliver.js';
import { deliver } from './deliver.js';
import type { Alert, AlertUrgency, Notifier } from './index.js';
import { parseSettings, serverSchema } from './settings.js';
import { isValidTopic, isWeakTopic, randomTopic } from './topic.js';

const PUBLIC_SERVER = 'https://ntfy.sh';

/** Escala do ntfy, de 1 a 5: 3 é o padrão; 4 vibra por mais tempo e aparece por cima da tela. */
const PRIORITY: Readonly<Record<AlertUrgency, number>> = { alta: 4, normal: 3 };
/** O aplicativo mostra estes nomes como ícone ao lado do título. */
const TAG: Readonly<Record<AlertUrgency, string>> = { alta: 'rotating_light', normal: 'white_check_mark' };

export interface NtfySettings {
  /** Funciona como senha: quem souber o nome lê os avisos. */
  readonly topic: string | undefined;
  readonly server?: string | undefined;
  readonly token?: string | undefined;
}

const settingsSchema = z.object({
  topic: z
    .string({ error: () => `Falta o nome do tópico. ${suggestion()}` })
    .refine(isValidTopic, 'Use de 1 a 64 letras sem acento, números, "-" ou "_".')
    .refine((topic) => !isWeakTopic(topic), {
      error: () => `Fácil de adivinhar, e quem souber o nome lê os avisos. ${suggestion()}`,
    }),
  server: serverSchema.default(PUBLIC_SERVER),
  // Um caractere de controle aqui faria o fetch repetir o token inteiro na mensagem de erro.
  token: z.string().regex(/^[\x21-\x7e]{1,200}$/, 'Tem espaço ou caractere inválido. Copie o token de novo.').optional(),
});

const receiptSchema = z.object({ id: z.string().min(1), event: z.literal('message'), topic: z.string().optional() });

/** Recibo de outro tópico quer dizer que o aviso foi parar em outro lugar. */
function isReceiptFor(topic: string, body: unknown): boolean {
  const { data } = receiptSchema.safeParse(body);
  return data !== undefined && (data.topic === undefined || data.topic === topic);
}

export function createNtfyNotifier(settings: NtfySettings, options: DeliveryOptions = {}): Notifier {
  const { topic, server, token } = parseSettings(settingsSchema, settings);
  return {
    name: 'ntfy',
    send: (alert) =>
      deliver(
        {
          channel: 'ntfy',
          // Em JSON, o endereço é a raiz do servidor: o título em cabeçalho HTTP perderia os acentos.
          url: new URL('/', server),
          headers: token === undefined ? {} : { Authorization: `Bearer ${token}` },
          payload: message(topic, alert),
          isReceipt: (body) => isReceiptFor(topic, body),
          adviceFor,
        },
        options,
      ),
  };
}

function suggestion(): string {
  return `Use um sorteado, por exemplo: ${randomTopic()}`;
}

function message(topic: string, { title, body, urgency, icon }: Alert) {
  return { topic, title, message: body, priority: PRIORITY[urgency], tags: [icon === 'olhos' && urgency === 'normal' ? 'eyes' : TAG[urgency]] };
}

function adviceFor(status: number): string | undefined {
  if (status === 401 || status === 403) return 'Confira o token de acesso, ou use outro tópico: este pode estar reservado.';
  if (status === 404 || status === 405) return 'O endereço não parece ser de um servidor ntfy.';
  return undefined;
}
