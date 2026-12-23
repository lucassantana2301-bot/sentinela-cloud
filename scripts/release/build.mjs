/**
 * Monta em dist/release os arquivos de uma versão: a CLI num arquivo só, o painel em zip, as listas de
 * componentes e os hashes, com LICENSE e NOTICE. O resultado depende só do commit e da versão do Node: refazer dá os mesmos hashes.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { bundleCli } from './cli.mjs';
import { OWN_LICENSE_FILES } from './licenses.mjs';
import { packPanel } from './panel.mjs';
import { foldersIn, sbomOf } from './sbom.mjs';
import { productVersion } from './version.mjs';

const OUT = resolve('dist/release');
const inRelease = (name) => join(OUT, name);
const writeJson = (name, content) => writeFileSync(inRelease(name), `${JSON.stringify(content, null, 2)}\n`);

const [commit, seconds] = execFileSync('git', ['log', '-1', '--format=%H %ct'], { encoding: 'utf8' }).trim().split(' ');
const build = { version: productVersion(), commit, date: new Date(Number(seconds) * 1000) };

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const cliSbom = sbomOf('@sentinela/cli', build);
const listed = new Set(foldersIn(cliSbom));
const unlisted = (await bundleCli(inRelease('sentinela.mjs'), build)).filter((folder) => !listed.has(folder));
if (unlisted.length > 0) throw new Error(`Está dentro da CLI, mas não na lista de componentes: ${unlisted.join(', ')}`);
writeJson('sentinela.cdx.json', cliSbom);

const panelSbom = sbomOf('@sentinela/web', build);
packPanel(inRelease('sentinela-painel.zip'), { ...build, folders: foldersIn(panelSbom) });
writeJson('sentinela-painel.cdx.json', panelSbom);

for (const name of OWN_LICENSE_FILES) copyFileSync(name, inRelease(name));

const sums = readdirSync(OUT)
  .sort()
  .map((name) => `${createHash('sha256').update(readFileSync(inRelease(name))).digest('hex')}  ${name}\n`)
  .join('');
writeFileSync(inRelease('SHA256SUMS'), sums);
process.stdout.write(`Versão ${build.version}, commit ${commit}\n${sums}`);
