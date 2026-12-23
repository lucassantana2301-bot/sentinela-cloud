import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { test as base, expect } from '@playwright/test';
import { Panel } from './panel.js';

const SITE = fileURLToPath(new URL('../apps/web/out', import.meta.url));
const CLI = fileURLToPath(new URL('../apps/cli/dist/main.js', import.meta.url));
export const ORIGIN = 'http://localhost';
/** A mesma subpasta usada no build do site. */
const HOME = `${process.env['SENTINELA_BASE_PATH'] ?? ''}/`;

interface Fixtures {
  /** Todo endereço que a página pediu, na ordem. */
  readonly requests: readonly string[];
  /** O painel aberto, na demonstração. O teste falha se a página registrar um erro. */
  readonly panel: Panel;
  /** Grava uma varredura feita pela CLI de verdade e devolve o caminho do arquivo. */
  readonly scanFile: (project: string) => string;
  /** O mesmo, com a demonstração da AWS. */
  readonly awsScanFile: string;
}

export const test = base.extend<Fixtures>({
  requests: async ({ page }, use) => {
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));
    page.on('websocket', (socket) => requests.push(socket.url()));
    await use(requests);
  },

  panel: async ({ page, requests }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
    await serveFromDisk(page);
    await page.goto(ORIGIN + HOME, { waitUntil: 'networkidle' });
    expect(requests.length).toBeGreaterThan(1);
    const panel = new Panel(page);
    // A cena chega depois da primeira pintura. Só com ela na tela a página terminou de carregar.
    await expect(panel.mapNodes.first()).toBeVisible();
    await use(panel);
    expect(errors).toEqual([]);
  },

  // O Playwright exige um padrão no primeiro parâmetro, mesmo sem usar nada dele.
  // eslint-disable-next-line no-empty-pattern
  scanFile: async ({}, use) => {
    // Fora da pasta de resultados: ela leva o título do teste, e o Chromium não abre caminho com acento se o sistema não usa UTF-8.
    const folder = mkdtempSync(join(tmpdir(), 'sentinela-'));
    await use((project) => {
      const file = join(folder, `${project}.json`);
      const demo = execFileSync(process.execPath, [CLI, 'varrer', '--demo', '--formato', 'json'], { encoding: 'utf8' });
      writeFileSync(file, demo.replaceAll('loja-exemplo-demo', project));
      return file;
    });
    rmSync(folder, { recursive: true });
  },

  // eslint-disable-next-line no-empty-pattern
  awsScanFile: async ({}, use) => {
    const folder = mkdtempSync(join(tmpdir(), 'sentinela-'));
    const file = join(folder, 'aws.json');
    // A linha de comando avisa que a AWS é experimental na saída de erro, que aqui não interessa.
    writeFileSync(file, execFileSync(process.execPath, [CLI, 'varrer', '--aws', '--demo', '--formato', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
    await use(file);
    rmSync(folder, { recursive: true });
  },
});

/** Sem servidor: cada pedido é respondido com o arquivo do site, e o que for para fora é barrado aqui. */
async function serveFromDisk(page: Page): Promise<void> {
  if (!existsSync(SITE)) throw new Error('Gere o site antes: npm run web:build');
  await page.route('**/*', async (route) => {
    const { origin, pathname } = new URL(route.request().url());
    const file = join(SITE, pathname === HOME ? 'index.html' : pathname.slice(HOME.length));
    const isOurs = origin === ORIGIN && pathname.startsWith(HOME) && existsSync(file);
    await (isOurs ? route.fulfill({ path: file }) : route.abort());
  });
}
