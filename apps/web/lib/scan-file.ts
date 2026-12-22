import type { ScanResult } from '@sentinela/core/browser';
import { SEVERITIES } from '@sentinela/core/browser';
import { z } from 'zod';

const MAX_BYTES = 10 * 1024 * 1024;

const scanSchema = z.object({
  scanId: z.string().min(1),
  inventory: z.object({
    provider: z.enum(['gcp', 'aws']),
    scope: z.string().min(1),
    collectedAt: z.iso.datetime(),
    warnings: z.array(z.string()),
  }),
  findings: z.array(
    z.object({
      id: z.string().min(1),
      ruleId: z.string(),
      title: z.string(),
      severity: z.enum(SEVERITIES),
      resource: z
        .object({
          provider: z.enum(['gcp', 'aws']),
          kind: z.enum(['project', 'instance', 'firewall', 'bucket']),
          id: z.string(),
          name: z.string(),
          location: z.string().optional(),
        }),
      detail: z.string(),
      nistControls: z.array(z.string()),
      lgpdArticles: z.array(z.string()),
      remediation: z.string(),
    }),
  ),
}) satisfies z.ZodType<ScanResult>;

/** Mensagem pronta para mostrar a quem abriu o arquivo. */
export class ScanFileError extends Error {
  override readonly name = 'ScanFileError';
}

export function parseScan(text: string, fileName: string): ScanResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ScanFileError(`${fileName} não é um JSON válido.`);
  }
  const parsed = scanSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ScanFileError(`${fileName} não é uma varredura do Sentinela. Gere o arquivo com --formato json.`);
  }
  return parsed.data;
}

/** Do mais antigo para o mais recente, sem repetição, sempre de um projeto só. */
export function toHistory(scans: readonly ScanResult[]): ScanResult[] {
  const scopes = new Set(scans.map((s) => `${s.inventory.provider}:${s.inventory.scope}`));
  if (scopes.size > 1) throw new ScanFileError('Os arquivos são de projetos diferentes. Abra um projeto por vez.');
  return [...new Map(scans.map((s) => [s.scanId, s])).values()].sort(
    (a, b) => Date.parse(a.inventory.collectedAt) - Date.parse(b.inventory.collectedAt),
  );
}

export async function readScanFiles(files: readonly File[]): Promise<ScanResult[]> {
  const scans = await Promise.all(
    files.map(async (file) => {
      if (file.size > MAX_BYTES) throw new ScanFileError(`${file.name} passa de 10 MB.`);
      return parseScan(await file.text(), file.name);
    }),
  );
  return toHistory(scans);
}
