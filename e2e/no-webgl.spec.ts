import { expect } from '@playwright/test';
import { test } from './fixtures.js';

// Vale para o arquivo inteiro: é outro navegador, sem 3D nenhum.
test.use({ launchOptions: { executablePath: process.env['SENTINELA_CHROMIUM'], args: ['--disable-3d-apis'] } });

test('sem WebGL, o mapa em 2D assume e o resto funciona igual', async ({ panel }) => {
  await expect(panel.scene).toHaveCount(0);
  await expect(panel.viewSwitch).toHaveCount(0);
  await expect(panel.flatMap).toBeVisible();
  const before = await panel.score();
  await panel.mainButton.click();
  await expect.poll(() => panel.score()).toBeGreaterThan(before);
  await expect(panel.brokenPaths).not.toHaveCount(0);
});
