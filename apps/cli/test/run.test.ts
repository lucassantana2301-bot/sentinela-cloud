import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { formatReport } from '../src/format.js';
import { EXIT, run } from '../src/run.js';

async function cli(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  let out = '';
  let err = '';
  const code = await run(argv, { out: (t) => (out += t), err: (t) => (err += t) });
  return { code, out, err };
}

describe('uso', () => {
  it.each([
    [['varrer']],
    [['varrer', '--demo', '--projeto', 'projeto-teste']],
    [['varrer', '--projeto', '../x']],
    [['varrer', '--demo', '--formato', 'xml']],
    [['varrer', '--demo', '--falhar-em', 'gravissima']],
    [['varrer', '--demo', '--inexistente']],
    [['apagar']],
    [[]],
  ])('recusa %j', async (argv) => {
    expect((await cli(...argv)).code).toBe(EXIT.usage);
  });

  it('mostra ajuda e regras', async () => {
    expect((await cli('--ajuda')).code).toBe(EXIT.ok);
    expect((await cli('regras')).out).toContain('SEN-IAM-001');
  });
});

describe('varredura de demonstração', () => {
  it('só falha quando pedido', async () => {
    expect((await cli('varrer', '--demo')).code).toBe(EXIT.ok);
    expect((await cli('varrer', '--demo', '--falhar-em', 'critica')).code).toBe(EXIT.findings);
  });

  it('gera uma linha NDJSON com os achados aninhados', async () => {
    const { out } = await cli('varrer', '--demo', '--formato', 'ndjson');
    expect(out.trimEnd().split('\n')).toHaveLength(1);
    expect((JSON.parse(out) as { findings: unknown[] }).findings).toHaveLength(8);
  });
});

describe('gravação em arquivo', () => {
  let dir = '';
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sentinela-'));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('grava com permissão restrita e não sobrescreve', async () => {
    const file = join(dir, 'r.json');
    const args = ['varrer', '--demo', '--formato', 'json', '--saida', file];
    expect((await cli(...args)).code).toBe(EXIT.ok);
    if (process.platform !== 'win32') expect((await stat(file)).mode & 0o777).toBe(0o600);

    const before = await readFile(file, 'utf8');
    const second = await cli(...args);
    expect(second.code).toBe(EXIT.failure);
    expect(second.err).toContain('já existe');
    expect(await readFile(file, 'utf8')).toBe(before);
  });
});

it('remove sequências de controle do terminal vindas da nuvem', () => {
  const report = formatReport({
    scanId: 'x',
    inventory: { provider: 'gcp', scope: 's', collectedAt: 'agora', warnings: [] },
    findings: [
      {
        id: 'i', ruleId: 'r', title: 't', severity: 'alta', detail: 'd', remediation: 'c',
        resource: { provider: 'gcp', kind: 'bucket', id: 'b', name: 'nome\u001b[2J' },
        nistControls: [], lgpdArticles: [],
      },
    ],
  });
  expect(report).not.toContain('\u001b');
});
