import { expect } from '@playwright/test';
import { test } from './fixtures.js';

test('o mapa em 3D abre a página, some para o leitor de tela e tem cada ponto em texto', async ({ panel }) => {
  await expect(panel.scene).toHaveCount(1);
  await expect(panel.scene).toHaveAttribute('aria-hidden', 'true');
  await expect(panel.flatMap).toHaveCount(0);
  await expect(panel.mapNodes.first()).toHaveAccessibleName(/^Internet ?, em \d+ caminhos?/);
  // Uma cena vazia é um retângulo preto, que comprime para quase nada.
  expect((await panel.scene.screenshot()).length).toBeGreaterThan(100_000);
});

test('trocar de data, de nuvem e de desenho não deixa cena para trás', async ({ panel }) => {
  for (let i = 0; i < 4; i += 1) {
    await panel.columns.nth(i).click();
    await expect(panel.scene).toHaveCount(1);
  }
  await panel.awsDemo.click();
  await expect(panel.mapNodes.last()).toHaveAccessibleName(/123456789012/);
  await panel.viewSwitch.click();
  await expect(panel.scene).toHaveCount(0);
  await expect(panel.flatMap).toBeVisible();
  await panel.viewSwitch.click();
  await expect(panel.scene).toHaveCount(1);
  await expect(panel.mapNodes.first()).toBeVisible();
});

test('só com o teclado: anda pelos pontos, abre um e volta para ele', async ({ panel, page }) => {
  await panel.tabTo(panel.mapNodes.first());
  await page.keyboard.press('End');
  const last = panel.mapNodes.last();
  await expect(last).toBeFocused();
  await page.keyboard.press('Enter');
  const card = page.getByRole('dialog');
  await expect(card.getByRole('button', { name: 'Fechar' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await expect(last).toBeFocused();
});

test('um arquivo aberto aparece no mapa pelo nome dele, e a simulação alcança o ponto', async ({ panel, scanFile }) => {
  await panel.open(scanFile('minha-loja'));
  const target = panel.mapNodes.filter({ hasText: 'minha-loja' }).first();
  await expect(target).toBeVisible();
  await expect(target).not.toHaveAccessibleName(/nenhum caminho aberto chega aqui/);
  await panel.mainButton.click();
  await expect(target).toHaveAccessibleName(/nenhum caminho aberto chega aqui/);
});

for (const width of [320, 390]) {
  test(`em ${width} px o mapa não prende a rolagem, e os nomes cabem sem se cobrir`, async ({ panel, page }) => {
    await page.setViewportSize({ width, height: 844 });
    await panel.columns.first().click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(panel.scene).toHaveCSS('touch-action', 'pan-y');
    await expect(panel.mapNodes.first()).toBeInViewport();
    await expect
      .poll(async () => {
        const boxes = await Promise.all((await panel.mapNodes.all()).map((node) => node.boundingBox()));
        const covered = boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => a && b && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height));
        const outside = boxes.filter((box) => box === null || box.x < 0 || box.x + box.width > width);
        return covered.length + outside.length;
      })
      .toBe(0);

    await page.mouse.move(width / 2, 300);
    await page.mouse.wheel(0, 400);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
  });
}

test('no celular o botão principal aparece sem rolar', async ({ panel, page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(panel.mainButton).toBeInViewport({ ratio: 1 });
});

test.describe('com movimento ligado', () => {
  test.use({ contextOptions: { reducedMotion: 'no-preference' } });

  test('a cena anima, a simulação funciona e nada vai para a rede', async ({ panel, requests }) => {
    const toLoadThePage = requests.length;
    const before = await panel.score();
    await panel.mainButton.click();
    await expect.poll(() => panel.score()).toBeGreaterThan(before);
    await expect(panel.brokenPaths).not.toHaveCount(0);
    expect(requests.slice(toLoadThePage)).toEqual([]);
  });
});
