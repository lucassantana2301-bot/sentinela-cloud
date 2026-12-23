import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const fromRoot = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@sentinela/core/browser': fromRoot('packages/core/src/browser.ts'),
      '@sentinela/core': fromRoot('packages/core/src/index.ts'),
      '@sentinela/notify': fromRoot('packages/notify/src/index.ts'),
      '@sentinela/provider-aws': fromRoot('packages/provider-aws/src/index.ts'),
      '@sentinela/provider-gcp': fromRoot('packages/provider-gcp/src/index.ts'),
    },
  },
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.{ts,tsx}'],
    environment: 'node',
    // O cálculo que protege o nome da memória do vigia é lento de propósito: 5 s não bastam com a máquina cheia.
    testTimeout: 20_000,
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts', 'apps/cli/src/**/*.ts', 'apps/web/{app,components,lib}/**/*.{ts,tsx}'],
      reporter: ['text'],
    },
  },
});
