export type { AlertOptions, Flapping, Issues } from './alerts.js';
export {
  asDemo,
  asLate,
  buildAlert,
  buildBlindAlert,
  buildCatchUpAlert,
  buildFailedScanAlert,
  buildFlappingAlert,
  buildSightAlert,
  buildStartAlert,
  buildStoppedAlert,
  buildTestAlert,
  gapsIn,
  isUnrated,
  newGaps,
  UNRATED_ACCESS,
} from './alerts.js';
export type { DeliveryOptions } from './deliver.js';
export { formatDuration } from './duration.js';
export type { ConfigIssue, DeliveryFailureReason } from './errors.js';
export { NotifyConfigError, NotifyDeliveryError } from './errors.js';
export type { NtfySettings } from './ntfy.js';
export { createNtfyNotifier } from './ntfy.js';
export type { TelegramSettings } from './telegram.js';
export { createTelegramNotifier } from './telegram.js';
export { randomTopic } from './topic.js';

export type AlertUrgency = 'alta' | 'normal';

/** Aviso já pronto para o celular. Não carrega nome de projeto, recurso, IP nem pessoa. */
export interface Alert {
  readonly title: string;
  readonly body: string;
  readonly urgency: AlertUrgency;
  /** Troca o ícone de "certo" da urgência normal quando a notícia não é boa nem ruim. */
  readonly icon?: 'olhos';
}

export interface Notifier {
  /** Nome do canal para mensagens de tela, ex.: "ntfy". */
  readonly name: string;
  readonly send: (alert: Alert) => Promise<void>;
}
