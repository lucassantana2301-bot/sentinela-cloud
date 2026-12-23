import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

/** Subpasta quando hospedado em usuario.github.io/repositorio. Vazio na raiz do domínio. */
const basePath = process.env.SENTINELA_BASE_PATH ?? '';

const config: NextConfig = {
  output: 'export',
  // O Next sorteia este nome a cada build. Fixo, a mesma versão gera sempre os mesmos arquivos.
  generateBuildId: () => process.env.SENTINELA_BUILD_ID ?? null,
  basePath,
  reactStrictMode: true,
  // Sem as duas opções, `next dev` cria um AGENTS.md nesta pasta. As instruções do projeto ficam no CLAUDE.md da raiz.
  agentRules: false,
  experimental: { agentUpgrade: false },
  turbopack: { root: fileURLToPath(new URL('../..', import.meta.url)) },
};

export default config;
