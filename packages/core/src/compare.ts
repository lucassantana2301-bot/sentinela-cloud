import { awsSubjectOf, holdsAwsResource, isAboutAwsIdentity, mayHaveMoved } from './aws-text.js';
import type { ScanResult } from './export.js';
import type { Finding } from './finding.js';
import { SEVERITY_RANK } from './finding.js';
import { OWNER_MARK } from './grants.js';
import type { UnreadResource } from './model.js';
import type { AttackPath, PathStep } from './paths.js';

export interface Change<T> {
  readonly before: T;
  readonly after: T;
}

export interface FindingChanges {
  /** Não existia na varredura anterior, que leu o recurso. */
  readonly opened: readonly Finding[];
  /** O mesmo achado, agora mais grave ou com mais coisa aberta. */
  readonly worsened: readonly Change<Finding>[];
  readonly fixed: readonly Finding[];
  /** Sumiu, mas o recurso não foi lido desta vez. Não é correção. */
  readonly unverified: readonly Finding[];
  /** Está aberto, mas não é novidade: o recurso não tinha sido lido, ou a porta já abria pela regra que liberava tudo. */
  readonly seenAgain: readonly Finding[];
  /**
   * Quem não era dono do projeto e passou a ser. Repete itens de `opened`. Avise mesmo com gravidade baixa: quem toma
   * o projeto e tira a pessoa dona vira a única, e uma só é o normal.
   */
  readonly newOwner: readonly Finding[];
}

export interface PathChanges {
  /** Inclui o caminho que antes parava na máquina e agora vai mais longe. */
  readonly opened: readonly AttackPath[];
  readonly worsened: readonly Change<AttackPath>[];
  readonly closed: readonly AttackPath[];
  /** A entrada continua, mas já não chega ao mesmo alvo. É melhora, não caminho novo. */
  readonly shortened: readonly Change<AttackPath>[];
  readonly unverified: readonly AttackPath[];
  readonly seenAgain: readonly AttackPath[];
}

export interface ScanComparison {
  readonly findings: FindingChanges;
  readonly paths: PathChanges;
  /** O que a varredura atual não conseguiu ler. */
  readonly unread: readonly UnreadResource[];
}

export type ComparableScan = Pick<ScanResult, 'findings' | 'attackPaths'> & {
  readonly inventory: Pick<ScanResult['inventory'], 'warnings' | 'unread'>;
};

/** Estas regras de bucket olham só a configuração dele, não quem tem acesso. As demais ficam sem resposta sem a política. */
const NEEDS_NO_POLICY: ReadonlySet<string> = new Set(['SEN-STO-002', 'SEN-STO-003']);

/**
 * A única conta do que mudou entre duas varreduras do mesmo projeto. Aviso, linha de comando e painel usam esta,
 * para nenhum deles chamar de corrigido o que só deixou de ser lido.
 */
export function compareScans(previous: ComparableScan, current: ComparableScan): ScanComparison {
  const unreadBefore = unreadOf(previous);
  const unread = unreadOf(current);
  const findings = compareFindings(previous.findings, current.findings, unreadBefore, unread);
  // Na AWS, uma dúvida antiga sobre o papel não pode calar o caminho que uma política nova abriu.
  const newPowers = new Set(findings.opened.flatMap((finding) => (finding.resource.provider === 'aws' ? (awsSubjectOf(finding)?.split('|', 1) ?? []) : [])));
  return {
    findings,
    paths: comparePaths(previous.attackPaths, current.attackPaths, unreadBefore, unread, newPowers),
    unread,
  };
}

function compareFindings(
  previous: readonly Finding[],
  current: readonly Finding[],
  unreadBefore: readonly UnreadResource[],
  unread: readonly UnreadResource[],
): FindingChanges {
  const { gone, added, kept } = matchById(previous, current);
  const owners = new Set(previous.flatMap(ownerMarks));
  const isNewOwner = (finding: Finding): boolean => ownerMarks(finding).some((mark) => !owners.has(mark));
  // Dono que não se conhecia é sempre novidade, até onde a política vinha vazia: melhor avisar a mais.
  const [seenAgain, opened] = split(
    added,
    (finding) => !isNewOwner(finding) && (hides(unreadBefore, finding) || isWithinOpenRule(previous, finding)),
  );
  const left = gone.filter((finding) => !isWithinOpenRule(current, finding));
  const [unverified, fixed] = split(left, (finding) => hides(unread, finding) || movedOutOfSight(unread, finding));
  return { opened, worsened: kept.filter(isWorse), fixed, unverified, seenAgain, newOwner: opened.filter(isNewOwner) };
}

function comparePaths(
  previous: readonly AttackPath[],
  current: readonly AttackPath[],
  unreadBefore: readonly UnreadResource[],
  unread: readonly UnreadResource[],
  newPowers: ReadonlySet<string>,
): PathChanges {
  const { gone, added, kept } = matchById(previous, current);
  const cut = gone.flatMap((before) => {
    const after = current.find((path) => isStartOf(path, before));
    return after === undefined ? [] : [{ before, after }];
  });
  // Encurtou porque o papel da máquina não foi avaliado: o trajeto inteiro pode continuar aberto.
  const shortened = cut.filter(({ before }) => !doubtsIdentity(unread, before));
  const shorter = new Set(cut.map(({ after }) => after));
  const settled = new Set(shortened.map(({ before }) => before));
  // Um caminho que cresceu muda de ID. O trecho antigo não fechou: faz parte do novo.
  const left = gone.filter((path) => !settled.has(path) && !current.some((other) => isStartOf(path, other)));
  const [seenAgain, opened] = split(
    added.filter((path) => !shorter.has(path)),
    // O trajeto cresceu só porque agora se sabe o que o papel pode.
    (path) => crosses(unreadBefore, path) && !path.steps.some(({ kind, resourceId = '' }) => kind === 'identity' && newPowers.has(resourceId)),
  );
  const [unverified, closed] = split(left, (path) => crosses(unread, path));
  return {
    opened,
    worsened: kept.filter(({ before, after }) => SEVERITY_RANK[after.severity] > SEVERITY_RANK[before.severity]),
    closed,
    shortened,
    unverified,
    seenAgain,
  };
}

function matchById<T extends { readonly id: string }>(previous: readonly T[], current: readonly T[]) {
  const before = new Map(previous.map((item) => [item.id, item]));
  const after = new Set(current.map(({ id }) => id));
  return {
    gone: previous.filter(({ id }) => !after.has(id)),
    added: current.filter(({ id }) => !before.has(id)),
    kept: current.flatMap((item): Change<T>[] => {
      const old = before.get(item.id);
      return old === undefined ? [] : [{ before: old, after: item }];
    }),
  };
}

function split<T>(items: readonly T[], accepts: (item: T) => boolean): readonly [accepted: T[], rest: T[]] {
  return [items.filter(accepts), items.filter((item) => !accepts(item))];
}

/** Sem `exposes` dos dois lados não há como comparar as partes: arquivo antigo não vira piora. */
function isWorse({ before, after }: Change<Finding>): boolean {
  if (SEVERITY_RANK[after.severity] > SEVERITY_RANK[before.severity]) return true;
  if (before.exposes === undefined || after.exposes === undefined) return false;
  const known = new Set(before.exposes);
  return after.exposes.some((item) => !known.has(item));
}

function ownerMarks({ exposes = [] }: Finding): string[] {
  return exposes.filter((item) => item.startsWith(OWNER_MARK));
}

const PORT_RULES: ReadonlySet<string> = new Set(['SEN-NET-002', 'SEN-NET-004']);

/** Nessa varredura a mesma regra de firewall libera tudo, inclusive as portas deste achado. */
function isWithinOpenRule(findings: readonly Finding[], { ruleId, resource }: Finding): boolean {
  return PORT_RULES.has(ruleId) && findings.some((other) => other.ruleId === 'SEN-NET-001' && other.resource.id === resource.id);
}

function hides(unread: readonly UnreadResource[], finding: Finding): boolean {
  const { resource, ruleId } = finding;
  const subject = resource.provider === 'aws' ? awsSubjectOf(finding) : undefined;
  return unread.some(({ id, kind, part }) => {
    if (part === 'access-policy' && NEEDS_NO_POLICY.has(ruleId)) return false;
    if (id !== '') return id === resource.id || id === subject || holdsAwsResource(id, resource.id);
    // Sem nome, pode ser qualquer recurso, menos o projeto: a política dele vem em outra consulta.
    return resource.kind !== 'project' && (kind === undefined || kind === resource.kind);
  });
}

/** Só para o que sumiu. No que apareceu, uma dúvida antiga sobre outra política calaria um poder novo. */
function movedOutOfSight(unread: readonly UnreadResource[], finding: Finding): boolean {
  const subject = finding.resource.provider === 'aws' ? awsSubjectOf(finding) : undefined;
  return subject !== undefined && unread.some(({ id }) => mayHaveMoved(id, subject));
}

function crosses(unread: readonly UnreadResource[], { steps }: AttackPath): boolean {
  return unread.some((item) => steps.some((step) => isAt(item, step)));
}

/** Algum ponto que decide até onde o trajeto vai, o papel ou a conta, ficou sem avaliação. */
function doubtsIdentity(unread: readonly UnreadResource[], { steps }: AttackPath): boolean {
  const deciding = steps.filter(({ kind }) => kind === 'identity' || kind === 'instance' || kind === 'project');
  // Sem nome, só conta na AWS: no Google Cloud, a política do projeto sempre vem com nome.
  return unread.some((item) => deciding.some((step) => (item.id !== '' || step.resourceId?.startsWith('arn:') === true) && isAt(item, step)));
}

function isAt({ id, name, kind }: UnreadResource, step: PathStep): boolean {
  if (id === '') return kind === undefined || kind === step.kind;
  // Arquivo antigo não traz o ID do ponto; resta o nome.
  if (step.resourceId !== undefined) {
    return step.resourceId === id || holdsAwsResource(id, step.resourceId) || (step.kind === 'identity' && isAboutAwsIdentity(id, step.resourceId));
  }
  return (kind === undefined || kind === step.kind) && name === step.label;
}

/** `start` é o começo do trajeto de `whole`, que segue adiante. */
function isStartOf(start: AttackPath, whole: AttackPath): boolean {
  return start.steps.length < whole.steps.length && start.steps.every((step, i) => isSamePoint(step, whole.steps[i]));
}

function isSamePoint(a: PathStep, b: PathStep | undefined): boolean {
  if (b === undefined || a.kind !== b.kind) return false;
  return a.resourceId === undefined || b.resourceId === undefined ? a.label === b.label : a.resourceId === b.resourceId;
}

/** Fala de um papel, não de recurso que deixou de ser lido. */
const ROLE_WARNING = /^Papel não analisado/;
const POLICY_WARNING = /^Política de bucket/;
const WARNED_ID = /\((\/\/[^\s)]+)\)/;

/** Antes de `unread` existir, o recurso não lido só aparecia no texto do aviso. */
function unreadOf({ inventory: { unread, warnings } }: ComparableScan): readonly UnreadResource[] {
  if (unread !== undefined) return unread;
  return warnings.filter((warning) => !ROLE_WARNING.test(warning)).map((warning) => {
    const id = WARNED_ID.exec(warning)?.[1] ?? '';
    return { id, name: id.split('/').at(-1) ?? '', part: POLICY_WARNING.test(warning) ? 'access-policy' : 'resource' };
  });
}
