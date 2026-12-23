import type { AttackPath, SeveritySummary, Severity } from '@sentinela/core/browser';
import { pathsAfterFixes, securityScore, summarize } from '@sentinela/core/browser';
import type { Cloud } from './cloud';
import { cloudOf } from './cloud';
import { VERSION_1_RULES } from './rules';
import type { PanelScan } from './scan-file';

/** `parcial`: nada grave apareceu, mas nem tudo foi verificado. Não pode parecer ambiente limpo. */
export type Posture = 'risco' | 'atencao' | 'ordem' | 'parcial';

const LABEL: Readonly<Record<Posture, string>> = {
  risco: 'Em risco',
  atencao: 'Atenção',
  ordem: 'Em ordem',
  parcial: 'Verificação parcial',
};
/** Na simulação nada aconteceu ainda: o tempo do verbo diz isso. */
const SIMULATED_LABEL: Readonly<Record<Posture, string>> = {
  risco: 'Ainda em risco',
  atencao: 'Ainda pede atenção',
  ordem: 'Ficaria em ordem',
  parcial: 'Verificação parcial',
};

const PLURAL: Readonly<Record<Severity, readonly [string, string]>> = {
  critica: ['crítica', 'críticas'],
  alta: ['alta', 'altas'],
  media: ['média', 'médias'],
  baixa: ['baixa', 'baixas'],
};

export function severityWord(severity: Severity, count: number): string {
  return PLURAL[severity][count === 1 ? 0 : 1];
}

export function counted(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

export interface ScanView {
  readonly score: number;
  readonly summary: SeveritySummary;
  readonly openPaths: number;
  readonly posture: Posture;
  /** A situação em uma ou duas palavras. */
  readonly label: string;
  readonly verdict: string;
}

export function viewOf(scan: PanelScan, isSimulated = false): ScanView {
  const { findings, attackPaths } = scan;
  const score = securityScore(findings);
  const summary = summarize(findings);
  const posture = postureOf(score, summary, attackPaths, isPartial(scan));
  return {
    score,
    summary,
    openPaths: attackPaths.length,
    posture,
    label: (isSimulated ? SIMULATED_LABEL : LABEL)[posture],
    verdict: posture === 'parcial' ? partialVerdict(summary, scan) : verdictOf(summary, score, attackPaths.length, isSimulated, cloudOf(scan.inventory.provider)),
  };
}

/** A varredura como ficaria com os achados marcados já corrigidos. */
export function withFixes(scan: PanelScan, fixedIds: ReadonlySet<string>): PanelScan {
  if (fixedIds.size === 0) return scan;
  return {
    ...scan,
    findings: scan.findings.filter((f) => !fixedIds.has(f.id)),
    attackPaths: pathsAfterFixes(scan.attackPaths, fixedIds),
  };
}

/** Nem tudo foi verificado: arquivo antigo, ou algo que a varredura não conseguiu ler. */
function isPartial({ fromVersion1, inventory: { warnings, unread = [] } }: PanelScan): boolean {
  return fromVersion1 === true || warnings.length > 0 || unread.length > 0;
}

/**
 * Uma falha ou um caminho crítico basta para "em risco", por mais alta que seja a pontuação. "Em ordem" exige que
 * não haja falha alta, nem caminho aberto, nem leitura incompleta.
 */
function postureOf(score: number, { bySeverity }: SeveritySummary, paths: readonly AttackPath[], hasGaps: boolean): Posture {
  if (bySeverity.critica > 0 || score < 50 || paths.some((path) => path.severity === 'critica')) return 'risco';
  if (score < 80 || bySeverity.alta > 0 || paths.length > 0) return 'atencao';
  return hasGaps ? 'parcial' : 'ordem';
}

/** Só a situação. O que fazer primeiro quem diz é o plano. */
function verdictOf({ total, bySeverity }: SeveritySummary, score: number, openPaths: number, isSimulated: boolean, { ofTarget }: Cloud): string {
  if (openPaths > 0) {
    return openPaths === 1
      ? `Um caminho aberto ${isSimulated ? 'levaria' : 'leva'} da internet até dentro ${ofTarget}.`
      : `${openPaths} caminhos abertos ${isSimulated ? 'levariam' : 'levam'} da internet até dentro ${ofTarget}.`;
  }
  const { critica, alta, media } = bySeverity;
  if (critica > 0) return `${critica === 1 ? 'Uma falha crítica' : `${critica} falhas críticas`} ${isSimulated ? 'sem correção' : critica === 1 ? 'aberta' : 'abertas'}.`;
  if (alta > 0) return `Nenhuma falha crítica, mas ${alta === 1 ? 'uma' : alta} de gravidade alta.`;
  // Muitas médias derrubam a nota: "nada grave" ao lado de uma nota baixa pareceria engano.
  if (total > 0 && score < 80) return `Nenhuma falha crítica ou alta, mas ${media === 0 ? `${total} menores` : `${media} de gravidade média`} pesam juntas na nota.`;
  if (total > 0) return isSimulated ? 'Nada grave, só ajustes menores.' : 'Nada grave. Restam ajustes menores.';
  return isSimulated ? 'Nenhum achado restaria nas regras verificadas.' : 'Nenhum achado nas regras verificadas.';
}

function partialVerdict({ total }: SeveritySummary, { fromVersion1, inventory: { provider } }: PanelScan): string {
  const found = total > 0 ? 'Nada grave' : 'Nenhum achado';
  return fromVersion1 === true
    ? `${found}, mas este arquivo antigo só passou por ${VERSION_1_RULES.size} das ${cloudOf(provider).catalog.length} regras.`
    : `${found} no que foi lido.`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Da primeira à última varredura, em uma frase. Ex.: "De 2 para 65 pontos em 21 dias." */
export function describeEvolution(points: readonly { readonly at: string; readonly score: number }[]): string {
  const first = points[0];
  const last = points.at(-1);
  if (first === undefined || last === undefined || points.length === 1) return 'Uma varredura até aqui.';
  if (first.score === last.score) return `A nota segue em ${counted(last.score, 'ponto', 'pontos')}.`;
  const days = Math.round((Date.parse(last.at) - Date.parse(first.at)) / DAY_MS);
  return `De ${first.score} para ${counted(last.score, 'ponto', 'pontos')} ${days === 0 ? 'no mesmo dia' : `em ${counted(days, 'dia', 'dias')}`}.`;
}

/** Fuso fixo: o HTML gerado no build precisa ser igual ao que o navegador monta. */
const TIME_ZONE = 'America/Sao_Paulo';
const SHORT = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', timeZone: TIME_ZONE });
const LONG = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: TIME_ZONE });

export const shortDate = (iso: string): string => SHORT.format(new Date(iso));
export const longDate = (iso: string): string => LONG.format(new Date(iso));

export function projectName(scope: string): string {
  return scope.replace(/^(?:projects|accounts)\//, '');
}
