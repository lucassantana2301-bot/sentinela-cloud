import { readdirSync, readFileSync } from 'node:fs';

const versionIn = (folder) => JSON.parse(readFileSync(`${folder}/package.json`, 'utf8')).version;

/** Uma versão só para o produto inteiro. Pacotes com números diferentes indicam um aumento feito pela metade. */
export function productVersion() {
  const folders = ['packages', 'apps'].flatMap((group) => readdirSync(group).map((name) => `${group}/${name}`));
  const version = versionIn('.');
  const different = folders.filter((folder) => versionIn(folder) !== version);
  if (version === undefined || different.length > 0) {
    throw new Error(`A versão da raiz (${version ?? 'ausente'}) difere da usada em: ${different.join(', ')}`);
  }
  return version;
}
