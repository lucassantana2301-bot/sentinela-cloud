import { readFile } from 'node:fs/promises';
import type { ScanResult } from '@sentinela/core';
import { PATH_NODE_KINDS, RESOURCE_KINDS, SEVERITIES } from '@sentinela/core';
import { z } from 'zod';
import { UsageError } from './args.js';
import type { CloudTarget } from './scan.js';
import { clean } from './terminal.js';

const severity = z.enum(SEVERITIES);
const provider = z.enum(['gcp', 'aws']);

const pathShape = {
  id: z.string().min(1),
  title: z.string(),
  severity,
  impact: z.string(),
  steps: z
    .array(z.object({ kind: z.enum(PATH_NODE_KINDS), label: z.string(), detail: z.string(), resourceId: z.string().optional() }))
    .min(2),
  brokenBy: z.array(z.string()),
  brokenByTogether: z.array(z.array(z.string())).optional(),
};

const unreadSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(RESOURCE_KINDS).optional(),
  part: z.enum(['resource', 'access-policy']),
  doubt: z.boolean().optional(),
});

/** O Zod descarta chave que não conhece: campo novo da varredura precisa entrar aqui. */
export const scanSchema = z.object({
  scanId: z.string().min(1),
  inventory: z.object({
    provider,
    scope: z.string().min(1),
    collectedAt: z.iso.datetime(),
    warnings: z.array(z.string()),
    unread: z.array(unreadSchema).optional(),
  }),
  findings: z.array(
    z.object({
      id: z.string().min(1),
      ruleId: z.string(),
      title: z.string(),
      severity,
      resource: z.object({
        provider,
        kind: z.enum(RESOURCE_KINDS),
        id: z.string(),
        name: z.string(),
        location: z.string().optional(),
      }),
      detail: z.string(),
      nistControls: z.array(z.string()),
      lgpdArticles: z.array(z.string()),
      remediation: z.string(),
      exposes: z.array(z.string()).optional(),
    }),
  ),
  /** Ausente em arquivos gerados antes da versão 2. */
  attackPaths: z.array(z.object({ ...pathShape, shorter: z.object(pathShape).optional() })).default([]),
}) satisfies z.ZodType<ScanResult>;

/** O que o arquivo leva além da varredura. */
export const FORMAT_VERSION = 2;
const fileSchema = z.object({ alertUndelivered: z.boolean().optional(), attackPaths: z.unknown().optional() });
/** Relógios de dois computadores nunca batem. Além disto, a data foi inventada ou o relógio está errado. */
const CLOCK_SLACK_MS = 60 * 60_000;

export interface PreviousScan {
  readonly scan: ScanResult;
  /** Da versão 1: tinha menos regras e nenhum caminho de ataque, então não dá para saber o que é novo. */
  readonly isOld: boolean;
  /** O aviso daquela varredura não chegou ao celular: comparar com ela esconderia a mudança para sempre. */
  readonly alertUndelivered: boolean;
}

/** Lê a varredura anterior. De outro projeto não serve: tudo pareceria novo. */
export async function readPreviousScan(path: string, { accepts, provider: cloud }: Pick<CloudTarget, 'accepts' | 'provider'>, now: Date): Promise<PreviousScan> {
  const text = await read(path);
  const scan = parseScan(text, path);
  if (!accepts(scan.inventory.scope)) throw notTheSame(path, cloud === 'aws');
  if (Date.parse(scan.inventory.collectedAt) > now.getTime() + CLOCK_SLACK_MS) {
    throw new UsageError(`${clean(path)} tem data no futuro. Confira o relógio do computador, ou use outra varredura.`);
  }
  const { attackPaths, alertUndelivered = false } = fileSchema.parse(JSON.parse(text));
  return { scan, isOld: attackPaths === undefined, alertUndelivered };
}

export function notTheSame(path: string, isAws: boolean): UsageError {
  const advice = isAws ? 'é de outra conta. Use uma varredura anterior da mesma conta da AWS.' : 'é de outro projeto. Use uma varredura anterior do mesmo projeto.';
  return new UsageError(`${clean(path)} ${advice}`);
}

export function parseScan(text: string, path: string): ScanResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new UsageError(`${clean(path)} não é um JSON válido. Gere o arquivo com --formato json.`);
  }
  const parsed = scanSchema.safeParse(raw);
  if (!parsed.success) throw new UsageError(`${clean(path)} não é uma varredura do Sentinela. Gere o arquivo com --formato json.`);
  return parsed.data;
}

async function read(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? String(error.code) : '';
    throw new UsageError(code === 'ENOENT' ? `Arquivo não encontrado: ${clean(path)}` : `Não consegui ler ${clean(path)} (${code}).`);
  }
}
