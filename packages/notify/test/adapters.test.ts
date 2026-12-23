import { inspect } from 'node:util';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Alert, DeliveryOptions, Notifier } from '@sentinela/notify';
import {
  createNtfyNotifier,
  createTelegramNotifier,
  NotifyConfigError,
  NotifyDeliveryError,
  randomTopic,
} from '@sentinela/notify';
import type { FakeServer, Reply } from './fake-server.js';
import { fakeServer, hangUp, json, silence } from './fake-server.js';

const TOPIC = 'sentinela-kzqwx-rtvbn-mhgfd-pskjc';
// Inventados e montados aos pedaços: inteiros, fariam o gitleaks da CI acusar vazamento.
const NTFY_TOKEN = `tk_${'segredo'.repeat(4)}`;
const BOT_TOKEN = `123456789:AA${'segredo'.repeat(5)}`;
const alert: Alert = { title: 'Novo: 1 falha crítica', body: 'Pontuação: 92 → 72', urgency: 'alta' };

const ntfyOk = json(200, { id: 'x', event: 'message', topic: TOPIC });
const telegramOk = json(200, { ok: true, result: { message_id: 1 } });

let server: FakeServer;
afterEach(async () => {
  vi.unstubAllGlobals();
  await server.close();
});

/** Registra as esperas em vez de esperar. */
function patience() {
  const waits: number[] = [];
  return { waits, sleep: (ms: number) => Promise.resolve(void waits.push(ms)) };
}

type Create = (url: string, options?: DeliveryOptions) => Notifier;
const ntfy: Create = (url, options) => createNtfyNotifier({ topic: TOPIC, server: url, token: NTFY_TOKEN }, options);
const telegram: Create = (url, options) => createTelegramNotifier({ token: BOT_TOKEN, chat: '-1001234567890', server: url }, options);

async function failureOf(create: Create, replies: readonly Reply[], options: DeliveryOptions = {}) {
  server = await fakeServer(...replies);
  const { waits, sleep } = patience();
  const error: unknown = await create(server.url, { sleep, ...options }).send(alert).catch((reason: unknown) => reason);
  if (!(error instanceof NotifyDeliveryError)) throw new Error(`esperava NotifyDeliveryError, veio ${String(error)}`);
  return { error, waits, attempts: server.received.length };
}

describe('ntfy', () => {
  it('publica em JSON na raiz do servidor, com acentos e token no cabeçalho', async () => {
    server = await fakeServer(ntfyOk);
    await ntfy(server.url).send(alert);
    expect(server.received).toHaveLength(1);
    expect(server.received[0]).toMatchObject({
      method: 'POST',
      path: '/',
      headers: { authorization: `Bearer ${NTFY_TOKEN}`, 'content-type': 'application/json' },
      body: { topic: TOPIC, title: alert.title, message: alert.body, priority: 4, tags: ['rotating_light'] },
    });
  });

  it('não aceita recibo de outro tópico: o aviso foi parar em outro lugar', async () => {
    const { error } = await failureOf(ntfy, [json(200, { id: 'x', event: 'message', topic: 'outro' })]);
    expect(error.reason).toBe('unexpected-response');
  });

  it('o aviso de início não chega com ícone de "certo"', async () => {
    server = await fakeServer(ntfyOk);
    await ntfy(server.url).send({ ...alert, urgency: 'normal', icon: 'olhos' });
    expect(server.received[0]?.body).toMatchObject({ tags: ['eyes'], priority: 3 });
  });

  it('usa a prioridade padrão na boa notícia e não inventa cabeçalho sem token', async () => {
    server = await fakeServer(ntfyOk);
    await createNtfyNotifier({ topic: TOPIC, server: server.url }).send({ ...alert, urgency: 'normal' });
    expect(server.received[0]?.body).toMatchObject({ priority: 3 });
    expect(server.received[0]?.headers).not.toHaveProperty('authorization');
  });
});

describe('Telegram', () => {
  it('envia o texto para a conversa, com o título em negrito', async () => {
    server = await fakeServer(telegramOk);
    await telegram(server.url).send(alert);
    expect(server.received[0]).toMatchObject({
      method: 'POST',
      path: `/bot${BOT_TOKEN}/sendMessage`,
      body: {
        chat_id: -1001234567890,
        text: `${alert.title}\n\n${alert.body}`,
        entities: [{ type: 'bold', offset: 0, length: alert.title.length }],
        disable_notification: false,
      },
    });
  });

  it('entrega a boa notícia sem som', async () => {
    server = await fakeServer(telegramOk);
    await telegram(server.url).send({ ...alert, urgency: 'normal' });
    expect(server.received[0]?.body).toMatchObject({ disable_notification: true });
  });

  it('respeita a espera que o Telegram pede no corpo da resposta', async () => {
    server = await fakeServer(json(429, { ok: false, parameters: { retry_after: 7 } }), telegramOk);
    const { waits, sleep } = patience();
    await telegram(server.url, { sleep }).send(alert);
    expect(waits).toEqual([7_000]);
  });
});

describe.each([
  ['ntfy', ntfy, ntfyOk],
  ['Telegram', telegram, telegramOk],
] as const)('entrega por %s', (channel, create, accepted) => {
  it.each([
    ['queda de conexão', hangUp],
    ['HTTP 503', json(503, {})],
    ['HTTP 429', json(429, {})],
  ])('tenta de novo depois de %s', async (_name, reply) => {
    server = await fakeServer(reply, reply, accepted);
    const { waits, sleep } = patience();
    await create(server.url, { sleep }).send(alert);
    expect(waits).toEqual([1_000, 2_000]);
  });

  it('desiste na terceira tentativa', async () => {
    const { error, attempts, waits } = await failureOf(create, [json(500, {})]);
    expect({ attempts, waits }).toEqual({ attempts: 3, waits: [1_000, 2_000] });
    expect(error).toMatchObject({ reason: 'server-error', status: 500 });
    expect(error.message).toContain(channel);
  });

  it.each([
    [400, 'rejected'],
    [401, 'rejected'],
    [403, 'rejected'],
    [404, 'rejected'],
  ])('não insiste quando o serviço recusa com %i', async (status, reason) => {
    const { error, attempts } = await failureOf(create, [json(status, {})]);
    expect(attempts).toBe(1);
    expect(error).toMatchObject({ reason, status });
  });

  it('respeita o Retry-After em segundos e em data', async () => {
    const inFiveSeconds = new Date(Date.now() + 5_000).toUTCString();
    server = await fakeServer(json(429, {}, { 'Retry-After': '12' }), json(503, {}, { 'Retry-After': inFiveSeconds }), accepted);
    const { waits, sleep } = patience();
    await create(server.url, { sleep }).send(alert);
    expect(waits[0]).toBe(12_000);
    expect(waits[1]).toBeGreaterThan(2_000);
    expect(waits[1]).toBeLessThanOrEqual(5_000);
  });

  it('não insiste antes da hora quando a espera pedida passa do limite', async () => {
    const { error, attempts, waits } = await failureOf(create, [json(429, {}, { 'Retry-After': '3600' })]);
    expect({ attempts, waits }).toEqual({ attempts: 1, waits: [] });
    expect(error.reason).toBe('rate-limited');
    expect(error.message).toContain('3600 s');
  });

  it('não segue redirecionamento, para não levar o segredo a outro endereço', async () => {
    const other = await fakeServer(accepted);
    try {
      const { error, attempts } = await failureOf(create, [json(307, {}, { Location: `${other.url}/` })]);
      expect(attempts).toBe(1);
      expect(error.reason).toBe('redirected');
      expect(other.received).toEqual([]);
    } finally {
      await other.close();
    }
  });

  it('não confunde página de login de Wi-Fi com aviso entregue', async () => {
    const loginPage: Reply = (response) => response.writeHead(200, { 'Content-Type': 'text/html' }).end('<html>Entre</html>');
    const { error, attempts } = await failureOf(create, [loginPage]);
    expect(attempts).toBe(1);
    expect(error.reason).toBe('unexpected-response');
  });

  it('não enche a memória com uma resposta pequena que se expande em gigabytes', async () => {
    const zeros = gzipSync(Buffer.alloc(16 * 1024 * 1024));
    const bomb: Reply = (response) =>
      response.writeHead(200, { 'Content-Encoding': 'gzip' }).end(Buffer.concat(Array.from({ length: 32 }, () => zeros)));
    const before = process.memoryUsage().rss;
    const { error, attempts } = await failureOf(create, [bomb]);
    expect(attempts).toBe(1);
    expect(error.reason).toBe('unexpected-response');
    expect(process.memoryUsage().rss - before).toBeLessThan(200 * 1024 * 1024);
  });

  it('desiste de um servidor que não responde', async () => {
    const { error, attempts } = await failureOf(create, [silence], { timeoutMs: 40 });
    expect(attempts).toBe(3);
    expect(error.reason).toBe('timeout');
  });

  it('para no meio do envio quando pedem', async () => {
    const stop = new AbortController();
    const { error, attempts } = await failureOf(create, [
      (response) => {
        stop.abort();
        silence(response);
      },
    ], { signal: stop.signal });
    expect(attempts).toBe(1);
    expect(error.reason).toBe('cancelled');
  });

  it('para durante a espera entre tentativas', async () => {
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 50);
    const { error, attempts } = await failureOf(create, [json(429, {}, { 'Retry-After': '30' })], { signal: stop.signal, sleep: undefined });
    expect(attempts).toBe(1);
    expect(error.reason).toBe('cancelled');
  });
});

describe.each([
  ['ntfy', ntfy],
  ['Telegram', telegram],
] as const)('segredos do %s nunca aparecem no erro', (_channel, create) => {
  const SECRETS = `/bot${BOT_TOKEN}/sendMessage Bearer ${NTFY_TOKEN} ${TOPIC}`;

  function expectNoSecret(error: unknown): void {
    expect(error).toBeInstanceOf(NotifyDeliveryError);
    const everything = inspect(error, { depth: 10, showHidden: true });
    for (const secret of ['AAsegredo', 'tk_segredo', 'kzqwx']) expect(everything).not.toContain(secret);
    expect(error).not.toHaveProperty('cause');
  }

  it.each([200, 302, 400, 401, 403, 404, 429, 500])('quando o serviço os repete na resposta HTTP %i', async (status) => {
    const { error } = await failureOf(create, [json(status, { ok: false, description: SECRETS, error: SECRETS }, { Location: `/${BOT_TOKEN}` })]);
    expectNoSecret(error);
  });

  it('quando o fetch os põe no próprio erro, como faz com URL ou cabeçalho que recusa', async () => {
    const cause = Object.assign(new Error(SECRETS), { code: SECRETS });
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError(SECRETS, { cause })));
    const { error } = await failureOf(create, [hangUp]);
    expect(error.reason).toBe('network');
    expectNoSecret(error);
  });

  it('quando a conexão é recusada, e o código da falha ajuda a entender', async () => {
    const closed = await fakeServer(hangUp);
    await closed.close();
    const error: unknown = await create(closed.url, patience()).send(alert).catch((reason: unknown) => reason);
    expect(error).toMatchObject({ reason: 'network', message: expect.stringContaining('(ECONNREFUSED)') as string });
    expectNoSecret(error);
  });
});

describe('configuração', () => {
  const issuesOf = (create: () => unknown): string => {
    try {
      create();
    } catch (error) {
      if (error instanceof NotifyConfigError) return error.message;
      throw error;
    }
    throw new Error('esperava recusa');
  };

  it.each([
    ['vazio', undefined, 'Falta o nome'],
    ['com espaço', 'topico com espaço e acento', 'letras sem acento'],
    ['com barra, que mudaria o endereço', 'sentinela/kzqwxrtvbnmhgfd', 'letras sem acento'],
    ['longo demais', 'kzqwxrtvbn'.repeat(7), 'letras sem acento'],
    ['curto', 'kzqwxrtvbnmhgfd', 'Fácil de adivinhar'],
    ['repetitivo', 'abababababababababab', 'Fácil de adivinhar'],
    ['óbvio para quem conhece a ferramenta', 'sentinela-cloud-alertas', 'Fácil de adivinhar'],
  ])('recusa tópico %s', (_name, topic, expected) => {
    expect(issuesOf(() => createNtfyNotifier({ topic }))).toContain(expected);
  });

  it('sugere um tópico sorteado que ela mesma aceita', () => {
    const suggestion = /sentinela-[a-z-]+$/.exec(issuesOf(() => createNtfyNotifier({ topic: 'casa' })))?.[0];
    expect(() => createNtfyNotifier({ topic: suggestion })).not.toThrow();
  });

  it.each([
    'http://ntfy.exemplo.com',
    'http://localhost.exemplo.com',
    'http://127.0.0.1.exemplo.com',
    'https://ntfy.sh/meu-topico',
    'https://usuario:senha@ntfy.sh',
    'https://ntfy.sh/?auth=x',
    'ftp://ntfy.sh',
    'ntfy.sh',
    '',
  ])('recusa o servidor %j', (address) => {
    expect(issuesOf(() => createNtfyNotifier({ topic: TOPIC, server: address }))).toContain('https');
    expect(issuesOf(() => createTelegramNotifier({ token: BOT_TOKEN, chat: '1', server: address }))).toContain('https');
  });

  it.each(['https://ntfy.exemplo.com', 'https://ntfy.exemplo.com:8443/', 'http://localhost:8080', 'http://127.0.0.1:8080'])(
    'aceita o servidor %s',
    (address) => {
      expect(() => createNtfyNotifier({ topic: TOPIC, server: address })).not.toThrow();
    },
  );

  it('recusa sem repetir o valor, que pode ser segredo', () => {
    const wrongTokens = [`${BOT_TOKEN}/../x`, `${BOT_TOKEN}\n`, 'AAsegredo'];
    for (const token of wrongTokens) {
      expect(issuesOf(() => createTelegramNotifier({ token, chat: '1' }))).not.toContain('AAsegredo');
    }
    expect(issuesOf(() => createNtfyNotifier({ topic: TOPIC, token: `${NTFY_TOKEN}\nX-Outro: 1` }))).not.toContain('tk_');
  });

  it('aponta todos os campos errados de uma vez e recusa canal público', () => {
    const message = issuesOf(() => createTelegramNotifier({ token: undefined, chat: '@canal_publico' }));
    expect(message).toContain('token: Falta');
    expect(message).toContain('chat: Use o número');
  });
});

it('sorteia tópicos diferentes, no formato aceito', () => {
  const topics = Array.from({ length: 200 }, randomTopic);
  expect(new Set(topics).size).toBe(200);
  for (const topic of topics) {
    expect(topic).toMatch(/^sentinela(-[bcdfghjkmnpqrstvwxyz]{5}){4}$/);
    expect(() => createNtfyNotifier({ topic })).not.toThrow();
  }
});
