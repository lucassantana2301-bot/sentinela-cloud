import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { relative } from 'node:path';
import { rolldown } from 'rolldown';
import { licenseTexts, OWN_LICENSE_FILES } from './licenses.mjs';

/**
 * Junta a CLI compilada e as dependências num arquivo só. Sem minificar: quem audita precisa conseguir ler
 * o que vai rodar. Devolve as pastas dos pacotes de terceiros que entraram.
 */
export async function bundleCli(file, { version, commit }) {
  // Sem isto, o SDK da AWS entra na forma CommonJS, que não dá para podar: seriam 4,1 MB a mais em vez de 1,8.
  const resolve = { mainFields: ['module', 'main'] };
  const bundle = await rolldown({ input: 'apps/cli/dist/main.js', platform: 'node', resolve });
  const { output } = await bundle.generate({
    format: 'esm',
    codeSplitting: false,
    postBanner: `// Sentinela Cloud ${version}, commit ${commit}`,
  });
  await bundle.close();
  const [chunk, ...others] = output;
  if (others.length > 0) throw new Error(`A CLI deixou de caber num arquivo só: ${others.map((o) => o.fileName).join(', ')}`);

  const folders = [...new Set(Object.keys(chunk.modules).flatMap(packageFolder))].sort();
  const licenses = [...OWN_LICENSE_FILES.map((name) => readFileSync(name, 'utf8')), licenseTexts(folders)].join('\n');
  writeFileSync(file, `${chunk.code}\n/*\n${licenses.replaceAll('*/', '* /')}*/\n`);
  chmodSync(file, 0o755);
  return folders;
}

/** "/…/node_modules/@escopo/nome/arquivo.js" → ["node_modules/@escopo/nome"]; código do repositório → [] */
function packageFolder(module) {
  const [, folder] = /^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(module) ?? [];
  return folder === undefined ? [] : [relative('.', folder)];
}
