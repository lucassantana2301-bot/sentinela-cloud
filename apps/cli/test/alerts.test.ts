import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ScanResult } from '@sentinela/core';
import type { Notifier } from '@sentinela/notify';
import { buildTestAlert } from '@sentinela/notify';
import type { FakeServer, Reply } from '../../../packages/notify/test/fake-server.js';
import { fakeServer, json } from '../../../packages/notify/test/fake-server.js';
import { deliverAlert } from '../src/channels.js';
import type { Host } from '../src/host.js';
import { EXIT } from '../src/run.js';
import { bucketProject, cli, emptyProject, exposedProject, finding, PROJECT, scanOf, testHost, TOPIC } from './support.js';

const accepted = json(200, { id: 'x', event: 'message' });

let phone: FakeServer;
let dir = '';
beforeEach(async () => {
  phone = await fakeServer(accepted);
  dir = await mkdtemp(join(tmpdir(), 'sentinela-'));
});
afterEach(async () => {
  await phone.close();
  await rm(dir, { recursive: true, force: true });
});

const withPhone = (overrides: Partial<Host> = {}): Host =>
  testHost({ env: { SENTINELA_NTFY_TOPICO: TOPIC, SENTINELA_NTFY_SERVIDOR: phone.url }, ...overrides });

async function phoneAnswers(reply: Reply): Promise<void> {
  await phone.close();
  phone = await fakeServer(reply);
}

async function saved(name: string, scan: unknown): Promise<string> {
  const file = join(dir, name);
  await writeFile(file, typeof scan === 'string' ? scan : JSON.stringify(scan));
  return file;
}

const REAL = ['varrer', '--projeto', PROJECT, '--avisar', 'ntfy'];

describe('varrer --avisar', () => {
  it('sem --anterior, avisa do que está aberto, sem dizer de qual projeto', async () => {
    const { code, err } = await cli(REAL, withPhone({ createClient: () => exposedProject }));
    expect(code).toBe(EXIT.ok);
    expect(err).toContain('Aviso enviado por ntfy.');
    expect(phone.received).toHaveLength(1);
    expect(phone.received[0]?.body).toMatchObject({ topic: TOPIC, title: 'Aberto: 1 falha crítica' });
    expect(JSON.stringify(phone.received[0]?.body)).not.toContain(PROJECT);
  });

  it('fica quieto quando não há nada grave', async () => {
    const { code, err } = await cli(REAL, withPhone({ createClient: () => emptyProject }));
    expect(code).toBe(EXIT.ok);
    expect(err).toContain('Nenhum aviso enviado: nada grave aberto.');
    expect(phone.received).toEqual([]);
  });

  it('diz que é demonstração quando os dados são inventados', async () => {
    expect((await cli(['varrer', '--demo', '--avisar', 'ntfy'], withPhone())).code).toBe(EXIT.ok);
    expect(phone.received[0]?.body).toMatchObject({
      title: expect.stringMatching(/^Demo\. Aberto: /) as string,
      message: expect.stringContaining('Demonstração com dados inventados') as string,
    });
  });

  it('não mistura mensagem de tela com o relatório em JSON', async () => {
    const { out } = await cli([...REAL, '--formato', 'json'], withPhone({ createClient: () => exposedProject }));
    expect((JSON.parse(out) as ScanResult).findings.length).toBeGreaterThan(0);
  });
});

describe('varrer --avisar --anterior', () => {
  async function savedScan(client: Host['createClient']): Promise<string> {
    const file = join(dir, 'ontem.json');
    await cli(['varrer', '--projeto', PROJECT, '--formato', 'json', '--saida', file], testHost({ createClient: client }));
    return file;
  }

  it('avisa só do que mudou, comparando com o arquivo que a própria CLI gravou', async () => {
    const before = await savedScan(() => exposedProject);
    const same = await cli([...REAL, '--anterior', before], withPhone({ createClient: () => exposedProject }));
    expect(same.err).toContain('nada grave mudou');
    expect(phone.received).toEqual([]);

    await cli([...REAL, '--anterior', before], withPhone({ createClient: () => emptyProject }));
    expect(phone.received[0]?.body).toMatchObject({ title: 'Corrigido: 1 falha crítica', priority: 3 });
  });

  // Antes dizia "nova". A versão 1 tinha 9 regras e nenhum caminho: não dá para saber o que surgiu depois dela.
  it('com varredura da versão 1, avisa uma vez do que está aberto, sem dizer que é novo', async () => {
    const old = JSON.stringify(scanOf([finding('a', 'media')]), (key, value: unknown) => (key === 'attackPaths' ? undefined : value));
    expect(old).not.toContain('attackPaths');
    const { code, err } = await cli([...REAL, '--anterior', await saved('v1.json', old)], withPhone({ createClient: () => exposedProject }));
    expect(code).toBe(EXIT.ok);
    expect(phone.received[0]?.body).toMatchObject({ title: 'Aberto: 1 falha crítica' });
    expect(phone.received).toHaveLength(1);
    expect(err).toContain('é da versão 1');
  });

  it.each<[string, unknown, string]>([
    ['arquivo que não é JSON', 'olá', 'não é um JSON válido'],
    ['JSON de outra coisa', { nome: 'x' }, 'não é uma varredura do Sentinela'],
    ['gravidade desconhecida', JSON.stringify(scanOf([finding('a', 'alta')])).replace('"alta"', '"fatal"'), 'não é uma varredura'],
    ['varredura de outro projeto', { ...scanOf([]), inventory: { ...scanOf([]).inventory, scope: 'projects/outro' } }, 'outro projeto'],
  ])('recusa %s antes de gastar uma varredura', async (_name, content, message) => {
    const { code, err } = await cli([...REAL, '--anterior', await saved('a.json', content)], withPhone());
    expect(code).toBe(EXIT.usage);
    expect(err).toContain(message);
  });

  // Numa tarefa agendada, um dia sem arquivo deixaria todos os seguintes sem varredura, e o celular calado.
  it('recusa arquivo que não existe, e o celular fica sabendo que nada foi verificado', async () => {
    const { code, err } = await cli([...REAL, '--anterior', join(dir, 'nada.json')], withPhone());
    expect(code).toBe(EXIT.usage);
    expect(err).toContain('Arquivo não encontrado');
    expect(phone.received.map(({ body }) => body['title'])).toEqual(['Varredura falhou']);
    expect(JSON.stringify(phone.received[0]?.body)).not.toContain('nada.json');
  });

  it('na demonstração, o aviso de falha também diz que é inventado', async () => {
    await cli(['varrer', '--demo', '--avisar', 'ntfy', '--anterior', join(dir, 'nada.json')], withPhone());
    expect(phone.received.map(({ body }) => body['title'])).toEqual(['Demo. Varredura falhou']);
  });

  it('avisa na tela quando o arquivo gravado não vai servir para comparar depois', async () => {
    const run = (name: string, ...format: string[]) => cli([...REAL, '--saida', join(dir, name), ...format], withPhone({ createClient: () => emptyProject }));
    const warning = 'não serve para --anterior';
    expect((await run('a.txt')).err).toContain(warning);
    expect((await run('b.ndjson', '--formato', 'ndjson')).err).toContain(warning);
    expect((await run('c.json', '--formato', 'json')).err).not.toContain(warning);
  });
});

const sentTitles = (): unknown[] => phone.received.map(({ body }) => body['title']);

describe('leitura incompleta', () => {
  const unreadable = (): Host => withPhone({ createClient: () => bucketProject({ readable: false }) });

  async function savedReport(name: string, client: Host['createClient']): Promise<string> {
    const file = join(dir, name);
    await cli(['varrer', '--projeto', PROJECT, '--formato', 'json', '--saida', file], testHost({ createClient: client }));
    return file;
  }

  it('reprova com --falhar-em e avisa que faltou verificar', async () => {
    const { code, out, err } = await cli([...REAL, '--falhar-em', 'critica'], unreadable());
    expect(code).toBe(EXIT.findings);
    expect(err).toContain('Varredura incompleta: 1 recurso sem verificação.');
    expect(out).toContain('Varredura incompleta: 1 recurso sem verificação.');
    expect(sentTitles()).toEqual(['Varredura incompleta']);
  });

  it('sem --falhar-em, segue saindo com 0, para não quebrar quem só exporta', async () => {
    expect((await cli(['varrer', '--projeto', PROJECT], unreadable())).code).toBe(EXIT.ok);
  });

  it('não chama de corrigido o que só deixou de ser lido, nem de novo o que voltou, passando pelo arquivo', async () => {
    const full = await savedReport('ontem.json', () => bucketProject());
    await cli([...REAL, '--anterior', full], unreadable());
    const partial = await savedReport('hoje.json', () => bucketProject({ readable: false }));
    await cli([...REAL, '--anterior', partial], withPhone({ createClient: () => bucketProject() }));
    expect(sentTitles()).toEqual(['Varredura incompleta', 'Aberto: 1 falha crítica']);
  });

  // O papel personalizado gera um aviso, mas nada deixou de ser lido. Sem `unread` no arquivo, tudo viraria "já estava aberto".
  it('aviso de papel não analisado no arquivo anterior não esconde o que é novo', async () => {
    const custom = { post: () => Promise.resolve({ bindings: [{ role: 'projects/x/roles/y', members: ['user:a@example.com'] }] }), get: emptyProject.get };
    const before = await savedReport('papel.json', () => custom);
    expect((JSON.parse(await readFile(before, 'utf8')) as ScanResult).inventory).toMatchObject({ warnings: [expect.any(String)], unread: [] });
    await cli([...REAL, '--anterior', before], withPhone({ createClient: () => bucketProject() }));
    expect(sentTitles()).toEqual(['Novo: 1 falha crítica']);
  });

  it('percebe a piora comparando com o arquivo', async () => {
    const before = await savedReport('ontem.json', () => bucketProject());
    const worse = bucketProject({ roles: ['roles/storage.objectViewer', 'roles/storage.admin'] });
    await cli([...REAL, '--anterior', before], withPhone({ createClient: () => worse }));
    expect(sentTitles()).toEqual(['Piorou: 1 falha crítica']);
  });
});

describe('--anterior depois de um aviso que não chegou', () => {
  const day = (name: string): string => join(dir, name);
  const save = (name: string): string[] => ['--formato', 'json', '--saida', day(name)];

  // Antes: "nada grave mudou" no dia seguinte, e a falha nunca chegava ao celular.
  it('o arquivo leva a marca, e o aviso seguinte conta o que está aberto, sem dizer que é novo', async () => {
    await cli(['varrer', '--projeto', PROJECT, ...save('1.json')], testHost({ createClient: () => emptyProject }));
    await phoneAnswers(json(400, {}));
    const second = await cli([...REAL, ...save('2.json'), '--anterior', day('1.json')], withPhone({ createClient: () => bucketProject() }));
    expect(second.code).toBe(EXIT.undelivered);
    expect(second.err).toContain('leva a marca de aviso não entregue');
    expect(JSON.parse(await readFile(day('2.json'), 'utf8'))).toMatchObject({ formatVersion: 2, alertUndelivered: true });

    await phoneAnswers(accepted);
    const third = await cli([...REAL, ...save('3.json'), '--anterior', day('2.json')], withPhone({ createClient: () => bucketProject() }));
    expect(third.code).toBe(EXIT.ok);
    expect(sentTitles()).toEqual(['Aberto: 1 falha crítica']);
    expect(phone.received[0]?.body['message']).toContain('O aviso da varredura anterior não chegou.');
    expect(JSON.parse(await readFile(day('3.json'), 'utf8'))).not.toHaveProperty('alertUndelivered');
  });

  it('avisa mesmo sem nada grave: a troca de dono, sozinha, é achado baixo', async () => {
    const owned = (who: string) => ({ ...emptyProject, post: () => Promise.resolve({ bindings: [{ role: 'roles/owner', members: [`user:${who}@example.com`] }] }) });
    await cli(['varrer', '--projeto', PROJECT, ...save('1.json')], testHost({ createClient: () => owned('dona') }));
    await phoneAnswers(json(400, {}));
    await cli([...REAL, ...save('2.json'), '--anterior', day('1.json')], withPhone({ createClient: () => owned('outra') }));
    await phoneAnswers(accepted);
    await cli([...REAL, '--anterior', day('2.json')], withPhone({ createClient: () => owned('outra') }));
    expect(sentTitles()).toEqual(['O último aviso não chegou']);
    expect(phone.received[0]?.body['message']).toContain('Hoje, 1 pessoa ou grupo é dono do projeto.');
  });

  it('em formato que não leva a marca, diz com qual arquivo comparar', async () => {
    await phoneAnswers(json(400, {}));
    expect((await cli(REAL, withPhone({ createClient: () => bucketProject() }))).err).toContain('Na próxima vez, rode sem --anterior');
  });
});

it('recusa --anterior com data no futuro, que calaria o que ele lista', async () => {
  const future = scanOf([]);
  const at = (collectedAt: string) => ({ ...future, inventory: { ...future.inventory, collectedAt } });
  const { code, err } = await cli([...REAL, '--anterior', await saved('f.json', at('2099-01-01T00:00:00Z'))], withPhone());
  expect(code).toBe(EXIT.usage);
  expect(err).toContain('data no futuro');
  // Relógios um pouco diferentes não contam.
  const close = await cli([...REAL, '--anterior', await saved('g.json', at('2026-12-22T12:30:00Z'))], withPhone({ createClient: () => emptyProject }));
  expect(close.code).toBe(EXIT.ok);
});

it('acesso que ninguém avaliou vira aviso, mas não reprova', async () => {
  const custom = { ...emptyProject, post: () => Promise.resolve({ bindings: [{ role: 'projects/x/roles/ajudante', members: ['user:fora@example.com'] }] }) };
  const { code } = await cli([...REAL, '--falhar-em', 'alta'], withPhone({ createClient: () => custom }));
  expect(code).toBe(EXIT.ok);
  expect(sentTitles()).toEqual(['1 acesso sem avaliação']);
  expect(JSON.stringify(phone.received[0]?.body)).not.toMatch(/ajudante|example/);
});

it('bucket público que passa de escrita para leitura não é piora', async () => {
  const file = join(dir, 'ontem.json');
  const write = bucketProject({ roles: ['roles/storage.objectAdmin'] });
  await cli(['varrer', '--projeto', PROJECT, '--formato', 'json', '--saida', file], testHost({ createClient: () => write }));
  await cli([...REAL, '--anterior', file], withPhone({ createClient: () => bucketProject() }));
  expect(sentTitles()).toEqual([]);
});

describe('quando a varredura falha', () => {
  const failing = new Error('Sem acesso a projects/projeto-teste para dona@example.com');
  const broken = (): Host => withPhone({ createClient: () => ({ get: () => Promise.reject(failing), post: () => Promise.reject(failing) }) });

  it('avisa que falhou, sem o motivo, e mantém o erro e o código', async () => {
    const { code, err } = await cli(REAL, broken());
    expect(code).toBe(EXIT.failure);
    expect(err).toContain(failing.message);
    expect(sentTitles()).toEqual(['Varredura falhou']);
    expect(JSON.stringify(phone.received[0]?.body)).not.toMatch(/projeto-teste|@example/);
  });

  it('sai com 3 mesmo se o aviso também não chegar', async () => {
    await phoneAnswers(json(403, {}));
    expect((await cli(REAL, broken())).code).toBe(EXIT.failure);
  });

  it('desiste de uma varredura que nunca termina', async () => {
    const never = (): Promise<never> => new Promise(() => undefined);
    const limits: number[] = [];
    const host = withPhone({
      createClient: () => ({ get: never, post: never }),
      startTimer: (ms, onExpire) => {
        limits.push(ms);
        onExpire();
        return () => undefined;
      },
    });
    const { code, err } = await cli(REAL, host);
    expect({ code, limits }).toEqual({ code: EXIT.failure, limits: [600_000] });
    expect(err).toContain('passou de 10 min sem terminar');
    expect(phone.received).toHaveLength(1);
  });
});

describe('quando o aviso falha', () => {
  const failing = [...REAL, '--formato', 'json', '--falhar-em', 'critica'];

  it('entrega o relatório assim mesmo e sai com o código próprio', async () => {
    await phoneAnswers(json(500, {}));
    const { code, out, err } = await cli(failing, withPhone({ createClient: () => exposedProject }));
    expect(code).toBe(EXIT.undelivered);
    expect(err).toContain('Aviso não entregue: O ntfy está com problema (HTTP 500).');
    expect((JSON.parse(out) as ScanResult).findings.length).toBeGreaterThan(0);
  });

  it('não mostra o texto de um erro que o canal não preparou: ele pode trazer segredo', async () => {
    let err = '';
    const broken: Notifier = { name: 'x', send: () => Promise.reject(new Error('SEGREDO')) };
    const delivered = await deliverAlert(broken, buildTestAlert(), { out: () => undefined, err: (text) => (err += text) });
    expect({ delivered, err }).toEqual({ delivered: false, err: 'Aviso não entregue: erro inesperado no envio.\n' });
  });

  it('avisa mesmo se a gravação do relatório falhar', async () => {
    const existing = await saved('ja-existe.json', '{}');
    const { code } = await cli([...failing, '--saida', existing], withPhone({ createClient: () => exposedProject }));
    expect(code).toBe(EXIT.failure);
    expect(await readFile(existing, 'utf8')).toBe('{}');
    expect(phone.received).toHaveLength(1);
  });
});

describe('configuração do canal', () => {
  it.each([
    ['ntfy', ['SENTINELA_NTFY_TOPICO']],
    ['telegram', ['SENTINELA_TELEGRAM_TOKEN', 'SENTINELA_TELEGRAM_CHAT']],
  ])('diz cada variável que falta para o %s, sem varrer nem enviar', async (channel, variables) => {
    for (const argv of [['avisar-teste', '--canal', channel], ['varrer', '--projeto', PROJECT, '--avisar', channel], ['vigiar', '--demo', '--avisar', channel]]) {
      const { code, err } = await cli(argv, testHost({ env: { SENTINELA_NTFY_TOPICO: ' ' } }));
      expect(code).toBe(EXIT.usage);
      for (const variable of variables) expect(err).toMatch(new RegExp(`${variable}: Falta`));
    }
  });

  it.each(['SENTINELA_NTFY_SERVIDOR', 'SENTINELA_NTFY_TOKEN'])('recusa %s vazia: o padrão levaria o token ao servidor público', async (name) => {
    for (const blank of ['', '   ']) {
      const env = { SENTINELA_NTFY_TOPICO: TOPIC, SENTINELA_NTFY_SERVIDOR: phone.url, SENTINELA_NTFY_TOKEN: 'tk_inventado', [name]: blank };
      const { code, err } = await cli(['avisar-teste', '--canal', 'ntfy'], testHost({ env }));
      expect(code).toBe(EXIT.usage);
      expect(err).toContain(`${name} está vazia`);
    }
    expect(phone.received).toEqual([]);
  });

  it('não repete na tela um segredo mal copiado', async () => {
    const env = { SENTINELA_TELEGRAM_TOKEN: 'SEGREDO:com barra/', SENTINELA_TELEGRAM_CHAT: '@SEGREDO' };
    const { code, err } = await cli(['avisar-teste', '--canal', 'telegram'], testHost({ env }));
    expect(code).toBe(EXIT.usage);
    expect(err).not.toContain('SEGREDO');
  });

  it.each([
    ['SENTINELA_NTFY_TOKEN', '--token', 'SEGREDO'],
    ['SENTINELA_TELEGRAM_TOKEN', '--token=SEGREDO'],
    ['SENTINELA_NTFY_TOPICO', '--ntfy-topico', 'SEGREDO'],
    ['SENTINELA_NTFY_TOPICO', '--topico=SEGREDO'],
    ['SENTINELA_NTFY_SERVIDOR', '--servidor', 'https://SEGREDO'],
    ['SENTINELA_TELEGRAM_TOKEN', '--telegram-token', 'SEGREDO'],
    ['SENTINELA_TELEGRAM_CHAT', '--chat', 'SEGREDO'],
  ])('recusa segredo na linha de comando e indica %s no lugar de %s', async (variable, ...flag) => {
    const { code, err } = await cli(['avisar-teste', '--canal', 'ntfy', ...flag], withPhone());
    expect(code).toBe(EXIT.usage);
    expect(err).toContain(variable);
    expect(err).not.toContain('SEGREDO');
    expect(phone.received).toEqual([]);
  });

  it('não repete na tela um segredo colado sem opção', async () => {
    const { code, err } = await cli(['avisar-teste', '--canal', 'ntfy', 'SEGREDO'], withPhone());
    expect(code).toBe(EXIT.usage);
    expect(err).not.toContain('SEGREDO');
  });
});

describe('primeiros passos', () => {
  it('avisar-teste manda um aviso inofensivo e não promete que o celular mostrou', async () => {
    const { code, out } = await cli(['avisar-teste', '--canal', 'ntfy'], withPhone());
    expect(code).toBe(EXIT.ok);
    expect(out).toContain('aceitou o aviso de teste');
    expect(phone.received[0]?.body).toMatchObject({ title: 'Teste de aviso do Sentinela' });
  });

  it('avisar-teste sai com o código do aviso quando o serviço recusa', async () => {
    await phoneAnswers(json(403, {}));
    const { code, err } = await cli(['avisar-teste', '--canal', 'ntfy'], withPhone());
    expect(code).toBe(EXIT.undelivered);
    expect(err).toContain('Aviso não entregue');
  });

  it('novo-topico sorteia um tópico que o canal aceita e ensina em três passos', async () => {
    const { code, out } = await cli(['novo-topico']);
    expect(code).toBe(EXIT.ok);
    expect(out).toMatch(/^1\. .*\n2\. .*\n3\. /m);
    // O tópico na linha do comando ficaria no histórico do terminal.
    expect(out).not.toMatch(/SENTINELA_NTFY_TOPICO *=.*sentinela-/);
    expect(out).toContain('read -rs SENTINELA_NTFY_TOPICO && export SENTINELA_NTFY_TOPICO');
    expect(out).toContain('Read-Host');
    const topic = /^Tópico sorteado: (\S+)$/m.exec(out)?.[1];
    const env = { SENTINELA_NTFY_TOPICO: topic, SENTINELA_NTFY_SERVIDOR: phone.url };
    expect((await cli(['avisar-teste', '--canal', 'ntfy'], testHost({ env }))).code).toBe(EXIT.ok);
    expect(phone.received[0]?.body).toMatchObject({ topic });
  });
});
