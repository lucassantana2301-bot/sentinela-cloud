import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const LICENSE_FILE = /^(licen[cs]e|copying|notice)/i;

/** Os dois arquivos que a Apache-2.0 manda acompanhar toda cópia do projeto. */
export const OWN_LICENSE_FILES = ['LICENSE', 'NOTICE'];

/** As licenças abertas exigem que o aviso acompanhe a cópia. Textos idênticos saem uma vez, com todos os pacotes. */
export function licenseTexts(folders) {
  const namesByText = new Map();
  for (const folder of folders) {
    const { name, version, license, repository } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
    const files = readdirSync(folder).filter((file) => LICENSE_FILE.test(file)).sort();
    const text =
      files.map((file) => readFileSync(join(folder, file), 'utf8').trim()).join('\n\n') ||
      `O pacote não traz o texto da licença. Origem: ${repository?.url ?? repository}`;
    namesByText.set(text, [...(namesByText.get(text) ?? []), `${name} ${version} (${license})`]);
  }
  const sections = [...namesByText].map(([text, names]) => `${names.join('\n')}\n\n${text}\n`);
  return `Software de terceiros incluído\n\n${sections.join(`\n${'-'.repeat(80)}\n\n`)}`;
}
