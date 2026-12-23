import { defineConfig, devices } from '@playwright/test';

/** Testa o site pronto, em apps/web/out. Antes: npm run web:build. */
export default defineConfig({
  testDir: '.',
  outputDir: '../dist/e2e/results',
  fullyParallel: true,
  forbidOnly: process.env['CI'] !== undefined,
  reporter: [['list'], ['html', { outputFolder: '../dist/e2e/report', open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    locale: 'pt-BR',
    contextOptions: { reducedMotion: 'reduce' },
    // O rastro guarda a página inteira. Só à mão, para investigar: npm run test:e2e -- --trace on
    trace: 'off',
    // Para usar um Chromium já instalado, em vez do que o Playwright baixa.
    launchOptions: {
      executablePath: process.env['SENTINELA_CHROMIUM'],
      // Desenha o 3D sem placa de vídeo, como nas máquinas do CI.
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    },
  },
});
