import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { preload } from 'react-dom';
import latinFont from '@fontsource-variable/inter/files/inter-latin-opsz-normal.woff2';
import '@fontsource-variable/inter/opsz.css';
import '@fontsource-variable/jetbrains-mono';
import './globals.css';

export const metadata: Metadata = {
  title: 'Sentinela Cloud',
  description: 'Painel de segurança em nuvem: o que está exposto, como alguém entraria e o que corrigir primeiro.',
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', colorScheme: 'dark', themeColor: '#000000' };

export default function RootLayout({ children }: { readonly children: ReactNode }) {
  // A nota é a primeira coisa que se vê: sem isto, ela apareceria em outra fonte e depois mudaria de largura.
  preload(latinFont, { as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' });
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
