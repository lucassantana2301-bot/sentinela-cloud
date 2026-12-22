import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

/** Subpasta quando hospedado em usuario.github.io/repositorio. Vazio na raiz do domínio. */
const basePath = process.env.SENTINELA_BASE_PATH ?? '';

const config: NextConfig = {
  output: 'export',
  basePath,
  reactStrictMode: true,
  turbopack: { root: fileURLToPath(new URL('../..', import.meta.url)) },
};

export default config;
