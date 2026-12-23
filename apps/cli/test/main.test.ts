import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fakeServer, json } from '../../../packages/notify/test/fake-server.js';
import { EXIT } from '../src/exit.js';
import { TOPIC } from './support.js';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));

it('não confunde saída fechada, como em "| head", com achado', async () => {
  const child = spawn(process.execPath, [MAIN, 'regras'], { env: {} });
  let err = '';
  child.stderr.setEncoding('utf8').on('data', (text: string) => (err += text));
  child.stdout.destroy();
  expect(await once(child, 'close')).toEqual([EXIT.failure, null]);
  expect(err).toBe('');
});

it('termina de entregar o aviso mesmo com a saída fechada, e sai com 3', async () => {
  const phone = await fakeServer((response) => {
    setTimeout(() => {
      json(200, { id: 'x', event: 'message' })(response);
    }, 200);
  });
  try {
    const env = { SENTINELA_NTFY_TOPICO: TOPIC, SENTINELA_NTFY_SERVIDOR: phone.url };
    const child = spawn(process.execPath, [MAIN, 'varrer', '--demo', '--avisar', 'ntfy'], { env });
    let err = '';
    child.stderr.setEncoding('utf8').on('data', (text: string) => (err += text));
    child.stdout.destroy();
    expect(await once(child, 'close')).toEqual([EXIT.failure, null]);
    // A confirmação só aparece depois da resposta do servidor.
    expect(err).toContain('Aviso enviado por ntfy.');
  } finally {
    await phone.close();
  }
});

// O limite de tamanho do processo faz a gravação falhar no meio, como um disco cheio.
it.skipIf(process.platform === 'win32')('gravação que falha no meio não deixa arquivo pela metade, e não toca no que já existia', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sentinela-'));
  try {
    const save = async (name: string): Promise<{ code: unknown; err: string }> => {
      const command = `ulimit -f 4; exec "$0" "$1" varrer --demo --formato json --saida "$2"`;
      const child = spawn('bash', ['-c', command, process.execPath, MAIN, join(dir, name)], { env: {} });
      let err = '';
      child.stderr.setEncoding('utf8').on('data', (text: string) => (err += text));
      child.stdout.resume();
      const [code] = await once(child, 'close');
      return { code, err };
    };
    const failed = await save('novo.json');
    expect(failed.code).toBe(EXIT.failure);
    expect(failed.err).toContain('não pôde ser gravado (EFBIG)');
    expect(await readdir(dir)).toEqual([]);

    await writeFile(join(dir, 'antigo.json'), 'meu');
    expect((await save('antigo.json')).err).toContain('já existe');
    expect(await readFile(join(dir, 'antigo.json'), 'utf8')).toBe('meu');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// No Windows, kill() derruba o processo sem passar pelo sinal.
describe.skipIf(process.platform === 'win32')('o processo para limpo no meio da espera', () => {
  it.each(['SIGINT', 'SIGTERM'] as const)('com %s, mesmo repetido', async (signal) => {
    const child = spawn(process.execPath, [MAIN, 'vigiar', '--demo', '--intervalo', '1h'], { env: {} });
    let out = '';
    child.stdout.setEncoding('utf8').on('data', (text: string) => {
      out += text;
      // Outra vez a cada saída, inclusive a da parada: o npm repassa o Ctrl+C que o terminal já entregou.
      if (out.includes('começo')) child.kill(signal);
    });
    expect(await once(child, 'close')).toEqual([0, null]);
    expect(out).toMatch(/Vigia parado\.\n$/);
  });
});
