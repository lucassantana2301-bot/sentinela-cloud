import { parseArgs } from 'node:util';
import type { Host } from './host.js';

/** Erro de quem digitou o comando: vira mensagem com indicação da ajuda, sem falar em falha. */
export class UsageError extends Error {
  override readonly name = 'UsageError';
}

const OPTIONS = {
  projeto: { type: 'string' },
  demo: { type: 'boolean' },
  aws: { type: 'boolean' },
  perfil: { type: 'string' },
  regiao: { type: 'string' },
  formato: { type: 'string' },
  saida: { type: 'string' },
  'falhar-em': { type: 'string' },
  avisar: { type: 'string' },
  anterior: { type: 'string' },
  intervalo: { type: 'string' },
  canal: { type: 'string' },
  ajuda: { type: 'boolean', short: 'h' },
} as const;

type OptionName = keyof typeof OPTIONS;

/** Opção ignorada em silêncio enganaria: a pessoa acharia que foi atendida. */
const ACCEPTED = {
  varrer: ['projeto', 'demo', 'aws', 'perfil', 'regiao', 'formato', 'saida', 'falhar-em', 'avisar', 'anterior'],
  vigiar: ['projeto', 'demo', 'intervalo', 'avisar'],
  // Fora --aws, sem efeito desde a versão 1; recusar agora quebraria quem já usa assim.
  regras: ['projeto', 'demo', 'aws', 'formato', 'saida', 'falhar-em'],
  'novo-topico': [],
  'avisar-teste': ['canal'],
} as const satisfies Record<string, readonly OptionName[]>;

export type Command = keyof typeof ACCEPTED;

const ENV_ONLY: Readonly<Record<string, string>> = {
  topico: 'SENTINELA_NTFY_TOPICO',
  servidor: 'SENTINELA_NTFY_SERVIDOR',
  token: 'SENTINELA_NTFY_TOKEN ou SENTINELA_TELEGRAM_TOKEN',
  chat: 'SENTINELA_TELEGRAM_CHAT',
  'ntfy-topico': 'SENTINELA_NTFY_TOPICO',
  'ntfy-servidor': 'SENTINELA_NTFY_SERVIDOR',
  'ntfy-token': 'SENTINELA_NTFY_TOKEN',
  'telegram-token': 'SENTINELA_TELEGRAM_TOKEN',
  'telegram-chat': 'SENTINELA_TELEGRAM_CHAT',
};

export type Values = ReturnType<typeof parse>['values'];

export interface CommandLine {
  /** Ausente quando a pessoa pediu ajuda ou não digitou comando nenhum. */
  readonly command: Command | undefined;
  readonly values: Values;
}

export function readCommandLine(argv: readonly string[], env: Host['env']): CommandLine {
  refuseSecrets(argv);
  refuseSwallowed(env);
  const { values, positionals, tokens } = parse(argv);
  refuseRepeated(tokens);
  const [command, ...extra] = positionals;
  if (values.ajuda === true || command === undefined) return { command: undefined, values };
  // Sem repetir o que veio: pode ser um segredo colado no lugar errado.
  if (!isCommand(command)) throw new UsageError(`Comando desconhecido. Use um destes: ${Object.keys(ACCEPTED).join(', ')}.`);
  if (extra.length > 0) throw new UsageError(`Há argumento a mais depois de "${command}".`);
  refuseMisplaced(command, values);
  return { command, values };
}

export function oneOf<T extends string>(value: string, allowed: readonly T[], flag: string): T {
  const found = allowed.find((option) => option === value);
  if (found === undefined) throw new UsageError(`${flag} aceita: ${allowed.join(', ')}.`);
  return found;
}

function parse(argv: readonly string[]) {
  try {
    return parseArgs({ args: [...argv], allowPositionals: true, options: OPTIONS, tokens: true });
  } catch (error) {
    throw new UsageError(translate(error, argv.find(isCommand)));
  }
}

/** O Node explica em inglês, e repete o que a pessoa digitou. Só o nome de uma opção nossa volta para a tela. */
function translate(error: unknown, command: Command | undefined): string {
  const { message = '', code = undefined }: { message?: string; code?: unknown } = error instanceof Error ? error : {};
  if (code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') {
    const accepted = command === undefined ? [] : ACCEPTED[command].map((name) => `--${name}`);
    return accepted.length === 0 ? 'Opção desconhecida.' : `Opção desconhecida. Em "${command}" valem: ${accepted.join(', ')}.`;
  }
  const option = /--([\w-]+)/.exec(message)?.[1] ?? '';
  return Object.hasOwn(OPTIONS, option) ? `Valor faltando ou sobrando em --${option}.` : 'Não entendi as opções.';
}

/** Na linha de comando, o segredo ficaria no histórico do terminal e na lista de processos. */
function refuseSecrets(argv: readonly string[]): void {
  for (const argument of argv) {
    const flag = /^--?([a-z-]+)/.exec(argument)?.[1] ?? '';
    const variable = Object.hasOwn(ENV_ONLY, flag) ? ENV_ONLY[flag] : undefined;
    if (variable !== undefined) {
      throw new UsageError(`--${flag} não é aceito: o valor ficaria no histórico do terminal. Use a variável de ambiente ${variable}.`);
    }
  }
}

/** Sem o "--" no lugar certo, o npm fica com a opção: um --falhar-em perdido deixaria o pipeline verde com perigo aberto. */
function refuseSwallowed(env: Host['env']): void {
  const swallowed = Object.keys(OPTIONS).find((name) => env[`npm_config_${name.replaceAll('-', '_')}`] !== undefined);
  if (swallowed === undefined) return;
  throw new UsageError(`O npm ficou com --${swallowed}, e o Sentinela não a recebeu. Ponha "--" antes do comando: npm run sentinela -- COMANDO [opções]`);
}

/** Só a última valeria, em silêncio. */
function refuseRepeated(tokens: ReturnType<typeof parse>['tokens']): void {
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== 'option') continue;
    if (seen.has(token.name)) throw new UsageError(`--${token.name} veio mais de uma vez. Deixe só uma.`);
    seen.add(token.name);
  }
}

function refuseMisplaced(command: Command, values: Values): void {
  const accepted: readonly string[] = ACCEPTED[command];
  const misplaced = Object.keys(values).find((name) => !accepted.includes(name));
  if (misplaced !== undefined) throw new UsageError(`--${misplaced} não vale para "${command}".`);
}

function isCommand(value: string): value is Command {
  return Object.hasOwn(ACCEPTED, value);
}
