import process from 'node:process';

/**
 * Abre o Next com a telemetria desligada. A forma `VARIAVEL=1 comando` não funciona no Windows,
 * e `next telemetry disable` mudaria a configuração da pessoa, não só a deste projeto.
 */
process.env.NEXT_TELEMETRY_DISABLED = '1';
await import('next/dist/bin/next');
