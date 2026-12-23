import { expect } from '@playwright/test';
import { ORIGIN, test } from './fixtures.js';

test('abre na varredura mais recente da demonstração', async ({ panel }) => {
  const latest = panel.columns.last();
  await expect(latest).toHaveAttribute('aria-pressed', 'true');
  expect(await panel.score()).toBe(await panel.scoreOf(latest));
});

test('escolher outra data na evolução muda a nota', async ({ panel }) => {
  const oldest = panel.columns.first();
  const score = await panel.scoreOf(oldest);
  expect(score).not.toBe(await panel.score());

  await oldest.click();

  await expect.poll(() => panel.score()).toBe(score);
});

test('simular uma correção interrompe um caminho e sobe a nota', async ({ panel }) => {
  const before = await panel.score();
  await expect(panel.brokenPaths).toHaveCount(0);

  await panel.pathFixes.first().check();

  await expect(panel.brokenPaths).not.toHaveCount(0);
  expect(await panel.score()).toBeGreaterThan(before);

  await panel.undoAll.click();

  await expect(panel.brokenPaths).toHaveCount(0);
  expect(await panel.score()).toBe(before);
});

test('abrir e explorar um arquivo do disco não gera pedido de rede', async ({ panel, requests, scanFile }, testInfo) => {
  const toLoadThePage = [...requests];
  await testInfo.attach('endereços acessados', { body: toLoadThePage.join('\n'), contentType: 'text/plain' });
  expect(toLoadThePage.filter((url) => !url.startsWith(`${ORIGIN}/`))).toEqual([]);

  await panel.open(scanFile('minha-loja'));

  await expect(panel.title).toHaveAccessibleName(/^minha-loja: /);
  await panel.pathFixes.first().check();
  await panel.undoAll.click();
  await panel.backToDemo.click();
  await expect(panel.title).toHaveAccessibleName(/^loja-exemplo-demo: /);
  expect(requests.slice(toLoadThePage.length)).toEqual([]);
});

test('dá para simular, desfazer, trocar de data e buscar só com o teclado', async ({ panel, page }) => {
  const before = await panel.score();
  await panel.tabTo(panel.mapNodes.first());
  await page.keyboard.press('ArrowRight');
  await expect(panel.mapNodes.nth(1)).toBeFocused();

  await panel.tabTo(panel.pathFixes.first());
  await page.keyboard.press('Space');
  await expect.poll(() => panel.score()).toBeGreaterThan(before);

  await panel.tabTo(panel.undoAll);
  await page.keyboard.press('Enter');
  await expect.poll(() => panel.score()).toBe(before);
  // O botão some ao ser usado: o foco precisa seguir para a lista de achados, e não cair no começo da página.
  await expect(panel.findings).toBeFocused();

  await panel.tabTo(panel.columns.first());
  await page.keyboard.press('Enter');
  await expect.poll(() => panel.score()).toBe(await panel.scoreOf(panel.columns.first()));

  // Escuta antes de abrir a busca: ligar a escuta leva uma ida ao navegador, e o Enter logo em seguida chegaria primeiro.
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+k');
  await expect(panel.search).toBeFocused();
  await page.keyboard.type('abrir minha varredura');
  await page.keyboard.press('Enter');
  await chooser;
});

test('a AWS abre pela demonstração e pelo arquivo da linha de comando, sem pedido de rede', async ({ panel, page, requests, awsScanFile }) => {
  const toLoadThePage = requests.length;
  await panel.awsDemo.click();
  await expect(panel.title).toHaveAccessibleName(/^123456789012: /);
  await expect(panel.columns).toHaveCount(4);
  await expect(page.getByText('AWS, experimental')).toBeVisible();

  await panel.open(awsScanFile);
  await expect(panel.backToDemo).toBeVisible();
  const before = await panel.score();
  await panel.pathFixes.first().check();
  await expect(panel.brokenPaths).not.toHaveCount(0);
  expect(await panel.score()).toBeGreaterThanOrEqual(before);

  await panel.backToDemo.click();
  await expect(panel.title).toHaveAccessibleName(/^loja-exemplo-demo: /);
  expect(requests.slice(toLoadThePage)).toEqual([]);
});

for (const width of [320, 390]) {
  test(`cabe em ${width} px de largura, sem rolagem para o lado`, async ({ panel, page, scanFile }) => {
    await page.setViewportSize({ width, height: 740 });
    await expect.poll(() => panel.overflow()).toBe(0);

    await panel.pathFixes.first().check();
    await expect(panel.undoAll).toBeVisible();
    expect(await panel.overflow()).toBe(0);

    // 30 letras: o maior ID de projeto que o Google Cloud aceita.
    await panel.open(scanFile('projeto-de-nome-bem-comprido-1'));
    await expect(panel.backToDemo).toBeVisible();
    expect(await panel.overflow()).toBe(0);

    await panel.backToDemo.click();
    await panel.awsDemo.click();
    await expect(panel.title).toHaveAccessibleName(/^123456789012: /);
    expect(await panel.overflow()).toBe(0);
  });
}
