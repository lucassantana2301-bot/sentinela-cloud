export interface ConfigIssue {
  readonly field: string;
  readonly message: string;
}

/** Diz qual campo foi recusado e por quê, nunca o valor: ele pode ser um segredo. */
export class NotifyConfigError extends Error {
  override readonly name = 'NotifyConfigError';

  constructor(readonly issues: readonly ConfigIssue[]) {
    super(issues.map(({ field, message }) => `${field}: ${message}`).join('\n'));
  }
}

export type DeliveryFailureReason =
  | 'network'
  | 'timeout'
  | 'rate-limited'
  | 'server-error'
  | 'rejected'
  | 'redirected'
  | 'unexpected-response'
  | 'cancelled';

/**
 * O aviso não chegou ao canal. Vem sem `cause` de propósito: o erro original do fetch
 * pode trazer a URL e os cabeçalhos, e no Telegram a URL contém o token.
 */
export class NotifyDeliveryError extends Error {
  override readonly name = 'NotifyDeliveryError';

  constructor(
    message: string,
    readonly reason: DeliveryFailureReason,
    readonly status?: number,
  ) {
    super(message);
  }
}
