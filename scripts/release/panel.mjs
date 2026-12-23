import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { licenseTexts, OWN_LICENSE_FILES } from './licenses.mjs';

const STAGING = resolve('dist/painel');

/** Gera o site estático e o empacota. O zip guarda data, permissão e ordem dos arquivos: aqui elas são fixas. */
export function packPanel(file, { commit, date, folders }) {
  execFileSync('npm', ['run', 'build', '--workspace=@sentinela/web'], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', SENTINELA_BASE_PATH: '', SENTINELA_BUILD_ID: commit },
  });
  rmSync(STAGING, { recursive: true, force: true });
  cpSync('apps/web/out', STAGING, { recursive: true });
  for (const name of OWN_LICENSE_FILES) cpSync(name, join(STAGING, name));
  writeFileSync(join(STAGING, 'licencas-de-terceiros.txt'), licenseTexts(folders));

  const names = readdirSync(STAGING, { recursive: true })
    .filter((name) => statSync(join(STAGING, name)).isFile())
    .sort();
  for (const name of names) {
    chmodSync(join(STAGING, name), 0o644);
    utimesSync(join(STAGING, name), date, date);
  }
  execFileSync('zip', ['-9', '-X', '-q', file, '-@'], { cwd: STAGING, input: names.join('\n'), env: { ...process.env, TZ: 'UTC' } });
}
