/** Recusa publicar uma tag que não corresponde à versão do código. Uso: node scripts/release/check-tag.mjs v1.2.3 */
import process from 'node:process';
import { productVersion } from './version.mjs';

const tag = process.argv[2];
const expected = `v${productVersion()}`;
if (tag !== expected) {
  process.stderr.write(`A tag é ${tag ?? '(nenhuma)'}, mas o código está na versão ${expected}. Ajuste o package.json ou a tag.\n`);
  process.exitCode = 1;
}
