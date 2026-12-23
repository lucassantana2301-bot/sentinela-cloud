import { createRequire } from 'node:module';
import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import type axe from 'axe-core';
import { test } from './fixtures.js';
import type { Panel } from './panel.js';

const AXE = createRequire(import.meta.url).resolve('axe-core/axe.min.js');

// A CSP do painel barra o axe, que é injetado na página. Os outros testes rodam com ela ligada.
test.use({ bypassCSP: true });
/** WCAG 2.2, níveis A e AA. */
const RULES = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const STATES: Readonly<Record<string, (panel: Panel) => Promise<unknown>>> = {
  'ao abrir': async () => undefined,
  'durante uma simulação': (panel) => panel.pathFixes.first().check(),
  'com a busca aberta': (panel) => panel.page.keyboard.press('Control+k'),
  'na demonstração da AWS': (panel) => panel.awsDemo.click(),
  'com o mapa em 2D': (panel) => panel.viewSwitch.click(),
  'com um ponto do mapa aberto': (panel) => panel.mapNodes.last().click(),
  'em tela de celular': (panel) => panel.page.setViewportSize({ width: 320, height: 740 }),
};

for (const [state, reach] of Object.entries(STATES)) {
  test(`sem falha de acessibilidade ${state}`, async ({ panel, page }) => {
    await reach(panel);
    expect(await violations(page)).toEqual([]);
  });
}

/** Uma linha por elemento com problema: a regra e onde ele está. */
async function violations(page: Page): Promise<string[]> {
  await page.addScriptTag({ path: AXE });
  return page.evaluate(async (runOnly) => {
    const { run } = (globalThis as unknown as { axe: typeof axe }).axe;
    const { violations: found } = await run(document, { runOnly });
    return found.flatMap(({ id, nodes }) => nodes.map(({ target }) => `${id}: ${target.join(' ')}`));
  }, RULES);
}
