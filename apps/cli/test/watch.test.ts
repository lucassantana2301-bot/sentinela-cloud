import { getEventListeners } from 'node:events';
import { execFileSync } from 'node:child_process';
import { chmod, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ScanResult } from '@sentinela/core';
import { GcpAccessError } from '@sentinela/provider-gcp';
import type { FakeServer } from '../../../packages/notify/test/fake-server.js';
import { fakeServer, json } from '../../../packages/notify/test/fake-server.js';
import type { Host } from '../src/host.js';
import type { Memory } from '../src/memory.js';
import { EXIT } from '../src/run.js';
import { BLIND_AFTER } from '../src/watch.js';
import { INTERVAL_MS, bucketProject, changing, cli, emptyProject, exposedProject, finding, machineProject, path, PROJECT, scanOf, testHost, TOPIC, watchScript } from './support.js';

const MINUTE = 60_000;
const INTERVAL = INTERVAL_MS;

const quiet = scanOf([finding('m', 'media')]);
const exposed = scanOf([finding('m', 'media'), finding('c', 'critica')], [path('p')]);

const offline = new GcpAccessError('Falha ao consultar a nuvem', { cause: Object.assign(new Error('x'), { code: 'ENOTFOUND' }) });
const denied = new GcpAccessError('Sem permissão.', { cause: Object.assign(new Error('x'), { status: 403 }) });

describe('aviso só quando muda', () => {
  // O início é um aviso só, de urgência normal, no lugar de "Aberto".
  it('avisa do que já está grave, da mudança e da volta', async () => {
    const { titles, lines, waits } = await watchScript([exposed, exposed, quiet, quiet, exposed]);
    expect(titles).toEqual(['Vigia começou', 'Corrigido: 1 falha crítica', 'Novo: 1 falha crítica']);
    expect(waits).toEqual([INTERVAL, INTERVAL, INTERVAL, INTERVAL]);
    expect(lines.map((line) => line.replace(/^\d\d\/\d\d \d\d:\d\d:\d\d +/, ''))).toEqual([
      '76/100  começo: 1 crítica, 1 menor, 1 caminho · aviso enviado',
      '76/100  sem mudança',
      '96/100  corrigido: 1 crítica, 1 caminho · aviso enviado',
      '96/100  sem mudança',
      '76/100  novo: 1 crítica, 1 caminho · aviso enviado',
    ]);
  });

  it('mostra na tela, sem acordar ninguém, a mudança que não é grave', async () => {
    const { titles, lines } = await watchScript([scanOf([]), quiet]);
    expect(titles).toEqual(['Vigia começou']);
    expect(lines[1]).toContain('96/100  novo: 1 menor');
    expect(lines[1]).not.toContain('aviso');
  });

  it('refaz na rodada seguinte o aviso que não chegou', async () => {
    const { titles, lines, everythingDelivered } = await watchScript([quiet, exposed, exposed, exposed], (attempt) => attempt !== 2);
    expect(titles).toEqual(['Vigia começou', 'Novo: 1 falha crítica']);
    expect(lines[1]).toContain('AVISO NÃO ENTREGUE');
    expect(lines[2]).toContain('sem mudança · aviso enviado');
    expect(everythingDelivered).toBe(true);
  });

  // Antes chegava só "Corrigido", e se outra falha surgisse no lugar, nem isso.
  it('se o problema some antes de o celular saber, insiste em contar, dizendo que atrasou', async () => {
    const { titles, delivered, everythingDelivered } = await watchScript([quiet, exposed, quiet, quiet, quiet], (attempt) => attempt === 1 || attempt > 3);
    expect(titles).toEqual(['Vigia começou', 'Atraso. Novo: 1 falha crítica']);
    expect(delivered[1]?.body).toContain('Este aviso não saiu na hora');
    expect(everythingDelivered).toBe(true);
  });

  it('não perde a mudança que veio com o aviso de início falhando', async () => {
    const { titles } = await watchScript([quiet, exposed, quiet], (attempt) => attempt > 2);
    expect(titles).toEqual(['Atraso. Novo: 1 falha crítica', 'Vigia começou']);
  });

  it('uma falha que some não esconde a outra que surge no lugar', async () => {
    const other = scanOf([finding('m', 'media'), finding('z', 'alta')]);
    const { titles } = await watchScript([quiet, exposed, other], (attempt) => attempt !== 2);
    expect(titles).toEqual(['Vigia começou', 'Atraso. Novo: 1 falha crítica', 'Novo: 1 falha grave']);
  });

  it('guarda os atrasados mais novos e diz quantos se perderam', async () => {
    const rounds = Array.from({ length: 8 }, (_, i) => scanOf(Array.from({ length: i + 1 }, (_unused, k) => finding(`g${i}-${k}`, 'alta'))));
    const { delivered } = await watchScript([quiet, ...rounds, quiet], (attempt) => attempt === 1 || attempt > 9);
    expect(delivered[1]?.body).toContain('3 avisos mais antigos se perderam.');
    expect(delivered.filter(({ title }) => title.startsWith('Atraso.'))).toHaveLength(5);
  });

  it('admite, ao parar, que ficou aviso por entregar', async () => {
    const never = (): boolean => false;
    expect((await watchScript([quiet, exposed], never)).everythingDelivered).toBe(false);
    expect((await watchScript([quiet, exposed, quiet, quiet], never)).everythingDelivered).toBe(false);
    expect((await watchScript([quiet, offline, offline, offline], never)).everythingDelivered).toBe(false);
    expect((await watchScript([quiet, offline, offline, offline, quiet], never)).everythingDelivered).toBe(false);
  });

  it('mostra uma vez só o recurso que não pôde ser lido', async () => {
    const partial = { ...quiet, inventory: { ...quiet.inventory, warnings: ['Recurso ignorado: \u001b[2Jx'] } };
    const { err } = await watchScript([partial, partial, partial]);
    expect(err).toBe('Aviso: Recurso ignorado: [2Jx\n');
  });
});

describe('leitura incompleta', () => {
  const lost = { ...quiet, inventory: { ...quiet.inventory, unread: [{ id: '//c', name: 'c', kind: 'bucket' as const, part: 'resource' as const }] } };
  const before = scanOf([finding('m', 'media'), finding('c', 'critica')]);

  it('o que some sem ser lido e volta não é corrigido nem novo', async () => {
    const { titles, lines } = await watchScript([before, lost, lost, before]);
    expect(titles).toEqual(['Vigia começou', 'Varredura incompleta']);
    expect(lines[1]).toContain('pode seguir aberto: 1 crítica · 1 recurso sem verificação · aviso enviado');
    expect(lines[3]).toContain('sem mudança');
    expect(lines.join()).not.toMatch(/corrigido|novo/);
  });

  it('conta a correção de verdade quando a leitura volta', async () => {
    const { titles, delivered } = await watchScript([before, lost, quiet]);
    expect(titles.at(-1)).toBe('Corrigido: 1 falha crítica');
    expect(delivered.at(-1)?.body).toContain('Segue aberto: nada grave');
  });
});

it('depois de começar sem enxergar, avisa do que achou, como prometeu', async () => {
  const { titles, delivered } = await watchScript([offline, offline, offline, exposed]);
  expect(delivered[2]?.body).toContain('Crítica: ');
  expect(titles).toEqual(['Vigia não consegue verificar', 'Vigia voltou a verificar', 'Vigia começou']);
});

it('sem conseguir gravar, apaga a memória velha, que calaria a falha que reabrir, e tenta de novo a cada rodada', async () => {
  const calls: string[] = [];
  let full = false;
  const memory: Partial<Memory> = {
    save: () => {
      calls.push(full ? 'cheio' : 'gravou');
      const failed = full;
      full = calls.length === 1;
      return failed ? Promise.reject(new Error('ENOSPC')) : Promise.resolve();
    },
    forget: () => Promise.resolve(void calls.push('apagou')),
  };
  const { err } = await watchScript([exposed, quiet, quiet, quiet], undefined, undefined, memory);
  expect(calls).toEqual(['gravou', 'cheio', 'apagou', 'gravou', 'gravou']);
  expect(err.match(/Não consegui guardar/g)).toHaveLength(1);

  const stuck = await watchScript([quiet], undefined, undefined, { save: () => Promise.reject(new Error('x')), forget: () => Promise.reject(new Error('x')) });
  expect(stuck.err).toContain('apague-o antes de religar o vigia');
});

it('com memória, compara a primeira varredura com o que o celular já sabe', async () => {
  const { titles, saved } = await watchScript([exposed], undefined, exposed);
  expect(titles).toEqual([]);
  expect(saved.map(({ scan }) => scan)).toEqual([exposed]);
});

describe('quando a varredura falha', () => {
  it('espera cada vez mais, avisa uma vez que está cego e uma vez que voltou', async () => {
    const { titles, delivered, waits, err } = await watchScript([quiet, ...Array.from({ length: 6 }, () => offline), quiet]);
    expect(waits.map((ms) => ms / MINUTE)).toEqual([15, 2, 4, 8, 15, 15, 15]);
    expect(titles).toEqual(['Vigia começou', 'Vigia não consegue verificar', 'Vigia voltou a verificar']);
    expect(delivered.map((alert) => alert.urgency)).toEqual(['normal', 'alta', 'normal']);
    // 15 min até a primeira falha, mais as esperas até a varredura boa.
    expect(delivered[2]?.body).toContain('Ficou 1 h 14 min sem verificar');
    expect(err.trimEnd().split('\n')).toHaveLength(6);
    expect(err).toContain('a varredura falhou 3 vezes seguidas. Nova tentativa em 8 min. Motivo: Falha ao consultar a nuvem');
  });

  it('não acorda ninguém por um tropeço curto', async () => {
    const failures = Array.from({ length: BLIND_AFTER - 1 }, () => offline);
    expect((await watchScript([quiet, ...failures, quiet])).titles).toEqual(['Vigia começou']);
  });

  it('conta que ficou cego mesmo se, sem internet, o primeiro aviso não saiu', async () => {
    const { titles, everythingDelivered } = await watchScript([quiet, offline, offline, offline, offline, exposed], (attempt) => attempt === 1 || attempt > 3);
    expect(titles).toEqual(['Vigia começou', 'Vigia voltou a verificar', 'Novo: 1 falha crítica']);
    expect(everythingDelivered).toBe(true);
  });

  it('insiste no aviso de volta até ele chegar', async () => {
    const { titles, lines } = await watchScript([quiet, offline, offline, offline, quiet, quiet], (attempt) => attempt !== 3);
    expect(titles).toEqual(['Vigia começou', 'Vigia não consegue verificar', 'Vigia voltou a verificar']);
    expect(lines.at(-2)).toContain('AVISO NÃO ENTREGUE');
    expect(lines.at(-1)).toContain('sem mudança · aviso enviado');
  });

  it('aguenta falha temporária antes da primeira varredura boa', async () => {
    const { titles, lines } = await watchScript([offline, offline, quiet]);
    expect(titles).toEqual(['Vigia começou']);
    expect(lines).toEqual([expect.stringContaining('começo: 1 menor')]);
  });

  it('para na hora se a primeira varredura esbarra em permissão, mesmo depois de uma falha de rede', async () => {
    await expect(watchScript([denied, quiet])).rejects.toBe(denied);
    await expect(watchScript([offline, denied, quiet])).rejects.toBe(denied);
  });

  it('segue vigiando, e avisa, se a permissão some depois', async () => {
    expect((await watchScript([quiet, denied, denied, denied, quiet])).titles).toEqual(['Vigia começou', 'Vigia não consegue verificar', 'Vigia voltou a verificar']);
  });

  it('resume em uma linha limpa a página de erro que vier no lugar da mensagem', async () => {
    const page = new Error(`<html>\n\u001b[2J${'x'.repeat(5_000)}`);
    const { err } = await watchScript([quiet, page]);
    expect(err.trimEnd().split('\n')).toHaveLength(1);
    expect(err.length).toBeLessThan(400);
    expect(err).not.toContain('\u001b');
  });
});

describe('sentinela vigiar', () => {
  let phone: FakeServer;
  beforeEach(async () => {
    phone = await fakeServer(json(200, { id: 'x', event: 'message' }));
  });
  afterEach(() => phone.close());

  const env = (): Host['env'] => ({ SENTINELA_NTFY_TOPICO: TOPIC, SENTINELA_NTFY_SERVIDOR: phone.url });

  /** Para o vigia depois de tantas esperas, como um Ctrl+C. */
  function stopAfter(rounds: number, overrides: Partial<Host> = {}): Host & { readonly waits: number[] } {
    const stop = new AbortController();
    const host = testHost({ stopSignal: () => stop.signal, ...overrides });
    return {
      ...host,
      sleep: async (ms, signal) => {
        await host.sleep(ms, signal);
        if (host.waits.length >= rounds) stop.abort();
      },
    };
  }

  it('avisa do que mudou no projeto e para limpo no Ctrl+C', async () => {
    const clients = [emptyProject, exposedProject];
    const client = { get: emptyProject.get, post: (url: string, body: unknown) => (clients.shift() ?? exposedProject).post(url, body) };
    const host = stopAfter(3, { env: env(), createClient: () => client });
    const { code, out } = await cli(['vigiar', '--projeto', PROJECT, '--intervalo', '5m', '--avisar', 'ntfy'], host);
    expect(code).toBe(EXIT.ok);
    expect(host.waits).toEqual([5 * MINUTE, 5 * MINUTE, 5 * MINUTE]);
    expect(out).toContain(`Vigiando ${PROJECT} a cada 5 min.`);
    expect(out).toMatch(/Vigia parado\.\n$/);
    expect(phone.received.map((request) => request.body['title'])).toEqual(['Vigia começou', 'Novo: 1 falha crítica']);
  });

  it('não espera uma consulta em andamento para parar', async () => {
    const stop = new AbortController();
    const host = testHost({
      stopSignal: () => stop.signal,
      createClient: () => ({
        get: () => {
          stop.abort();
          return new Promise(() => undefined);
        },
        post: () => new Promise(() => undefined),
      }),
    });
    const { code, out, err } = await cli(['vigiar', '--projeto', PROJECT], host);
    expect({ code, err }).toEqual({ code: EXIT.ok, err: '' });
    expect(out).toMatch(/Vigia parado\.\n$/);
  });

  it('não acumula ouvintes no sinal de parada, que vive o processo inteiro', async () => {
    const stop = new AbortController();
    let mostListeners = 0;
    const host = testHost({ stopSignal: () => stop.signal, createClient: () => emptyProject });
    const watching: Host = {
      ...host,
      sleep: async (ms) => {
        await host.sleep(ms);
        mostListeners = Math.max(mostListeners, getEventListeners(stop.signal, 'abort').length);
        if (host.waits.length >= 50) stop.abort();
      },
    };
    expect((await cli(['vigiar', '--projeto', PROJECT], watching)).code).toBe(EXIT.ok);
    expect(mostListeners).toBe(0);
  });

  describe('memória do que o celular já sabe', () => {
    let home = '';
    beforeEach(async () => {
      home = await mkdtemp(join(tmpdir(), 'sentinela-'));
    });
    afterEach(() => rm(home, { recursive: true, force: true }));

    const folder = (): string => join(home, '.local', 'state', 'sentinela');
    const titles = (): unknown[] => phone.received.map(({ body }) => body['title']);
    const session = (client: Host['createClient'], extra: Host['env'] = {}) =>
      cli(['vigiar', '--projeto', PROJECT, '--avisar', 'ntfy'], stopAfter(1, { env: { ...env(), HOME: home, ...extra }, createClient: client }));

    it('religado, não repete o que já contou, e percebe o que mudou enquanto esteve parado', async () => {
      await session(() => bucketProject());
      await session(() => bucketProject());
      expect(titles()).toEqual(['Vigia começou']);
      await session(() => emptyProject);
      expect(titles().at(-1)).toBe('Corrigido: 1 falha crítica');
    });

    it('lembra, entre uma vez e outra, do que não deu para verificar', async () => {
      await session(() => bucketProject());
      await session(() => bucketProject({ readable: false }));
      await session(() => bucketProject());
      expect(titles()).toEqual(['Vigia começou', 'Varredura incompleta']);
    });

    it('política do projeto que vem vazia não é melhora: o caminho até ele segue em dúvida até voltar ou ser corrigido', async () => {
      const [first = '', lost = '', fixed = ''] = ['Vigia começou', 'Varredura incompleta', 'Corrigido: 1 falha grave'];
      await session(() => machineProject('roles/editor'));
      await session(() => machineProject());
      expect(phone.received.at(-1)?.body['message']).toContain('Pode seguir aberto');
      await session(() => machineProject());
      await session(() => machineProject('roles/editor'));
      expect(titles()).toEqual([first, lost]);
      await session(() => machineProject());
      await session(() => machineProject('roles/viewer'));
      // A mesma leitura incompleta não se repete no mesmo dia.
      expect(titles()).toEqual([first, lost, fixed]);
      expect(phone.received.at(-1)?.body['message']).toContain('Caminhos que já não vão tão longe: 1');
    });

    it('não guarda o que o celular não recebeu', async () => {
      await phone.close();
      phone = await fakeServer(json(403, {}), json(200, { id: 'x', event: 'message' }));
      expect((await session(() => bucketProject())).code).toBe(EXIT.undelivered);
      await session(() => bucketProject());
      expect(titles()).toEqual(['Vigia começou', 'Vigia começou']);
    });

    it('outro tópico é outro celular: não herda o silêncio', async () => {
      await session(() => bucketProject());
      await session(() => bucketProject(), { SENTINELA_NTFY_TOPICO: 'sentinela-bcdfg-hjkmn-pqrst-vwxyz' });
      expect(titles()).toEqual(['Vigia começou', 'Vigia começou']);
      expect(await readdir(folder())).toHaveLength(2);
    });

    it('guarda só para a pessoa, sem o segredo do canal nem os textos dos achados', async () => {
      await session(() => bucketProject());
      const [name = '', ...rest] = await readdir(folder());
      expect(rest).toEqual([]);
      expect(name).toMatch(/^vigia-[0-9a-f]{16}\.json$/);
      expect(await readFile(join(folder(), name), 'utf8')).not.toMatch(/kzqwx|127\.0\.0\.1|LGPD|Art\. |gcloud/);
      if (process.platform !== 'win32') {
        expect((await stat(join(folder(), name))).mode & 0o777).toBe(0o600);
        expect((await stat(folder())).mode & 0o777).toBe(0o700);
      }
    });

    it('não guarda e-mail, projeto, recurso nem IP que se leia, e ainda percebe a troca de dono, a piora e a volta da leitura', async () => {
      const network = `projects/${PROJECT}/global/networks/default`;
      const machine = 'robo-secreto@developer.gserviceaccount.com';
      const compute = (type: string, name: string, data: object) => ({ name: `//compute.googleapis.com/projects/${PROJECT}/${name}`, assetType: `compute.googleapis.com/${type}`, resource: { data: { name, ...data } } });
      const state = (who: string, ports: readonly string[], readable = true) => ({
        get: (url: string) =>
          Promise.resolve({
            assets: url.includes('IAM_POLICY')
              ? []
              : [
                  compute('Instance', 'maquina-secreta', {
                    networkInterfaces: [{ network, accessConfigs: [{ natIP: '203.0.113.77' }] }],
                    serviceAccounts: [{ email: machine, scopes: ['https://www.googleapis.com/auth/cloud-platform'] }],
                  }),
                  compute('Firewall', 'regra-secreta', { network, sourceRanges: ['0.0.0.0/0'], allowed: readable ? [{ IPProtocol: 'tcp', ports }] : 7 }),
                ],
          }),
        post: () =>
          Promise.resolve({
            bindings: [
              { role: 'roles/owner', members: [`user:${who}@example.com`] },
              { role: 'roles/editor', members: [`serviceAccount:${machine}`] },
            ],
          }),
      });
      const PRIVATE = [PROJECT, 'secret', '203.0.113', '@', 'example', 'dona', 'invasora', 'compute.google', 'projects/', TOPIC];
      const states = [state('dona', ['22']), state('dona', ['22']), state('invasora', ['22']), state('invasora', ['22', '3389']), state('invasora', [], false), state('invasora', ['22', '3389'])];
      for (const project of states) {
        await session(() => project);
        const [name = ''] = await readdir(folder());
        const text = await readFile(join(folder(), name), 'utf8');
        for (const secret of PRIVATE) expect(text).not.toContain(secret);
      }
      expect(await readdir(folder())).toHaveLength(1);
      expect(titles()).toEqual(['Vigia começou', 'Novo dono no projeto', 'Piorou: 1 falha grave', 'Varredura incompleta']);
      for (const { body } of phone.received) for (const secret of PRIVATE.slice(0, -1)) expect(JSON.stringify(body['message'])).not.toContain(secret);
    });

    it('o sal muda de um arquivo para outro', async () => {
      await session(() => bucketProject());
      await session(() => bucketProject(), { SENTINELA_NTFY_TOPICO: 'sentinela-bcdfg-hjkmn-pqrst-vwxyz' });
      const texts = await Promise.all((await readdir(folder())).map((name) => readFile(join(folder(), name), 'utf8')));
      const ids = texts.map((text) => (JSON.parse(text) as { scan: ScanResult }).scan.findings[0]?.id);
      expect(new Set(ids).size).toBe(2);
    });

    it('credencial vencida com reinício automático: um aviso por hora, e não um por reinício', async () => {
      const down = { get: () => Promise.reject(denied), post: () => Promise.reject(denied) };
      const start = Date.parse('2026-12-22T12:00:00.000Z');
      for (const minutes of [0, 5, 59, 61, 90]) {
        const host = testHost({ env: { ...env(), HOME: home }, createClient: () => down, now: () => new Date(start + minutes * MINUTE) });
        expect((await cli(['vigiar', '--projeto', PROJECT, '--avisar', 'ntfy'], host)).code).toBe(EXIT.failure);
      }
      expect(titles()).toEqual(['Vigia parou', 'Vigia parou']);
      await session(() => emptyProject);
      expect(titles().at(-1)).toBe('Vigia começou');
    });

    it('avisos atrasados sobrevivem a um reinício', async () => {
      const accept = json(200, { id: 'x', event: 'message' });
      await phone.close();
      phone = await fakeServer(accept, json(403, {}), accept);
      await session(() => emptyProject);
      await session(() => bucketProject());
      await session(() => emptyProject);
      expect(titles()).toEqual(['Vigia começou', 'Novo: 1 falha crítica', 'Atraso. Novo: 1 falha crítica']);
    });

    it('pasta aberta aos outros: fecha, não confia no que havia e recomeça', async () => {
      if (process.platform === 'win32') return;
      await session(() => bucketProject());
      await chmod(folder(), 0o777);
      const { err } = await session(() => bucketProject());
      expect(err).toContain('outros usuários do computador podiam mudar o arquivo');
      expect((await stat(folder())).mode & 0o777).toBe(0o700);
      expect(titles()).toEqual(['Vigia começou', 'Vigia recomeçou do zero']);
    });

    it('algo que não é arquivo no lugar da memória não trava o vigia', async () => {
      if (process.platform === 'win32') return;
      await session(() => bucketProject());
      const file = join(folder(), (await readdir(folder()))[0] ?? '');
      await rm(file);
      execFileSync('mkfifo', [file]);
      expect((await session(() => bucketProject())).err).toContain('não é o que o vigia gravou');
      expect(titles().at(-1)).toBe('Vigia recomeçou do zero');
    });

    it('a tela não mostra o nome do arquivo nem a pasta do usuário', async () => {
      const { out } = await session(() => bucketProject());
      expect(out).toContain('fica em ~/.local/state/sentinela, em códigos.');
      expect(out).not.toMatch(/vigia-[0-9a-f]/);
      expect(out).not.toContain(home);
    });

    it.each([
      ['estragado', () => '{"format":1', 'estragado'],
      ['de outra versão', (text: string) => text.replace('"SEN-VM-001",', ''), 'outra versão'],
    ])('arquivo %s: diz na tela e avisa de novo', async (_name, spoil, message) => {
      await session(() => bucketProject());
      const file = join(folder(), (await readdir(folder()))[0] ?? '');
      await writeFile(file, spoil(await readFile(file, 'utf8')));
      expect((await session(() => bucketProject())).err).toContain(message);
      expect(titles()).toEqual(['Vigia começou', 'Vigia recomeçou do zero']);
    });

    it('sem conseguir gravar, segue vigiando e reclama uma vez', async () => {
      await writeFile(join(home, 'arquivo'), '');
      const host = stopAfter(3, { env: { ...env(), XDG_STATE_HOME: join(home, 'arquivo') }, createClient: () => emptyProject });
      const { code, err } = await cli(['vigiar', '--projeto', PROJECT, '--avisar', 'ntfy'], host);
      expect(code).toBe(EXIT.ok);
      expect(err.match(/Não consegui guardar/g)).toHaveLength(1);
      // O erro do sistema traria o caminho completo.
      expect(err).not.toContain(home);
    });

    it('a demonstração não usa a memória', async () => {
      await cli(['vigiar', '--demo', '--avisar', 'ntfy'], testHost({ env: { ...env(), HOME: home } }));
      expect(await readdir(home)).toEqual([]);
    });
  });

  it('avisa a piora de um bucket que passou de leitura para controle', async () => {
    const client = changing(bucketProject(), bucketProject({ roles: ['roles/storage.objectViewer', 'roles/storage.admin'] }));
    const { out } = await cli(['vigiar', '--projeto', PROJECT, '--avisar', 'ntfy'], stopAfter(2, { env: env(), createClient: () => client }));
    expect(phone.received.map(({ body }) => body['title'])).toEqual(['Vigia começou', 'Piorou: 1 falha crítica']);
    expect(out).toContain('piorou: 1 crítica');
  });

  it('avisa quando o dono do projeto é trocado, sem dizer o nome no celular', async () => {
    const owned = (who: string) => ({ ...emptyProject, post: () => Promise.resolve({ bindings: [{ role: 'roles/owner', members: [`user:${who}@example.com`] }] }) });
    const client = changing(owned('dona'), owned('outra'));
    const { out } = await cli(['vigiar', '--projeto', PROJECT, '--avisar', 'ntfy'], stopAfter(2, { env: env(), createClient: () => client }));
    expect(phone.received.map(({ body }) => body['title'])).toEqual(['Vigia começou', 'Novo dono no projeto']);
    expect(JSON.stringify(phone.received.map(({ body }) => body['message']))).not.toMatch(/example|outra/);
    expect(out).toContain('DONO NOVO: 1');
  });

  it.each([[[]], [['--avisar', 'ntfy']]])('sai com 3 quando para logo depois de uma varredura que falhou (%j)', async (channel) => {
    const down = { get: () => Promise.reject(offline), post: () => Promise.reject(offline) };
    const { code, err } = await cli(['vigiar', '--projeto', PROJECT, ...channel], stopAfter(4, { env: env(), createClient: () => down }));
    expect(code).toBe(EXIT.failure);
    expect(err).toContain('a última varredura falhou');
  });

  it('sem pasta para a memória, diz que vai recomeçar do zero', async () => {
    const watching = (argv: string[], extra: Host['env'] = {}) =>
      cli(['vigiar', ...argv], stopAfter(1, { env: { ...env(), ...extra }, createClient: () => emptyProject }));
    const warning = 'se o vigia for religado, ele começa do zero';
    expect((await watching(['--projeto', PROJECT, '--avisar', 'ntfy'])).err).toContain(warning);
    // Sem canal ou na demonstração não há memória para perder.
    expect((await watching(['--projeto', PROJECT])).err).not.toContain(warning);
    expect((await watching(['--demo', '--avisar', 'ntfy'])).err).not.toContain(warning);
  });

  it('depois do prazo, para de consultar a nuvem', async () => {
    let calls = 0;
    let expire = (): void => undefined;
    const signals = new Set<AbortSignal | undefined>();
    const endless = {
      post: emptyProject.post,
      get: async (_url: string, signal?: AbortSignal) => {
        calls += 1;
        signals.add(signal);
        if (calls === 6) expire();
        await new Promise((resolve) => setTimeout(resolve, 2));
        return { nextPageToken: 'mais' };
      },
    };
    const host = stopAfter(1, {
      createClient: () => endless,
      startTimer: (_ms, onExpire) => {
        expire = onExpire;
        return () => undefined;
      },
    });
    expect((await cli(['vigiar', '--projeto', PROJECT], host)).err).toContain('passou de 10 min');
    const atDeadline = calls;
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(calls).toBe(atDeadline);
    expect([...signals].every((signal) => signal?.aborted === true)).toBe(true);
  });

  it('login travado conta como falha, e a tentativa seguinte começa de um cliente novo', async () => {
    const never = (): Promise<never> => new Promise(() => undefined);
    const clients = [{ get: never, post: never }, emptyProject];
    let stuck = true;
    const host = stopAfter(2, {
      createClient: () => clients.shift() ?? emptyProject,
      startTimer: (_ms, onExpire) => {
        if (stuck) onExpire();
        stuck = false;
        return () => undefined;
      },
    });
    const { code, out, err } = await cli(['vigiar', '--projeto', PROJECT], host);
    expect(err).toContain('passou de 10 min sem terminar');
    expect(out).toContain('começo: ');
    expect(code).toBe(EXIT.ok);
  });

  it('com a tela fechada, encerra o laço sem cortar o aviso que está a caminho', async () => {
    const closed = new AbortController();
    await phone.close();
    phone = await fakeServer((response) => {
      closed.abort();
      setTimeout(() => {
        json(200, { id: 'x', event: 'message' })(response);
      }, 50);
    });
    const host = testHost({ env: env(), createClient: () => exposedProject, outputClosed: closed.signal });
    const { code, out } = await cli(['vigiar', '--projeto', PROJECT, '--avisar', 'ntfy'], host);
    expect(code).toBe(EXIT.ok);
    expect(out).toContain('aviso enviado');
    expect(host.waits).toEqual([INTERVAL]);
  });

  it('sai com falha, sem esperar, quando a primeira varredura esbarra em permissão', async () => {
    const host = testHost({ env: env(), createClient: () => ({ get: () => Promise.reject(denied), post: () => Promise.reject(denied) }) });
    const { code, err } = await cli(['vigiar', '--projeto', PROJECT, '--avisar', 'ntfy'], host);
    expect(code).toBe(EXIT.failure);
    // Sem HOME neste teste: o vigia também diz que não vai lembrar de nada.
    expect(err).toMatch(/^Sem pasta pessoal .*\nSem permissão\.\n$/);
    expect(host.waits).toEqual([]);
    // Antes calava. Religado sozinho com a credencial vencida, ninguém saberia que ele parou.
    expect(phone.received.map(({ body }) => body['title'])).toEqual(['Vigia parou']);
    expect(JSON.stringify(phone.received[0]?.body)).not.toContain('permissão');
  });

  it('sai com o código do aviso quando algo ficou por entregar', async () => {
    await phone.close();
    phone = await fakeServer(json(403, {}));
    const { code, out, err } = await cli(['vigiar', '--demo', '--avisar', 'ntfy'], testHost({ env: env() }));
    expect(code).toBe(EXIT.undelivered);
    expect(out).toContain('AVISO NÃO ENTREGUE');
    expect(err).toMatch(/Atenção: há aviso que não chegou ao celular\.\n$/);
  });

  it.each(['1m', '4m', '299s', '25h', '0m', '15', 'já'])('recusa o intervalo %s num projeto real', async (interval) => {
    const { code, err } = await cli(['vigiar', '--projeto', PROJECT, '--intervalo', interval]);
    expect(code).toBe(EXIT.usage);
    expect(err).toContain('--intervalo vai de 5 min a 24 h');
  });

  it('na demonstração, termina sozinho e avisa o problema e o conserto, sempre dizendo que é inventado', async () => {
    const host = testHost({ env: env() });
    const { code, out } = await cli(['vigiar', '--demo', '--avisar', 'ntfy'], host);
    expect(code).toBe(EXIT.ok);
    expect(host.waits.length).toBeGreaterThan(1);
    expect(host.waits.every((ms) => ms === 4_000)).toBe(true);
    expect(out).toMatch(/Fim da demonstração\.\n$/);

    const alerts = phone.received.map((request) => request.body);
    expect(alerts.length).toBeGreaterThanOrEqual(3);
    for (const alert of alerts) {
      expect(alert['title']).toMatch(/^Demo\. /);
      expect(alert['message']).toContain('Demonstração com dados inventados');
    }
    expect(alerts.at(0)).toMatchObject({ title: 'Demo. Vigia começou', priority: 3, tags: ['eyes'] });
    expect(alerts.at(1)).toMatchObject({ priority: 4 });
    expect(alerts.at(-1)).toMatchObject({ priority: 3, title: expect.stringMatching(/Corrigido|Fechado/) as string });
  });

  it('funciona sem canal, só na tela', async () => {
    const { code, out } = await cli(['vigiar', '--demo', '--intervalo', '1s']);
    expect(code).toBe(EXIT.ok);
    expect(out).toContain('Sem --avisar');
    expect(out).toContain('sem mudança');
    expect(out).not.toContain('aviso enviado');
  });
});
