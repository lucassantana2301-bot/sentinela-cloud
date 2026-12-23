import { buildTestAlert, randomTopic } from '@sentinela/notify';
import type { Values } from '../args.js';
import { oneOf, UsageError } from '../args.js';
import { CHANNELS, createNotifier, deliverAlert } from '../channels.js';
import { EXIT } from '../exit.js';
import type { Host, Io } from '../host.js';

export async function testAlertCommand({ canal }: Values, io: Io, host: Host): Promise<number> {
  if (canal === undefined) throw new UsageError(`Informe --canal: ${CHANNELS.join(' ou ')}.`);
  const notifier = createNotifier(oneOf(canal, CHANNELS, '--canal'), host);
  if (!(await deliverAlert(notifier, buildTestAlert(), io))) return EXIT.undelivered;
  // O serviço confirma que recebeu, não que o celular mostrou.
  io.out(`O ${notifier.name} aceitou o aviso de teste. Ele deve aparecer no celular em segundos.\n`);
  return EXIT.ok;
}

export function newTopicCommand(io: Io): number {
  const topic = randomTopic();
  io.out(`Tópico sorteado: ${topic}

1. No celular, instale o aplicativo "ntfy" (gratuito, sem conta) e abra.
2. Toque em "+" e digite o tópico, igualzinho.
3. Neste computador, cole esta linha e aperte Enter. Ela fica esperando: cole o
   tópico e aperte Enter de novo. Nada aparece, e é assim mesmo.

   read -rs SENTINELA_NTFY_TOPICO && export SENTINELA_NTFY_TOPICO

   No PowerShell, use esta no lugar:
   $env:SENTINELA_NTFY_TOPICO = Read-Host "Cole o topico"

4. Mande um teste:

   npm run sentinela -- avisar-teste --canal ntfy

Desse jeito o tópico não fica no histórico do terminal.
O tópico funciona como senha: quem souber o nome lê os avisos. Não publique.
`);
  return EXIT.ok;
}
