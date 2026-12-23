import type { Locator, Page } from '@playwright/test';

/**
 * Tudo o que os testes sabem sobre a página, sempre pelo papel e pelo nome que um leitor de tela anuncia.
 * Mudou um texto do painel? O ajuste é só aqui.
 */
export class Panel {
  /** "loja-exemplo-demo: 65 de 100 pontos" */
  readonly title: Locator;
  /** Uma por varredura: "14 de dezembro de 2026: 65 pontos, 5 achados" */
  readonly columns: Locator;
  /** Correções que, segundo o próprio painel, interrompem um caminho de ataque. */
  readonly pathFixes: Locator;
  readonly brokenPaths: Locator;
  /** Os pontos do mapa, em 3D ou em 2D: é o mesmo conteúdo. */
  readonly mapNodes: Locator;
  readonly scene: Locator;
  readonly flatMap: Locator;
  readonly viewSwitch: Locator;
  readonly mainButton: Locator;
  /** Só existe durante uma simulação. */
  readonly undoAll: Locator;
  readonly findings: Locator;
  readonly search: Locator;
  readonly openButton: Locator;
  readonly backToDemo: Locator;
  readonly awsDemo: Locator;

  constructor(readonly page: Page) {
    const paths = page.getByRole('region', { name: 'Caminhos de ataque' });
    this.title = page.getByRole('heading', { level: 1 });
    this.columns = page.getByRole('region', { name: 'Evolução' }).getByRole('button', { name: /^\d+ de \S+ de \d{4}: / });
    this.pathFixes = page.getByRole('region', { name: 'Corrija primeiro' }).getByRole('checkbox', { name: /Interrompe/ });
    this.brokenPaths = paths.getByRole('button', { name: /Interrompido/ });
    this.scene = page.locator('canvas');
    this.flatMap = paths.getByRole('group', { name: 'Mapa dos caminhos' });
    this.mapNodes = page.getByRole('group', { name: /^(Pontos do mapa|Mapa dos caminhos)/ }).getByRole('button');
    this.viewSwitch = page.getByRole('button', { name: /^Ver em [23]D/ });
    this.mainButton = page.getByRole('button', { name: /^(Simular o melhor plano|Desfazer a simulação)$/ });
    this.undoAll = page.getByRole('complementary', { name: 'Simulação em andamento' }).getByRole('button', { name: 'Desfazer tudo' });
    this.findings = page.getByRole('region', { name: 'O que corrigir primeiro' });
    this.search = page.getByRole('dialog', { name: 'Buscar ou agir' }).getByRole('combobox');
    this.openButton = page.getByRole('button', { name: /^Abrir/ });
    this.awsDemo = page.getByRole('group', { name: 'Nuvem da demonstração' }).getByRole('button', { name: 'AWS' });
    this.backToDemo = page.getByRole('button', { name: 'Voltar à demonstração' });
  }

  /** Nota da varredura em tela. */
  score(): Promise<number> {
    return numberIn(this.title, /(\d+) de 100 pontos/);
  }

  /** Nota que uma coluna da evolução anuncia. */
  scoreOf(column: Locator): Promise<number> {
    return numberIn(column, /(\d+) pontos?,/);
  }

  /** Pelo botão, como a pessoa faz: abre o seletor de arquivos do navegador e escolhe. */
  async open(file: string): Promise<void> {
    const chooser = this.page.waitForEvent('filechooser');
    await this.openButton.click();
    await (await chooser).setFiles(file);
  }

  /** Anda com Tab até chegar, como faz quem não usa mouse. */
  async tabTo(target: Locator): Promise<void> {
    const MAX_STOPS = 200;
    for (let stop = 0; stop < MAX_STOPS; stop += 1) {
      if (await target.evaluate((element) => element === document.activeElement)) return;
      await this.page.keyboard.press('Tab');
    }
    throw new Error(`O Tab não chega em: ${target}`);
  }

  /** Quantos pixels a página passa da largura da tela. */
  overflow(): Promise<number> {
    return this.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  }
}

async function numberIn(locator: Locator, pattern: RegExp): Promise<number> {
  const announced = await locator.ariaSnapshot();
  const found = pattern.exec(announced)?.[1];
  if (found === undefined) throw new Error(`Esperava ${pattern} em: ${announced}`);
  return Number(found);
}
