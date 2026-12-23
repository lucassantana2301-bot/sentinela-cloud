import type { AttackPath, Finding, ScanResult, UnreadResource } from '@sentinela/core';
import { atOrAbove, AWS_RULE_CATALOG, compareScans, OWNER_MARK, RULE_CATALOG, securityScore, SEVERITY_LABEL, SEVERITY_RANK, summarize, withoutDoubts } from '@sentinela/core';
import { formatDuration } from './duration.js';
import type { Alert } from './index.js';

/*
 * Todo texto que sai da máquina nasce neste arquivo. Ele passa por servidores de terceiros
 * e aparece na tela bloqueada, então só entram contagens, gravidade, pontuação e títulos do
 * catálogo. Nunca nome de projeto, de recurso ou de pessoa, IP, nem texto vindo da varredura.
 */

/** O que cabe na tela bloqueada sem abrir o aviso. */
const MAX_RULE_LINES = 4;
/** Acima disto o celular corta o título. */
const MAX_TITLE = 32;
const DEMO_MARK = 'Demo. ';
const LATE_MARK = 'Atraso. ';
/** Começo do aviso da coleta sobre um papel que ninguém analisou: pode ser inofensivo ou dar tudo. */
export const UNRATED_ACCESS = 'Papel não analisado';
const MINUTE_MS = 60_000;

const CHAINED = 'Falhas que, juntas, levam da internet a algo valioso.';
const SEE_WHERE = 'Sentinela: rode uma varredura no computador para ver onde.';
const SEE_WHY = 'Sentinela: o motivo está na tela do computador.';

const RULE_TITLE: ReadonlyMap<string, string> = new Map([...RULE_CATALOG, ...AWS_RULE_CATALOG].map(({ id, title }) => [id, title]));

/** O que o aviso usa de cada falha e de cada caminho. */
type Rated = Pick<Finding, 'ruleId' | 'severity'>;
type RatedPath = Pick<AttackPath, 'severity'>;

export interface Issues {
  readonly findings: readonly Rated[];
  readonly paths: readonly RatedPath[];
}

export interface AlertOptions {
  /** IDs do que está abrindo e fechando: contado à parte. Piora e dono novo ignoram esta lista. */
  readonly quiet?: ReadonlySet<string>;
  /** Chaves de `gapsIn` a contar agora. Sem ela, contam as que não existiam na varredura anterior. */
  readonly gaps?: readonly string[];
}

/** Problemas graves que o aviso conta do mesmo jeito. */
interface Group extends Issues {
  readonly label: 'Novo' | 'Piorou' | 'Aberto';
}

const PATHS_LINE: Readonly<Record<Group['label'], string>> = {
  Novo: 'Caminhos de ataque novos',
  Piorou: 'Caminhos de ataque que pioraram',
  Aberto: 'Caminhos de ataque abertos',
};

interface News {
  /** Pessoas que não eram donas do projeto e passaram a ser. Pode ser alguém que tomou o lugar da dona. */
  readonly newOwners: number;
  readonly problems: readonly Group[];
  readonly gone: Issues;
  /** Caminhos que já não chegam ao mesmo alvo. */
  readonly shortened: number;
  /** Eram graves, e desta vez não deu para verificar. */
  readonly unverified: Issues;
  readonly score: string;
  readonly unread: number;
  /** Há leitura incompleta a contar agora. O que já não era lido antes não se repete. */
  readonly lostSight: boolean;
  /** Acessos sem avaliação a contar agora. */
  readonly unrated: number;
}

/**
 * O que mudou de `previous` para `current`, ou null se nada merece acordar alguém.
 * Sem `previous` não há com o que comparar: vale o que está aberto agora, sem chamar de novo.
 *
 * A boa notícia sai quando algo grave foi corrigido e nada grave surgiu. Esperar zerar tudo
 * quase nunca avisaria: é normal um projeto manter alguma falha alta conhecida.
 */
export function buildAlert(previous: ScanResult | undefined, current: ScanResult, options: AlertOptions = {}): Alert | null {
  const news = previous === undefined ? firstSight(current) : newsSince(previous, current, options);
  if (news.newOwners > 0) return ownerAlert(news);
  const [worst] = [...news.problems].filter((group) => !isEmpty(group)).sort((a, b) => weight(b) - weight(a));
  if (worst !== undefined) return problemAlert(worst, news);
  if (news.lostSight) return incompleteAlert(news);
  if (news.unrated > 0) return unratedAlert(news);
  return isEmpty(news.gone) && news.shortened === 0 ? null : recoveryAlert(news, current);
}

/** O que a varredura não soube responder: recurso não lido ou acesso sem avaliação. Uma chave por item. */
export function gapsIn(scan: ScanResult): string[] {
  return [...unreadIn(scan).map(({ id, part }) => `${part} ${id}`), ...scan.inventory.warnings.filter(isUnrated)];
}

/** Conta em vez de só procurar: a resposta sem nome (ID vazio) pode ser de vários recursos. */
export function newGaps(previous: ScanResult, current: ScanResult): string[] {
  const left = new Map<string, number>();
  for (const key of gapsIn(previous)) left.set(key, (left.get(key) ?? 0) + 1);
  return gapsIn(current).filter((key) => {
    const known = left.get(key) ?? 0;
    left.set(key, known - 1);
    return known <= 0;
  });
}

export function isUnrated(gap: string): boolean {
  return gap.startsWith(UNRATED_ACCESS);
}

/** Sem saber o que havia antes, um dono trocado passaria calado: conta os donos e o que está aberto. */
export function buildStartAlert(current: ScanResult, restarted: boolean): Alert {
  return {
    title: restarted ? 'Vigia recomeçou do zero' : 'Vigia começou',
    body: lines(...(restarted ? ['Não sei o que mudou antes de agora.'] : []), ...overview(current)),
    urgency: 'normal',
    icon: 'olhos',
  };
}

/** O aviso da varredura anterior não chegou: conta tudo o que está aberto, sem dizer que é novo. */
export function buildCatchUpAlert(current: ScanResult): Alert {
  const open = buildAlert(undefined, current);
  return {
    title: open?.title ?? 'O último aviso não chegou',
    body: lines('O aviso da varredura anterior não chegou.', ...overview(current)),
    urgency: open?.urgency ?? 'normal',
    icon: 'olhos',
  };
}

/** O vigia desiste já na primeira varredura quando o erro não passa sozinho, como credencial vencida. */
export function buildStoppedAlert(): Alert {
  return {
    title: 'Vigia parou',
    body: lines('A primeira varredura falhou, e ele não está vigiando.', SEE_WHY),
    urgency: 'alta',
  };
}

export interface Flapping {
  readonly open: Issues;
  readonly closed: Issues;
}

/** `ongoing`: segue mudando. Senão, passou um dia inteiro parado, e os avisos normais voltam. */
export function buildFlappingAlert({ open, closed }: Flapping, ongoing: boolean): Alert {
  return {
    title: ongoing ? 'Está abrindo e fechando' : 'Parou de abrir e fechar',
    body: lines(
      ...ruleLines([...open.findings, ...closed.findings]),
      ...(isEmpty(open) ? [] : [`Agora aberto: ${tally(open).join(', ')}`]),
      ...(isEmpty(closed) ? [] : [`Agora fechado: ${tally(closed).join(', ')}`]),
      ongoing ? 'Enquanto durar, vem um resumo por dia. Falha nova, piora e dono novo avisam na hora.' : 'Ficou um dia sem mudar.',
      SEE_WHERE,
    ),
    urgency: isEmpty(open) && !ongoing ? 'normal' : 'alta',
  };
}

/** O que não saiu na hora e já mudou: sem ele, o que abriu e fechou nunca seria contado. */
export function asLate({ title, body }: Alert, lost: number): Alert {
  return {
    title: fit(`${LATE_MARK}${title}`),
    body: lines(
      body,
      'Este aviso não saiu na hora, e a situação pode ter mudado.',
      ...(lost === 0 ? [] : [`${count(lost, 'aviso mais antigo se perdeu', 'avisos mais antigos se perderam')}.`]),
    ),
    urgency: 'alta',
  };
}

export function buildTestAlert(): Alert {
  return {
    title: 'Teste de aviso do Sentinela',
    body: 'Se você lê isto no celular, os avisos funcionam. Nenhum projeto foi verificado.',
    // Com a urgência de um alerta de verdade: o teste também mostra se o celular toca.
    urgency: 'alta',
  };
}

/** Sem o motivo: ele traz nome de projeto e de conta. */
export function buildFailedScanAlert(): Alert {
  return {
    title: 'Varredura falhou',
    body: lines('Nada foi verificado desta vez. Uma falha nova passaria sem aviso.', SEE_WHY),
    urgency: 'alta',
  };
}

/** O vigia parou de conseguir verificar. O silêncio dele não pode parecer segurança. */
export function buildBlindAlert(failures: number): Alert {
  return {
    title: 'Vigia não consegue verificar',
    body: lines(`As últimas ${failures} varreduras falharam. Até voltar, uma falha nova passa sem aviso.`, SEE_WHY),
    urgency: 'alta',
  };
}

export function buildSightAlert(blindForMs: number): Alert {
  // O relógio do computador pode ter voltado no meio.
  const blindFor = blindForMs < 0 ? 'um tempo' : formatDuration(Math.max(1, Math.round(blindForMs / MINUTE_MS)) * MINUTE_MS);
  return {
    title: 'Vigia voltou a verificar',
    body: lines(`Ficou ${blindFor} sem verificar. Se algo grave surgiu nesse tempo, vem em outro aviso.`, 'Sentinela: o vigia está de volta.'),
    urgency: 'normal',
  };
}

/** Marca o que saiu de dados inventados, no título e no corpo: o aviso pode ser visto fora de contexto. */
export function asDemo(alert: Alert): Alert {
  return { ...alert, title: fit(`${DEMO_MARK}${alert.title}`), body: `${alert.body}\nDemonstração com dados inventados.` };
}

function firstSight(current: ScanResult): News {
  const { findings, attackPaths } = current;
  const unread = unreadIn(current).length;
  const score = securityScore(findings);
  return {
    newOwners: 0,
    problems: [{ label: 'Aberto', ...serious(findings, attackPaths) }],
    gone: { findings: [], paths: [] },
    shortened: 0,
    unverified: { findings: [], paths: [] },
    score: unread === 0 ? `Pontuação: ${score} de 100` : partialScore(score, unread),
    unread,
    lostSight: unread > 0,
    unrated: current.inventory.warnings.filter(isUnrated).length,
  };
}

function newsSince(previous: ScanResult, current: ScanResult, { quiet = new Set(), gaps = newGaps(previous, current) }: AlertOptions): News {
  const { findings, paths, unread: open } = compareScans(previous, current);
  const unread = withoutDoubts(open);
  const unreadBefore = unreadIn(previous);
  // `seenAgain` também traz o que já estava aberto por uma falha maior que saiu: fechar tudo menos uma porta é conserto.
  const wasUnread = (resourceId: string): boolean => unreadBefore.some(({ id }) => id === '' || id === resourceId);
  const owners = new Set(findings.newOwner);
  const loud = <T extends { readonly id: string }>(items: readonly T[]): T[] => items.filter(({ id }) => !quiet.has(id));
  return {
    newOwners: owners.size,
    problems: [
      { label: 'Novo', ...serious(loud(findings.opened).filter((finding) => !owners.has(finding)), loud(paths.opened)) },
      { label: 'Piorou', ...serious(findings.worsened.map((change) => change.after), paths.worsened.map((change) => change.after)) },
      { label: 'Aberto', ...serious(loud(findings.seenAgain).filter(({ resource }) => wasUnread(resource.id)), loud(paths.seenAgain)) },
    ],
    gone: serious(loud(findings.fixed), loud(paths.closed)),
    shortened: paths.shortened.filter(({ before, after }) => !quiet.has(before.id) && !quiet.has(after.id)).length,
    unverified: serious(findings.unverified, paths.unverified),
    // O que não foi verificado continua descontando: a nota não pode subir só porque faltou ler.
    score: scoreLine(securityScore(previous.findings), securityScore([...current.findings, ...findings.unverified]), unreadBefore.length, unread.length),
    unread: unread.length,
    lostSight: gaps.some((gap) => !isUnrated(gap)),
    unrated: gaps.filter(isUnrated).length,
  };
}

/** A seta só quando as duas pontas leram tudo: com leitura incompleta, ela pareceria melhora ou piora. */
function scoreLine(before: number, after: number, unreadBefore: number, unread: number): string {
  if (unread > 0) return partialScore(after, unread);
  return unreadBefore > 0
    ? `Pontuação: ${after}. Antes faltava ler ${count(unreadBefore, 'recurso', 'recursos')}.`
    : `Pontuação: ${before} → ${after}`;
}

function partialScore(score: number, unread: number): string {
  return `Pontuação: ${score}. Falta verificar ${count(unread, 'recurso', 'recursos')}, então ela pode mudar.`;
}

function overview(current: ScanResult): string[] {
  const news = firstSight(current);
  const open = serious(current.findings, current.attackPaths);
  const owners = new Set(current.findings.flatMap(({ exposes = [] }) => exposes.filter((item) => item.startsWith(OWNER_MARK)))).size;
  return [
    news.score,
    ...ruleLines(open.findings),
    ...(open.paths.length === 0 ? [] : [`${PATHS_LINE.Aberto}: ${open.paths.length}`]),
    ...(isEmpty(open) && news.unread === 0 ? ['Nada grave aberto.'] : []),
    // Na AWS o dono é o usuário raiz, e a varredura não conta donos.
    ...(current.inventory.provider === 'aws' ? [] : [ownersLine(owners)]),
    ...gapLines(news),
    SEE_WHERE,
  ];
}

function ownersLine(owners: number): string {
  return owners === 0
    ? 'Não achei pessoa dona do projeto.'
    : `Hoje, ${count(owners, 'pessoa ou grupo é dono', 'pessoas ou grupos são donos')} do projeto. Confira se você reconhece.`;
}

/** Todo caminho de ataque é grave, qualquer que seja a gravidade dos achados que o formam. */
function serious(findings: readonly Finding[], paths: readonly AttackPath[]): Issues {
  return { findings: atOrAbove(findings, 'alta'), paths };
}

function isEmpty({ findings, paths }: Issues): boolean {
  return findings.length === 0 && paths.length === 0;
}

/** Pelo comparador do núcleo, que também entende arquivo antigo, sem a lista pronta. */
function unreadIn(scan: ScanResult): readonly UnreadResource[] {
  return withoutDoubts(compareScans(scan, scan).unread);
}

/** Urgente seja qual for a gravidade: com uma só pessoa dona, o achado é baixo, mesmo que ela seja o invasor. */
function ownerAlert(news: News): Alert {
  const { newOwners, score, problems, gone } = news;
  return {
    title: newOwners === 1 ? 'Novo dono no projeto' : `${newOwners} donos novos no projeto`,
    body: lines(
      score,
      'Quem é dono controla tudo. Se não foi você que deu ou devolveu esse acesso, trate como invasão.',
      ...problems.filter((group) => !isEmpty(group)).map(groupLine),
      ...goneLine(gone),
      ...gapLines(news),
      SEE_WHERE,
    ),
    urgency: 'alta',
  };
}

function groupLine(group: Group): string {
  return `${group.label}: ${tally(group).join(', ')}`;
}

function problemAlert(worst: Group, news: News): Alert {
  const others = news.problems.filter((group) => group !== worst && !isEmpty(group));
  return {
    title: titleFor(worst.label, worst),
    body: lines(
      news.score,
      ...(worst.findings.length === 0 ? [CHAINED] : ruleLines(worst.findings)),
      ...(worst.findings.length === 0 || worst.paths.length === 0 ? [] : [`${PATHS_LINE[worst.label]}: ${worst.paths.length}`]),
      ...others.map(groupLine),
      ...goneLine(news.gone),
      ...gapLines(news),
      SEE_WHERE,
    ),
    urgency: 'alta',
  };
}

/** Urgência alta: a normal chega com ícone de "certo", e aqui algo deixou de ser visto. */
function incompleteAlert(news: News): Alert {
  return {
    title: 'Varredura incompleta',
    body: lines(news.score, ...gapLines(news), ...goneLine(news.gone), SEE_WHY),
    urgency: 'alta',
  };
}

function unratedAlert(news: News): Alert {
  return {
    title: count(news.unrated, 'acesso sem avaliação', 'acessos sem avaliação'),
    body: lines(news.score, ...gapLines(news), 'Pode ser inofensivo ou dar controle do projeto.', ...goneLine(news.gone), SEE_WHERE),
    urgency: 'alta',
  };
}

function recoveryAlert(news: News, current: ScanResult): Alert {
  const { gone, shortened, score, unread } = news;
  return {
    title: isEmpty(gone) ? fit(`Encurtado: ${countPaths(shortened)}`) : titleFor(goneLabel(gone), gone),
    body: lines(
      score,
      ...ruleLines(gone.findings),
      ...(gone.paths.length === 0 ? [] : [`Caminhos de ataque fechados: ${gone.paths.length}`]),
      ...(shortened === 0 ? [] : [`Caminhos que já não vão tão longe: ${shortened}`]),
      ...stillOpen(current, unread),
      ...gapLines(news),
      'Sentinela: não aparece mais na varredura.',
    ),
    urgency: 'normal',
  };
}

/** Uma só medida no título, a mais grave: é o que se lê de relance. */
function titleFor(label: string, issues: Issues): string {
  return fit(`${label}: ${tally(issues)[0] ?? ''}`);
}

/** Tira a palavra que a gravidade já deixa clara, quando o título passaria do limite. */
function fit(title: string): string {
  return title.length <= MAX_TITLE ? title : title.replace(/ falhas?(?= )| de ataque$| no projeto$/, '');
}

/** Da medida mais grave para a menos grave. Várias falhas altas juntas podem formar um caminho crítico. */
function tally({ findings, paths }: Issues): string[] {
  const critical = findings.filter(isCritical).length;
  const high = findings.length - critical;
  const measures: readonly (readonly [number, string])[] = [
    [critical, count(critical, 'falha crítica', 'falhas críticas')],
    ...(hasCritical(paths) ? [[paths.length, countPaths(paths.length)] as const] : []),
    [high, count(high, 'falha grave', 'falhas graves')],
    ...(hasCritical(paths) ? [] : [[paths.length, countPaths(paths.length)] as const]),
  ];
  return measures.filter(([total]) => total > 0).map(([, text]) => text);
}

function hasCritical(paths: readonly RatedPath[]): boolean {
  return paths.some(isCritical);
}

function isCritical({ severity }: Pick<Finding, 'severity'>): boolean {
  return severity === 'critica';
}

const WEIGHT = { criticalFinding: 4, criticalPath: 3, finding: 2, path: 1 } as const;

/** Para escolher qual grupo vai no título, na mesma ordem de `tally`. */
function weight({ findings, paths }: Issues): number {
  if (findings.some(isCritical)) return WEIGHT.criticalFinding;
  if (hasCritical(paths)) return WEIGHT.criticalPath;
  return findings.length > 0 ? WEIGHT.finding : WEIGHT.path;
}

function ruleLines(findings: readonly Rated[]): string[] {
  const byRule = new Map<string, { readonly finding: Rated; readonly total: number }>();
  for (const finding of findings) {
    // A mesma regra pode sair com gravidades diferentes.
    const key = `${finding.severity} ${finding.ruleId}`;
    byRule.set(key, { finding, total: (byRule.get(key)?.total ?? 0) + 1 });
  }
  const ranked = [...byRule.values()].sort(
    (a, b) => SEVERITY_RANK[b.finding.severity] - SEVERITY_RANK[a.finding.severity],
  );
  const shown = ranked.slice(0, MAX_RULE_LINES).map(
    ({ finding, total }) => `${SEVERITY_LABEL[finding.severity]}: ${titleOf(finding)}${total === 1 ? '' : ` (${total})`}`,
  );
  const hidden = ranked.length - shown.length;
  return hidden === 0 ? shown : [...shown, `e mais ${count(hidden, 'regra', 'regras')}`];
}

/** Pelo catálogo, nunca por `finding.title`: a varredura anterior vem de um arquivo que pode ter sido editado. */
function titleOf({ ruleId }: Rated): string {
  return RULE_TITLE.get(ruleId) ?? 'regra fora do catálogo';
}

function goneLine(gone: Issues): string[] {
  return isEmpty(gone) ? [] : [`${goneLabel(gone)}: ${tally(gone).join(', ')}`];
}

/** Falha se corrige, caminho se fecha: concorda com a medida que vem primeiro. */
function goneLabel(gone: Issues): string {
  const first = weight(gone);
  return first === WEIGHT.criticalPath || first === WEIGHT.path ? 'Fechado' : 'Corrigido';
}

/** Quantos recursos faltam já está na linha da pontuação. */
function gapLines({ unrated, unverified }: News): string[] {
  return [
    ...(isEmpty(unverified) ? [] : [`Pode seguir aberto: ${tally(unverified).join(', ')}`]),
    ...(unrated === 0 ? [] : [`${count(unrated, 'acesso', 'acessos')} que o Sentinela não sabe avaliar`]),
  ];
}

/** "Nada grave" só quando tudo foi lido. */
function stillOpen({ findings, attackPaths }: ScanResult, unread: number): string[] {
  const { critica, alta } = summarize(findings).bySeverity;
  const open = [
    ...(critica === 0 ? [] : [count(critica, 'crítica', 'críticas')]),
    ...(alta === 0 ? [] : [count(alta, 'alta', 'altas')]),
    ...(attackPaths.length === 0 ? [] : [countPaths(attackPaths.length)]),
  ];
  if (open.length > 0) return [`Segue aberto: ${open.join(', ')}`];
  return unread > 0 ? [] : ['Segue aberto: nada grave'];
}

function countPaths(total: number): string {
  return count(total, 'caminho de ataque', 'caminhos de ataque');
}

function count(total: number, one: string, many: string): string {
  return `${total} ${total === 1 ? one : many}`;
}

function lines(...parts: readonly string[]): string {
  return parts.join('\n');
}
