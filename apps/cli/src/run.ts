import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import type { ScanResult, Severity } from '@sentinela/core';
import { atOrAbove, evaluate, RULES, SEVERITIES, toNdjson } from '@sentinela/core';
import {
  collectGcpInventory,
  createDemoClient,
  createGcpClient,
  DEMO_PROJECT_ID,
  isValidProjectId,
} from '@sentinela/provider-gcp';
import { formatReport, formatRules } from './format.js';

export const EXIT = { ok: 0, findings: 1, usage: 2, failure: 3 } as const;

const FORMATS = ['texto', 'json', 'ndjson'] as const;
type Format = (typeof FORMATS)[number];

const HELP = `Sentinela Cloud: scanner de segurança em nuvem (somente leitura)

Uso:
  sentinela varrer --projeto ID [opções]
  sentinela varrer --demo [opções]
  sentinela regras

Opções:
  --projeto ID         projeto do Google Cloud a verificar
  --demo               usa dados fictícios, sem conta na nuvem
  --formato FORMATO    texto (padrão), json ou ndjson (para o BigQuery)
  --saida ARQUIVO      grava em arquivo, legível só pelo seu usuário
  --falhar-em NÍVEL    sai com código 1 se houver achado critica, alta, media ou baixa (ou pior)
  --ajuda              mostra esta mensagem

Códigos de saída: 0 ok · 1 achados no nível de --falhar-em · 2 uso incorreto · 3 falha na varredura
`;

export interface Io {
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}

class UsageError extends Error {}

interface ScanOptions {
  readonly demo: boolean;
  readonly projectId: string;
  readonly format: Format;
  readonly output: string | undefined;
  readonly failOn: Severity | undefined;
}

export async function run(argv: readonly string[], io: Io): Promise<number> {
  try {
    const { values, positionals } = parse(argv);
    const [command, ...extra] = positionals;
    if (values.ajuda === true || command === undefined) {
      io.out(HELP);
      return values.ajuda === true ? EXIT.ok : EXIT.usage;
    }
    if (extra.length > 0) throw new UsageError(`Argumento inesperado: ${extra.join(' ')}`);
    if (command === 'regras') {
      io.out(formatRules(RULES));
      return EXIT.ok;
    }
    if (command !== 'varrer') throw new UsageError(`Comando desconhecido: ${command}`);
    return await scan(scanOptions(values), io);
  } catch (error) {
    if (error instanceof UsageError) {
      io.err(`${error.message}\nVeja: sentinela --ajuda\n`);
      return EXIT.usage;
    }
    io.err(`${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT.failure;
  }
}

function parse(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        projeto: { type: 'string' },
        demo: { type: 'boolean' },
        formato: { type: 'string' },
        saida: { type: 'string' },
        'falhar-em': { type: 'string' },
        ajuda: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
}

function scanOptions(values: ReturnType<typeof parse>['values']): ScanOptions {
  const demo = values.demo === true;
  if (demo && values.projeto !== undefined) throw new UsageError('Use --projeto ou --demo, não os dois.');
  const projectId = demo ? DEMO_PROJECT_ID : values.projeto;
  if (projectId === undefined) throw new UsageError('Informe --projeto ID ou --demo.');
  if (!isValidProjectId(projectId)) throw new UsageError(`ID de projeto inválido: ${projectId}`);
  return {
    demo,
    projectId,
    format: oneOf(values.formato ?? 'texto', FORMATS, '--formato'),
    output: values.saida,
    failOn: values['falhar-em'] === undefined ? undefined : oneOf(values['falhar-em'], SEVERITIES, '--falhar-em'),
  };
}

function oneOf<T extends string>(value: string, allowed: readonly T[], flag: string): T {
  const found = allowed.find((option) => option === value);
  if (found === undefined) throw new UsageError(`${flag} aceita: ${allowed.join(', ')}.`);
  return found;
}

async function scan(options: ScanOptions, io: Io): Promise<number> {
  const client = options.demo ? createDemoClient() : createGcpClient();
  const inventory = await collectGcpInventory(client, options.projectId);
  const { provider, scope, collectedAt, warnings } = inventory;
  const result: ScanResult = {
    scanId: randomUUID(),
    inventory: { provider, scope, collectedAt, warnings },
    findings: evaluate(inventory),
  };

  for (const warning of warnings) io.err(`Aviso: ${warning}\n`);
  const content = render(result, options.format);
  if (options.output === undefined) {
    io.out(content);
  } else {
    // "wx" recusa sobrescrever: evita perder um relatório e garante a permissão 0600.
    await writeFile(options.output, content, { flag: 'wx', mode: 0o600 }).catch((error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
        throw new Error(`O arquivo ${options.output ?? ''} já existe. Escolha outro nome.`, { cause: error });
      }
      throw error;
    });
    io.err(`${result.findings.length} achado(s) gravados em ${options.output}\n`);
  }
  return options.failOn !== undefined && atOrAbove(result.findings, options.failOn).length > 0
    ? EXIT.findings
    : EXIT.ok;
}

function render(result: ScanResult, format: Format): string {
  switch (format) {
    case 'texto':
      return formatReport(result);
    case 'json':
      return `${JSON.stringify(result, null, 2)}\n`;
    case 'ndjson':
      return toNdjson(result);
  }
}
