/**
 * Confere os arquivos baixados de uma versão: se chegaram inteiros e se foram gerados pelo GitHub a partir
 * deste repositório. Só lê: não instala nem altera nada.
 *
 *   node scripts/verificar-release.mjs <pasta com os arquivos baixados>
 *
 * Além do que você for usar, baixe SHA256SUMS e sentinela.intoto.jsonl da mesma página.
 * A origem é conferida pelo GitHub CLI (https://cli.github.com), sem precisar de login.
 */
import { execFileSync } from 'node:child_process';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

const REPOSITORY = 'lucassantana2301-bot/sentinela-cloud';
const WORKFLOW = `${REPOSITORY}/.github/workflows/release.yml`;
const SUMS = 'SHA256SUMS';
const PROVENANCE = 'sentinela.intoto.jsonl';

/** Um motivo para não confiar nos arquivos, já escrito para quem vai ler. */
class CheckFailed extends Error {}

function readSums(folder) {
  const lines = readFileSync(join(folder, SUMS), 'utf8').trim().split('\n');
  return lines.map((line) => {
    // Só nome simples: um caminho aqui faria o script ler fora da pasta.
    const [, hash, name] = /^([0-9a-f]{64}) {2}(\w[\w.-]*)$/.exec(line) ?? [];
    if (name === undefined) throw new CheckFailed(`${SUMS} tem uma linha que não é um hash: ${line}`);
    return { hash, name };
  });
}

/** Nem todo mundo baixa tudo: o que falta na pasta fica de fora. Devolve os nomes conferidos. */
function checkHashes(folder) {
  const downloaded = readSums(folder).filter(({ name }) => existsSync(join(folder, name)));
  if (downloaded.length === 0) throw new CheckFailed(`Nenhum arquivo citado em ${SUMS} está na pasta.`);
  for (const { hash, name } of downloaded) {
    const actual = createHash('sha256').update(readFileSync(join(folder, name))).digest('hex');
    if (actual !== hash) throw new CheckFailed(`${name} não é o arquivo publicado. Não use.\n  publicado ${hash}\n  na pasta  ${actual}`);
  }
  return downloaded.map(({ name }) => name);
}

/** Basta conferir a origem da lista de hashes: cada arquivo já bateu com ela. */
function checkOrigin(folder) {
  const args = ['attestation', 'verify', join(folder, SUMS), '--bundle', join(folder, PROVENANCE)];
  const rules = ['--repo', REPOSITORY, '--signer-workflow', WORKFLOW, '--deny-self-hosted-runners', '--format', 'json'];
  try {
    const [{ verificationResult }] = JSON.parse(execFileSync('gh', [...args, ...rules], { encoding: 'utf8', stdio: 'pipe' }));
    return verificationResult.signature.certificate;
  } catch (error) {
    if (error.code === 'ENOENT') throw new CheckFailed('Falta conferir a origem. Instale o GitHub CLI (https://cli.github.com) e rode de novo.');
    throw new CheckFailed(`A origem não foi confirmada. Não use os arquivos até saber o motivo:\n${error.stderr?.trim() || error.message}`);
  }
}

function main([folder]) {
  if (folder === undefined) throw new CheckFailed('Diga a pasta: node scripts/verificar-release.mjs <pasta com os arquivos baixados>');
  const missing = [SUMS, PROVENANCE].filter((name) => !existsSync(join(folder, name)));
  if (missing.length > 0) throw new CheckFailed(`Falta na pasta: ${missing.join(' e ')}. Baixe da mesma página da versão.`);

  console.log(`Inteiros: ${checkHashes(folder).join(', ')}`);
  const { sourceRepositoryRef, sourceRepositoryDigest, runInvocationURI } = checkOrigin(folder);
  console.log(`Origem confirmada: gerados pelo GitHub a partir de ${REPOSITORY}`);
  console.log(`  versão    ${sourceRepositoryRef.replace('refs/tags/', '')}`);
  console.log(`  commit    ${sourceRepositoryDigest}`);
  console.log(`  registro  ${runInvocationURI}`);
  console.log('Confira se a versão acima é a que você quis baixar.');
}

try {
  main(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof CheckFailed)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
