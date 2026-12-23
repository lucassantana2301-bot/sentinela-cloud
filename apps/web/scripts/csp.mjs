import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const hashesOf = (html, tag) => {
  const inline = html.matchAll(new RegExp(`<${tag}(?![^>]*\\ssrc=)[^>]*>([\\s\\S]*?)</${tag}[^>]*>`, 'gi'));
  return [...new Set([...inline].map(([, code]) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`))];
};

/**
 * Política de segurança dentro da própria página: o GitHub Pages não deixa mandar cabeçalho. Com ela o navegador
 * barra qualquer pedido de rede e qualquer script que não saiu deste build, mesmo que um arquivo aberto traga um.
 * Só por cabeçalho dá para impedir que outro site mostre o painel numa moldura (`frame-ancestors`).
 */
export function withPolicy(html) {
  const policy = [
    "default-src 'none'",
    ["script-src 'self'", ...hashesOf(html, 'script')].join(' '),
    ["style-src 'self'", ...hashesOf(html, 'style')].join(' '),
    // O React escreve no HTML a posição de cada traço do desenho.
    "style-src-attr 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data:",
    "connect-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join('; ');
  if (!/<head[^>]*>/.test(html)) throw new Error('página sem <head>');
  // Vem primeiro: a política só vale para o que aparece depois dela.
  return html.replace(/<head[^>]*>/, (head) => `${head}<meta http-equiv="Content-Security-Policy" content="${policy}"/><meta name="referrer" content="no-referrer"/>`);
}

function protect(folder) {
  const pages = readdirSync(folder, { recursive: true }).filter((name) => name.endsWith('.html'));
  if (pages.length === 0) throw new Error(`nenhuma página em ${folder}`);
  for (const page of pages) {
    const path = join(folder, page);
    writeFileSync(path, withPolicy(readFileSync(path, 'utf8')));
  }
  process.stdout.write(`Política de segurança aplicada em ${pages.length} páginas.\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) protect(process.argv[2] ?? 'out');
