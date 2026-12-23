import { catalogFor } from '@sentinela/core';
import type { Command, Values } from './args.js';
import { readCommandLine, UsageError } from './args.js';
import { newTopicCommand, testAlertCommand } from './commands/alerts.js';
import { scanCommand } from './commands/scan.js';
import { watchCommand } from './commands/watch.js';
import { EXIT } from './exit.js';
import { messageOf } from './failure.js';
import { formatRules } from './format.js';
import { HELP } from './help.js';
import type { Host, Io } from './host.js';
import { nodeHost } from './host.js';
import { indentRest, safeIo } from './terminal.js';

export { EXIT } from './exit.js';

type Handler = (values: Values, io: Io, host: Host) => number | Promise<number>;

const COMMANDS: Readonly<Record<Command, Handler>> = {
  varrer: scanCommand,
  vigiar: watchCommand,
  regras: ({ aws = false }, io) => {
    io.out(formatRules(catalogFor(aws ? 'aws' : 'gcp')));
    return EXIT.ok;
  },
  'novo-topico': (_values, io) => newTopicCommand(io),
  'avisar-teste': testAlertCommand,
};

export async function run(argv: readonly string[], terminal: Io, host: Host = nodeHost()): Promise<number> {
  const io = safeIo(terminal);
  try {
    const { command, values } = readCommandLine(argv, host.env);
    if (command === undefined) {
      io.out(HELP);
      // Com mais opções, nada foi verificado: um pipeline não pode ler isso como "tudo certo".
      return values.ajuda === true && Object.keys(values).length === 1 ? EXIT.ok : EXIT.usage;
    }
    return await COMMANDS[command](values, io, host);
  } catch (error) {
    if (error instanceof UsageError) {
      io.err(`${error.message}\nVeja: npm run sentinela -- --ajuda\n`);
      return EXIT.usage;
    }
    io.err(`${indentRest(messageOf(error))}\n`);
    return EXIT.failure;
  }
}
