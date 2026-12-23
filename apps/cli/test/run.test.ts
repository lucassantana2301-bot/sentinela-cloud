import { chmod, mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RULE_CATALOG } from '@sentinela/core';
import { EXIT } from '../src/run.js';
import { cli, testHost } from './support.js';

describe('uso', () => {
  it.each([
    [['varrer']],
    [['varrer', '--demo', '--projeto', 'projeto-teste']],
    [['varrer', '--projeto', '../x']],
    [['varrer', '--demo', '--formato', 'xml']],
    [['varrer', '--demo', '--falhar-em', 'gravissima']],
    [['varrer', '--demo', '--inexistente']],
    [['varrer', '--demo', '--formato']],
    [['varrer', '--demo=sim']],
    [['varrer', '--demo', 'sobra']],
    [['varrer', '--demo', '--intervalo', '5m']],
    [['varrer', '--demo', '--anterior', 'a.json']],
    [['varrer', '--demo', '--avisar', 'sms']],
    [['vigiar']],
    [['vigiar', '--demo', '--formato', 'json']],
    [['avisar-teste']],
    [['novo-topico', '--demo']],
    [['apagar']],
    [[]],
  ])('recusa %j', async (argv) => {
    expect((await cli(argv)).code).toBe(EXIT.usage);
  });

  it('responde em português também nos erros que o Node acusa', async () => {
    expect((await cli(['varrer', '--inexistente'])).err).toMatch(/^Opção desconhecida\. Em "varrer" valem: --projeto, --demo/);
    expect((await cli(['varrer', '--demo', '--saida'])).err).toContain('Valor faltando ou sobrando em --saida');
  });

  it('mostra a ajuda em 80 colunas, com o código de saída do aviso', async () => {
    const { code, out } = await cli(['--ajuda']);
    expect(code).toBe(EXIT.ok);
    expect(out).toContain('4  a varredura funcionou, mas o aviso não foi entregue');
    expect(out.split('\n').filter((line) => line.length > 80)).toEqual([]);
  });

  it('ensina o comando que existe de verdade', async () => {
    const { out } = await cli(['--ajuda']);
    expect(out).toContain('npm run sentinela -- COMANDO');
    expect(`${out}${(await cli(['novo-topico'])).out}`).not.toMatch(/^ *sentinela /m);
    expect((await cli(['varrer'])).err).toContain('Veja: npm run sentinela -- --ajuda');
  });

  it.each([
    [['SEGREDOxyz']],
    [['SEGREDOxyz', 'avisar-teste']],
    [['varrer', '--projeto', 'SEGREDOxyz']],
    [['varrer', '--SEGREDOxyz']],
    [['varrer', '-SEGREDOxyz']],
    [['varrer', '--bot-token=SEGREDOxyz']],
    [['varrer', '--demo=SEGREDOxyz']],
    [['varrer', '--projeto', '-SEGREDOxyz']],
    [['avisar-teste', '--canal=SEGREDOxyz']],
    [['avisar-teste', '--canal', 'ntfy', '--', '--token=SEGREDOxyz']],
  ])('não repete na tela o que foi digitado errado, que pode ser segredo: %j', async (argv) => {
    const { code, out, err } = await cli(argv);
    expect(code).toBe(EXIT.usage);
    expect(`${out}${err}`).not.toContain('SEGREDO');
  });

  it('percebe a opção que o npm engoliu: o pipeline ficaria verde com perigo aberto', async () => {
    const { code, err } = await cli(['varrer', '--demo'], testHost({ env: { npm_config_falhar_em: 'SEGREDO' } }));
    expect(code).toBe(EXIT.usage);
    expect(err).toContain('O npm ficou com --falhar-em');
    expect(err).not.toContain('SEGREDO');
  });

  it.each([
    [['varrer', '--demo', '--falhar-em', 'alta', '--falhar-em', 'critica']],
    [['varrer', '--demo', '--falhar-em', 'alta', '--ajuda']],
  ])('não sai com 0 sem ter feito o que foi pedido: %j', async (argv) => {
    expect((await cli(argv)).code).toBe(EXIT.usage);
  });

  it('lista todas as regras, do nível básico ao avançado', async () => {
    const { out } = await cli(['regras']);
    const order = ['Nível básico', 'Nível intermediário', 'Nível avançado'].map((level) => out.indexOf(level));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order).not.toContain(-1);
    const lines = out.split('\n');
    for (const { id, title } of RULE_CATALOG) {
      expect(lines.filter((line) => line.startsWith(`${id} `) && line.endsWith(` ${title}`))).toHaveLength(1);
    }
  });
});

describe('varredura de demonstração', () => {
  it('só falha quando pedido', async () => {
    expect((await cli(['varrer', '--demo'])).code).toBe(EXIT.ok);
    expect((await cli(['varrer', '--demo', '--falhar-em', 'critica'])).code).toBe(EXIT.findings);
  });

  it('gera uma linha NDJSON com os mesmos achados do JSON', async () => {
    const { out } = await cli(['varrer', '--demo', '--formato', 'ndjson']);
    expect(out.trimEnd().split('\n')).toHaveLength(1);
    const row = JSON.parse(out) as { findings: { finding_id: string }[] };
    const full = JSON.parse((await cli(['varrer', '--demo', '--formato', 'json'])).out) as { findings: { id: string }[] };
    expect(row.findings.length).toBeGreaterThan(0);
    expect(row.findings.map((f) => f.finding_id)).toEqual(full.findings.map((f) => f.id));
  });
});

// Falhas altas formam um caminho crítico: olhar só os achados deixava passar.
it('--falhar-em reprova também pelo caminho de ataque', async () => {
  const account = '123456789012-compute@developer.gserviceaccount.com';
  const network = 'https://www.googleapis.com/compute/v1/projects/p/global/networks/default';
  const asset = (type: string, data: object) => ({ name: `//compute.googleapis.com/${type}`, assetType: `compute.googleapis.com/${type}`, resource: { data } });
  const assets = [
    asset('Instance', {
      name: 'vm',
      networkInterfaces: [{ network, accessConfigs: [{ natIP: '203.0.113.10' }] }],
      serviceAccounts: [{ email: account, scopes: ['https://www.googleapis.com/auth/cloud-platform'] }],
    }),
    asset('Firewall', { name: 'fw', network, sourceRanges: ['0.0.0.0/0'], allowed: [{ IPProtocol: 'tcp', ports: ['22'] }] }),
  ];
  const client = {
    get: (url: string) => Promise.resolve(url.includes('IAM_POLICY') ? {} : { assets }),
    post: () => Promise.resolve({ bindings: [{ role: 'roles/editor', members: [`serviceAccount:${account}`] }] }),
  };
  const { code, out } = await cli(['varrer', '--projeto', 'projeto-teste', '--falhar-em', 'critica'], testHost({ createClient: () => client }));
  expect(out).toContain('0 crítica');
  expect(out).toContain('Caminhos de ataque: 1');
  expect(code).toBe(EXIT.findings);
});

it('erro vindo de fora não limpa a tela nem forja uma linha nossa', async () => {
  const failing = () => Promise.reject(new Error('Falha \u001b[2J\u202e\nNenhum achado nas regras verificadas.'));
  const { err } = await cli(['varrer', '--projeto', 'projeto-teste'], testHost({ createClient: () => ({ get: failing, post: failing }) }));
  expect(err).toBe('Falha [2J\n  Nenhum achado nas regras verificadas.\n');
});

describe('gravação em arquivo', () => {
  let dir = '';
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sentinela-'));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('cria a pasta que falta, fechada para os outros', async () => {
    const file = join(dir, 'resultados', 'hoje', 'r.json');
    expect((await cli(['varrer', '--demo', '--formato', 'json', '--saida', file])).code).toBe(EXIT.ok);
    if (process.platform !== 'win32') {
      expect((await stat(join(dir, 'resultados'))).mode & 0o777).toBe(0o700);
      expect((await stat(join(dir, 'resultados', 'hoje'))).mode & 0o777).toBe(0o700);
    }
  });

  it('não muda a permissão de uma pasta que já existe, e explica em português quando não dá para gravar', async () => {
    const open = join(dir, 'aberta');
    await mkdir(open);
    await chmod(open, 0o755);
    await cli(['varrer', '--demo', '--saida', join(open, 'r.txt')]);
    if (process.platform !== 'win32') expect((await stat(open)).mode & 0o777).toBe(0o755);
    const { code, err } = await cli(['varrer', '--demo', '--saida', join(open, 'r.txt', 'x.txt')]);
    expect(code).toBe(EXIT.failure);
    expect(err).toContain('Não consegui criar a pasta');
  });

  it('grava com permissão restrita e não sobrescreve', async () => {
    const file = join(dir, 'r.json');
    const args = ['varrer', '--demo', '--formato', 'json', '--saida', file];
    expect((await cli(args)).code).toBe(EXIT.ok);
    if (process.platform !== 'win32') expect((await stat(file)).mode & 0o777).toBe(0o600);

    const before = await readFile(file, 'utf8');
    const second = await cli(args);
    expect(second.code).toBe(EXIT.failure);
    expect(second.err).toContain('já existe');
    expect(await readFile(file, 'utf8')).toBe(before);
  });
});
