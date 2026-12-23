import type { AttackPath, Change, Finding, ScanComparison } from '@sentinela/core/browser';
import { compareScans } from '@sentinela/core/browser';
import { VERSION_1_RULES } from './rules';
import type { PanelScan } from './scan-file';
import { counted } from './view';

/** Um grupo da comparação, já com o nome que aparece na tela. */
export interface ChangeGroup {
  readonly title: string;
  /** `good`: melhorou de verdade. `alarm`: pede uma conferência agora, seja qual for a gravidade. */
  readonly tone: 'good' | 'alarm' | 'plain';
  /** O que fazer com o grupo inteiro. */
  readonly advice?: string;
  readonly items: readonly ChangeItem[];
}

export interface ChangeItem {
  readonly id: string;
  readonly severity: Finding['severity'];
  readonly title: string;
  readonly resource?: string;
  /** O que piorou ou o que sobrou, em poucas palavras. */
  readonly note?: string;
}

export interface Changes {
  /** Em poucas frases, com o que a comparação não consegue garantir. */
  readonly summary: string;
  /** Só os que têm alguma coisa, do que mais importa ao que menos importa. */
  readonly groups: readonly ChangeGroup[];
}

/** O que mudou entre duas varreduras do mesmo projeto. A conta é a do motor, a mesma do aviso no celular. */
export function changesSince(previous: PanelScan, scan: PanelScan): Changes {
  const hasOldFile = previous.fromVersion1 === true || scan.fromVersion1 === true;
  const comparison = compareScans(...(hasOldFile ? [comparable(previous), comparable(scan)] as const : [previous, scan] as const));
  return {
    summary: [
      describeFindings(comparison),
      hasOldFile
        ? `Uma das duas é de uma versão antiga: só as ${VERSION_1_RULES.size} regras que ela tinha entram na comparação.`
        : describePaths(previous.attackPaths.length, scan.attackPaths.length, comparison),
      describeGaps(comparison),
    ]
      .filter(Boolean)
      .join(' '),
    groups: groupsOf(comparison),
  };
}

/** O que a versão 1 nem procurava não apareceu agora nem foi corrigido. Caminho, ela não calculava. */
function comparable(scan: PanelScan): PanelScan {
  return { ...scan, attackPaths: [], findings: scan.findings.filter(({ ruleId }) => VERSION_1_RULES.has(ruleId)) };
}

function groupsOf({ findings, paths }: ScanComparison): ChangeGroup[] {
  const newOwners = new Set(findings.newOwner);
  const groups: ChangeGroup[] = [
    {
      title: 'Novo dono do projeto',
      tone: 'alarm',
      advice: 'Você reconhece esta pessoa? Dono controla tudo, até quem mais entra. Se não reconhece, trate como invasão: abra o achado e veja o que fazer.',
      items: findings.newOwner.map((finding) => ({ ...ofFinding(finding), note: `Quem: ${finding.detail.split(' ', 1)[0]?.replace(/^user:/, '')}` })),
    },
    { title: 'Piorou', tone: 'plain', items: [...findings.worsened.map(worse), ...paths.worsened.map(({ after }) => ofPath(after))] },
    { title: 'Novo', tone: 'plain', items: findings.opened.filter((finding) => !newOwners.has(finding)).map((finding) => ofFinding(finding)) },
    { title: 'Caminho novo', tone: 'plain', items: paths.opened.map((path) => ofPath(path)) },
    { title: 'Corrigido', tone: 'good', items: findings.fixed.map((finding) => ofFinding(finding)) },
    { title: 'Caminho fechado', tone: 'good', items: paths.closed.map((path) => ofPath(path)) },
    {
      title: 'Caminho mais curto',
      tone: 'good',
      items: paths.shortened.map(({ before, after }) => ({ ...ofPath(before), severity: after.severity, note: `Agora para em ${after.steps.at(-1)?.label ?? 'um ponto antes'}.` })),
    },
    {
      title: 'Não foi possível verificar',
      tone: 'plain',
      items: [...findings.unverified.map((finding) => ofFinding(finding)), ...paths.unverified.map((path) => ofPath(path))],
    },
    {
      title: 'Aberto, mas não é novidade',
      tone: 'plain',
      items: [...findings.seenAgain.map((finding) => ofFinding(finding)), ...paths.seenAgain.map((path) => ofPath(path))],
    },
  ];
  return groups.filter(({ items }) => items.length > 0);
}

const ofFinding = ({ id, severity, title, resource }: Finding): ChangeItem => ({ id, severity, title, resource: resource.name });
const ofPath = ({ id, severity, title }: AttackPath): ChangeItem => ({ id, severity, title });

function worse({ before, after }: Change<Finding>): ChangeItem {
  const known = new Set(before.exposes);
  const added = before.exposes === undefined ? [] : (after.exposes ?? []).filter((part) => !known.has(part));
  if (added.length === 0) return { ...ofFinding(after), note: 'Ficou mais grave.' };
  return { ...ofFinding(after), note: `Agora também: ${added.slice(0, 3).map(readable).join(', ')}${added.length > 3 ? ` e mais ${added.length - 3}` : ''}.` };
}

/** Uma concessão chega como "membro|papel". */
const readable = (part: string): string => part.replaceAll('|', ' com ');

function describeFindings({ findings: { opened, worsened, fixed, seenAgain, unverified } }: ScanComparison): string {
  const parts = [
    fixed.length > 0 && counted(fixed.length, 'corrigido', 'corrigidos'),
    opened.length > 0 && counted(opened.length, 'novo', 'novos'),
    worsened.length > 0 && counted(worsened.length, 'piorou', 'pioraram'),
  ].filter((part) => part !== false);
  if (parts.length > 0) return `Desde a varredura anterior: ${joined(parts)}.`;
  return seenAgain.length + unverified.length === 0 ? 'Nenhum achado mudou desde a varredura anterior.' : 'Nada foi corrigido nem apareceu de novo desde a varredura anterior.';
}

function describePaths(from: number, to: number, { paths: { opened, shortened } }: ScanComparison): string {
  const count = from === to ? '' : `Caminhos de ataque: de ${from} para ${to}.`;
  const shorter = shortened.length > 0 && `${counted(shortened.length, 'caminho ficou mais curto', 'caminhos ficaram mais curtos')}: a entrada continua, mas já não chega ao mesmo alvo.`;
  // Com a mesma contagem, um que fechou e outro que abriu passariam em branco.
  const swapped = from === to && opened.length > 0 && `${counted(opened.length, 'caminho de ataque novo', 'caminhos de ataque novos')}.`;
  return [count, swapped, shorter].filter(Boolean).join(' ');
}

function describeGaps({ findings, paths }: ScanComparison): string {
  const missing = findings.unverified.length + paths.unverified.length;
  return missing === 0 ? '' : `${missing === 1 ? 'Um item sumiu' : `${missing} itens sumiram`} porque o recurso não foi lido desta vez: não quer dizer que foi corrigido.`;
}

function joined(parts: readonly string[]): string {
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} e ${parts.at(-1) ?? ''}`;
}
