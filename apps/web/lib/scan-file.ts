import type { AttackPath, CloudProvider, Finding, RuleInfo, ScanResult, Severity } from '@sentinela/core/browser';
import { PATH_NODE_KINDS, RESOURCE_KINDS, SEVERITIES } from '@sentinela/core/browser';
import { z } from 'zod';
import { cloudOf } from './cloud';
import { isOwnerGrant } from './plan';
import { isElsewhere } from './project';
import { ruleInfo } from './rules';

const MEGABYTE = 1024 * 1024;
/** Medido no Chromium: com 10 mil achados ou 8 mil caminhos, cada ação ocupa a aba por menos de 1 segundo. Um projeto real pode passar disso. */
const LIMIT = { bytes: 40 * MEGABYTE, findings: 10_000, paths: 8_000, links: 250_000 } as const;
/** Isto o scanner nunca passa: acima, o arquivo foi alterado, e um pequeno já bastaria para travar o navegador. */
const MAX = { steps: 12, items: 10_000, id: 200, name: 1024, text: 4000 } as const;
const DAY_MS = 24 * 60 * 60 * 1000;
/** O formato de arquivo que este painel conhece. A linha de comando grava o número; antes da versão 2, não gravava. */
const FORMAT_VERSION = 2;
/** Antes disso o Sentinela não existia. */
const OLDEST = Date.UTC(2020, 0);

export interface PanelScan extends ScanResult {
  /** Arquivo sem versão, ou da 1, que tinha menos regras e não calculava caminhos: o que falta nele pode não ter sido procurado. */
  readonly fromVersion1?: true;
}

/** Controle, inversão de escrita e invisíveis: mudariam o que a pessoa lê, ou o que cola num terminal, sem ela ver. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/gu;

/** O caractere escondido fica à vista, pelo código dele: um deles entre "a" e "b" vira "a[U+202E]b". */
export function visible(text: string): string {
  return text.replace(HIDDEN, (hidden) => `[U+${(hidden.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}]`);
}

const isPlain = (text: string) => visible(text) === text;
const areUnique = (items: readonly string[]) => new Set(items).size === items.length;
const shown = (max: number) => z.string().max(max).transform(visible);
const name = shown(MAX.name);
const text = shown(MAX.text);
const id = z.string().min(1).max(MAX.id).refine(isPlain);
const list = <T extends z.ZodType>(item: T) => z.array(item).max(MAX.items);
/** O nome do projeto aparece em frases do painel: com outro formato, imitaria um projeto ou o próprio painel. */
const SCOPE: Readonly<Record<CloudProvider, RegExp>> = {
  gcp: /^projects\/[a-z0-9][a-z0-9.:-]{0,98}[a-z0-9]$/,
  aws: /^accounts\/\d{12}$/,
};
const provider = z.enum(['gcp', 'aws']);

const pathShape = {
  id,
  title: text,
  severity: z.enum(SEVERITIES),
  impact: text,
  steps: z
    .array(z.object({ kind: z.enum(PATH_NODE_KINDS), label: name, detail: text, resourceId: name.optional() }))
    .min(2)
    .max(MAX.steps)
    // Um caminho que volta ao mesmo ponto não existe, e travaria o desenho do mapa.
    .refine((steps) => steps[0]?.kind === 'internet' && areUnique(steps.map((step) => `${step.kind}|${step.label}`))),
  brokenBy: list(id),
  brokenByTogether: list(list(id)).optional(),
};

/** Lido antes do resto: um formato mais novo pode não caber no esquema, e a pessoa precisa saber por quê. */
const headerSchema = z.object({ formatVersion: z.int().min(1).optional() });
/** Só o tamanho das listas, antes de conferir item por item. */
const sizeSchema = z.object({ findings: z.array(z.unknown()), attackPaths: z.array(z.unknown()).default([]) });

const scanSchema = z.object({
  scanId: id,
  inventory: z.object({
    provider,
    scope: z.string(),
    collectedAt: z.iso.datetime().refine((at) => Date.parse(at) >= OLDEST),
    warnings: list(text),
    unread: list(
      z.object({ id: text, name, kind: z.enum(RESOURCE_KINDS).optional(), part: z.enum(['resource', 'access-policy']), doubt: z.boolean().optional() }),
    ).optional(),
  }).refine((inventory) => SCOPE[inventory.provider].test(inventory.scope)),
  findings: z
    .array(
      z.object({
        id,
        ruleId: z.string(),
        title: z.string(),
        severity: z.enum(SEVERITIES),
        resource: z.object({ provider, kind: z.enum(RESOURCE_KINDS), id: name, name, location: name.optional() }),
        detail: text,
        nistControls: z.array(z.string()),
        lgpdArticles: z.array(z.string()),
        remediation: z.string(),
        exposes: list(name).optional(),
      }),
    ),
  /** Ausente em arquivos gerados antes da versão 2. */
  attackPaths: z
    .array(z.object({ ...pathShape, shorter: z.object(pathShape).optional() }))
    .optional(),
});

/** Mensagem pronta para mostrar a quem abriu o arquivo. */
export class ScanFileError extends Error {
  override readonly name = 'ScanFileError';
}

export function parseScan(content: string, fileName: string): PanelScan {
  const file = shortName(fileName);
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch {
    throw new ScanFileError(`${file} não é um JSON válido.`);
  }
  const header = headerSchema.safeParse(raw);
  const version = header.data?.formatVersion ?? 1;
  if (version > FORMAT_VERSION) {
    throw new ScanFileError(`${file} foi gerado por uma versão mais nova do Sentinela. Atualize o painel e abra de novo.`);
  }
  const size = sizeSchema.safeParse(raw).data;
  if (size !== undefined) {
    const { findings, attackPaths } = size;
    if (findings.length > LIMIT.findings) throw tooLarge(`${file} tem ${findings.length.toLocaleString('pt-BR')} achados`, LIMIT.findings, cloudIn(raw));
    if (attackPaths.length > LIMIT.paths) throw tooLarge(`${file} tem ${attackPaths.length.toLocaleString('pt-BR')} caminhos de ataque`, LIMIT.paths, cloudIn(raw));
    const links = attackPaths.reduce<number>((sum, path) => sum + linksIn(path), 0);
    if (links > LIMIT.links) throw tooLarge(`${file} tem ${links.toLocaleString('pt-BR')} ligações entre achados e caminhos`, LIMIT.links, cloudIn(raw));
  }
  const parsed = scanSchema.safeParse(raw);
  // Da versão 2 em diante os caminhos vêm sempre, mesmo que seja uma lista vazia.
  if (!header.success || !parsed.success || (version === FORMAT_VERSION && parsed.data.attackPaths === undefined)) {
    throw new ScanFileError(`${file} não é uma varredura do Sentinela, ou foi alterado. Gere o arquivo de novo com --formato json.`);
  }
  const { attackPaths = [], ...scan } = parsed.data;
  if (Date.parse(scan.inventory.collectedAt) > Date.now() + DAY_MS) {
    throw new ScanFileError(`${file} tem uma data no futuro. Confira o relógio do computador e gere o arquivo de novo.`);
  }
  const owner = soleOwner(scan.findings);
  const findings = scan.findings.map((finding) => withCatalog(finding, owner, file));
  if (findings.some((finding) => finding.resource.provider !== scan.inventory.provider || isElsewhere(finding, scan.inventory.scope))) {
    throw new ScanFileError(`${file} foi alterado: um achado aponta para ${cloudOf(scan.inventory.provider).another}, e o conserto mudaria coisas lá. Gere o arquivo de novo com --formato json.`);
  }
  if (!isCoherent(findings, attackPaths)) {
    throw new ScanFileError(`${file} foi alterado: os achados e os caminhos não combinam. Gere o arquivo de novo com --formato json.`);
  }
  return { ...scan, findings, attackPaths, ...(version < FORMAT_VERSION && { fromVersion1: true }) };
}

/** Só para a mensagem de tamanho, que vem antes de conferir o arquivo. */
function cloudIn(raw: unknown): CloudProvider {
  return z.object({ inventory: z.object({ provider }) }).safeParse(raw).data?.inventory.provider ?? 'gcp';
}

/** Quantas vezes o caminho cita um achado. Conta antes de conferir o formato, então não confia nele. */
function linksIn(path: unknown): number {
  if (typeof path !== 'object' || path === null) return 0;
  const { brokenBy, brokenByTogether, shorter } = path as Readonly<Record<string, unknown>>;
  const sizeOf = (items: unknown): number => (Array.isArray(items) ? items.length : 0);
  const groups: readonly unknown[] = Array.isArray(brokenByTogether) ? brokenByTogether : [];
  // Só um nível: o esquema recusa um trecho dentro do outro, e um arquivo pode trazer milhares.
  const left = typeof shorter === 'object' && shorter !== null ? linksIn({ ...shorter, shorter: undefined }) : 0;
  return sizeOf(brokenBy) + groups.reduce<number>((sum, group) => sum + 1 + sizeOf(group), 0) + left;
}

/** Um projeto grande de verdade pode cair aqui: a culpa é do limite do painel, e há outro jeito de ler. */
function tooLarge(what: string, limit: number, provider: CloudProvider = 'gcp'): ScanFileError {
  return new ScanFileError(
    `${what}, e o painel mostra até ${limit.toLocaleString('pt-BR')}. O limite é do painel: isto não é sinal de arquivo alterado. Para ler tudo, rode npm run sentinela -- ${cloudOf(provider).scanCommand} no terminal.`,
  );
}

/** O que é da regra vem do catálogo do painel, nunca do arquivo. */
function withCatalog(finding: Finding, owner: string | undefined, file: string): Finding {
  const rule = ruleInfo(finding.ruleId, finding.resource.provider);
  if (rule === undefined) {
    throw new ScanFileError(`${file} traz uma regra que este painel não conhece. Ele pode ser de uma versão mais nova: atualize o painel e abra de novo.`);
  }
  if (!severitiesOf(rule, finding, owner).includes(finding.severity)) {
    throw new ScanFileError(`${file} foi alterado: a gravidade de um achado não é a da regra. Gere o arquivo de novo com --formato json.`);
  }
  const { title, nistControls, lgpdArticles, remediation } = rule;
  return { ...finding, title, nistControls, lgpdArticles, remediation };
}

/** Nestas regras o motor dá "baixa" aos papéis da única pessoa dona do projeto: ter uma é o normal, e o resto não lhe dá nada a mais. */
const LOW_FOR_OWNER: ReadonlySet<string> = new Set(['SEN-IAM-002', 'SEN-IAM-005']);

function severitiesOf({ id: ruleId, severity }: RuleInfo, finding: Finding, owner: string | undefined): readonly Severity[] {
  return LOW_FOR_OWNER.has(ruleId) && owner !== undefined && memberOf(finding) === owner ? [severity, 'baixa'] : [severity];
}

/** O texto destes achados começa por quem tem o papel. */
const memberOf = ({ detail }: Finding): string => detail.split(' ', 1)[0] ?? '';

function soleOwner(findings: readonly Finding[]): string | undefined {
  const [first, ...others] = new Set(findings.filter(isOwnerGrant).map(memberOf));
  return others.length === 0 && first?.startsWith('user:') ? first : undefined;
}

/** Cada ID uma vez, e nenhum caminho que dependa de um achado que não está no arquivo. */
function isCoherent(findings: readonly Finding[], paths: readonly AttackPath[]): boolean {
  const known = new Set(findings.map((finding) => finding.id));
  const all = paths.flatMap((path) => [path, ...(path.shorter === undefined ? [] : [path.shorter])]);
  return (
    known.size === findings.length &&
    areUnique(all.map((path) => path.id)) &&
    all.every(({ brokenBy, brokenByTogether = [] }) => [...brokenBy, ...brokenByTogether.flat()].every((findingId) => known.has(findingId))) &&
    paths.every(({ steps, shorter }) => shorter === undefined || shorter.steps.length < steps.length)
  );
}

/** O nome do arquivo também vem de fora, e entra na mensagem. */
function shortName(fileName: string): string {
  const plain = visible(fileName);
  return plain.length > 60 ? `${plain.slice(0, 40)}…${plain.slice(-15)}` : plain;
}

/** Do mais antigo para o mais recente, sem repetição, sempre de um projeto só. */
export function toHistory(scans: readonly PanelScan[]): PanelScan[] {
  const scopes = new Set(scans.map((s) => `${s.inventory.provider}:${s.inventory.scope}`));
  if (scopes.size > 1) throw new ScanFileError('Os arquivos são de projetos diferentes. Abra um projeto por vez.');
  const byId = new Map<string, PanelScan>();
  const subjects = new Map<string, string>();
  for (const scan of scans) {
    const known = byId.get(scan.scanId);
    if (known !== undefined && JSON.stringify(known) !== JSON.stringify(scan)) {
      throw new ScanFileError('Dois arquivos dizem ser a mesma varredura, com conteúdos diferentes. Nada foi trocado: confira de onde veio cada um.');
    }
    byId.set(scan.scanId, known ?? scan);
    for (const [key, subject] of subjectsOf(scan)) {
      if ((subjects.get(key) ?? subject) !== subject) {
        throw new ScanFileError('Os arquivos usam o mesmo código para coisas diferentes, e a comparação sairia errada. Nada foi trocado: confira de onde veio cada um.');
      }
      subjects.set(key, subject);
    }
  }
  return [...byId.values()].sort((a, b) => Date.parse(a.inventory.collectedAt) - Date.parse(b.inventory.collectedAt));
}

/** De que cada ID fala. Entre varreduras o mesmo ID é sempre a mesma coisa: é assim que se sabe o que foi corrigido. */
function subjectsOf({ findings, attackPaths }: PanelScan): [key: string, subject: string][] {
  return [
    ...findings.map(({ id: key, ruleId, resource }): [string, string] => [`achado ${key}`, `${ruleId}|${resource.id}`]),
    ...attackPaths.map(({ id: key, steps }): [string, string] => [`caminho ${key}`, [steps[1], steps.at(-1)].map((step) => `${step?.kind}|${subjectOf(step)}`).join('|')]),
  ];
}

/** Na AWS, o nome de uma máquina muda à vontade; o ID, não. No Google Cloud, o nome é parte do ID. */
function subjectOf(step: AttackPath['steps'][number] | undefined): string | undefined {
  return step?.resourceId?.startsWith('arn:') === true ? step.resourceId : step?.label;
}

export async function readScanFiles(files: readonly File[]): Promise<PanelScan[]> {
  const scans = await Promise.all(
    files.map(async (file) => {
      if (file.size > LIMIT.bytes) throw tooLarge(`${shortName(file.name)} tem ${Math.ceil(file.size / MEGABYTE)} MB`, LIMIT.bytes / MEGABYTE);
      return parseScan(await file.text(), file.name);
    }),
  );
  return toHistory(scans);
}
