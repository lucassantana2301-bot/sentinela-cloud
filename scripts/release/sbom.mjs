import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

/**
 * Lista de componentes (CycloneDX) de um pacote do repositório, gerada pelo npm a partir do lockfile.
 *
 * Sem `--omit=dev`: com ele o npm tira também o que o produto usa em comum com uma ferramenta de
 * desenvolvimento, e zod e React sumiriam da lista. O que é só de desenvolvimento sai aqui, pela marca que o
 * próprio npm põe. O opcional também sai: são binários do compilador do Next, que não vão no site.
 */
export function sbomOf(workspace, { version, date }) {
  const args = ['sbom', '--sbom-format=cyclonedx', '--package-lock-only', `--workspace=${workspace}`];
  const bom = JSON.parse(execFileSync('npm', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
  const shipped = bom.components.filter(isShipped).map((component) => ({ ...component, name: nameOf(component) }));
  const subject = shipped.find(({ name }) => name === workspace);
  if (subject === undefined) throw new Error(`O npm não listou ${workspace}.`);

  const components = shipped.filter((component) => component !== subject);
  const refs = new Set(shipped.map((component) => component['bom-ref']));
  return {
    ...bom,
    serialNumber: `urn:uuid:${uuidOf(subject, components)}`,
    metadata: { ...bom.metadata, timestamp: date.toISOString(), component: { ...subject, type: 'application', version } },
    components,
    dependencies: bom.dependencies
      .filter(({ ref }) => refs.has(ref))
      .map(({ ref, dependsOn }) => ({ ref, dependsOn: dependsOn.filter((other) => refs.has(other)) })),
  };
}

/** Pastas dos pacotes de terceiros da lista. Saem do lockfile: o npm 11 deixou de dizer a pasta de cada um. */
export function foldersIn({ components }) {
  const listed = new Set(components.map(({ name, version }) => `${name}@${version}`));
  const { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8'));
  return Object.entries(packages)
    .filter(([path, { name, version, link }]) => path.includes('node_modules/') && link !== true && listed.has(`${name ?? path.split('node_modules/').at(-1)}@${version}`))
    .map(([path]) => path);
}

function propertyOf({ properties = [] }, key) {
  return properties.find(({ name }) => name === `cdx:npm:package:${key}`)?.value ?? '';
}

function isShipped(component) {
  return component.scope !== 'optional' && propertyOf(component, 'development') !== 'true';
}

/** O npm chama os pacotes do repositório pelo nome da pasta; o nome de verdade está no purl. */
function nameOf({ purl }) {
  return decodeURIComponent(purl.replace(/^pkg:npm\/(.+)@[^@]+$/, '$1'));
}

/** O npm sorteia o número de série. Aqui ele sai do conteúdo: a mesma lista tem sempre o mesmo número. */
function uuidOf(...content) {
  const hash = createHash('sha256').update(JSON.stringify(content)).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(12, 15)}-a${hash.slice(15, 18)}-${hash.slice(18, 30)}`;
}
