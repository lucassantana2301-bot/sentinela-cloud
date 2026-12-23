import { describe, expect, it } from 'vitest';
import { GcpAccessError } from '@sentinela/provider-gcp';
import { formatDuration, parseDuration } from '../src/duration.js';
import { isTemporary } from '../src/failure.js';

const access = (cause: unknown): Error => new GcpAccessError('x', { cause });
const withFields = (fields: object): Error => Object.assign(new Error('x'), fields);

describe('falha temporária ou configuração errada', () => {
  it.each<[string, unknown, boolean]>([
    ['HTTP 503', access(withFields({ status: 503 })), true],
    ['HTTP 429', access(withFields({ status: 429 })), true],
    ['HTTP 500 na resposta', access(withFields({ response: { status: 500 } })), true],
    ['DNS fora do ar', access(withFields({ code: 'ENOTFOUND' })), true],
    ['conexão recusada, embrulhada duas vezes', access(new TypeError('fetch failed', { cause: withFields({ code: 'ECONNREFUSED' }) })), true],
    ['tempo esgotado', access(withFields({ code: 'TimeoutError' })), true],
    ['HTTP 401', access(withFields({ status: 401 })), false],
    ['HTTP 403', access(withFields({ status: 403 })), false],
    ['HTTP 404', access(withFields({ status: 404 })), false],
    ['credencial recusada, mesmo com rede ruim por baixo', access(withFields({ status: 400, cause: { code: 'ECONNRESET' } })), false],
    ['sem credencial', access(new Error('Could not load the default credentials.')), false],
    ['certificado inválido', access(withFields({ code: 'CERT_HAS_EXPIRED' })), false],
    ['resposta em formato inesperado', new Error('ZodError'), false],
    ['o que não se reconhece', 'texto solto', false],
  ])('%s', (_name, error, expected) => {
    expect(isTemporary(error)).toBe(expected);
  });

  it('não se perde numa causa circular', () => {
    const loop = new Error('x');
    loop.cause = loop;
    expect(isTemporary(loop)).toBe(false);
  });
});

it.each([
  ['30s', 30_000, '30 s'],
  ['15m', 900_000, '15 min'],
  ['1h', 3_600_000, '1 h'],
  ['90m', 5_400_000, '1 h 30 min'],
])('lê e escreve a duração %s', (text, ms, label) => {
  expect(parseDuration(text)).toBe(ms);
  expect(formatDuration(ms)).toBe(label);
});

it.each(['', '15', 'm', '-5m', '1.5h', '15 m', '5d', '999999m'])('recusa a duração %j', (text) => {
  expect(parseDuration(text)).toBeUndefined();
});
