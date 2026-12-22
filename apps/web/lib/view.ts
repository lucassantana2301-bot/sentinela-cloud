import type { ScanDiff, ScanResult, SeveritySummary, Severity } from '@sentinela/core/browser';
import { securityScore, summarize } from '@sentinela/core/browser';

export type Posture = 'risco' | 'atencao' | 'ordem';

export const POSTURE_LABEL: Readonly<Record<Posture, string>> = {
  risco: 'Em risco',
  atencao: 'Atenção',
  ordem: 'Em ordem',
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

export interface ScanView {
  readonly score: number;
  readonly summary: SeveritySummary;
  readonly posture: Posture;
  readonly verdict: string;
}

export function viewOf(scan: ScanResult): ScanView {
  const score = securityScore(scan.findings);
  const summary = summarize(scan.findings);
  return { score, summary, posture: postureOf(score, summary), verdict: verdictOf(summary) };
}

/** Uma falha crítica basta para "em risco", por mais alta que seja a pontuação. */
function postureOf(score: number, { bySeverity }: SeveritySummary): Posture {
  if (bySeverity.critica > 0 || score < 50) return 'risco';
  return score >= 80 ? 'ordem' : 'atencao';
}

function verdictOf({ total, bySeverity }: SeveritySummary): string {
  const { critica, alta } = bySeverity;
  if (critica > 0) return critica === 1 ? 'Uma falha crítica aberta. Corrija primeiro.' : `${critica} falhas críticas abertas. Corrija primeiro.`;
  if (alta > 0) return `Nenhuma falha crítica. Comece ${alta === 1 ? 'pelo achado' : `pelos ${alta} achados`} de gravidade alta.`;
  return total > 0 ? 'Nada grave. Restam ajustes menores.' : 'Nenhum achado nas regras verificadas.';
}

export function describeDiff({ opened, fixed }: ScanDiff): string {
  if (opened.length === 0 && fixed.length === 0) return 'Nada mudou desde a varredura anterior.';
  const parts = [
    fixed.length > 0 ? `${fixed.length} ${fixed.length === 1 ? 'corrigido' : 'corrigidos'}` : '',
    opened.length > 0 ? `${opened.length} ${opened.length === 1 ? 'novo' : 'novos'}` : '',
  ].filter(Boolean);
  return `Desde a varredura anterior: ${parts.join(' e ')}.`;
}

/** Fuso fixo: o HTML gerado no build precisa ser igual ao que o navegador monta. */
const TIME_ZONE = 'America/Sao_Paulo';
const SHORT = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', timeZone: TIME_ZONE });
const LONG = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: TIME_ZONE });

export const shortDate = (iso: string): string => SHORT.format(new Date(iso));
export const longDate = (iso: string): string => LONG.format(new Date(iso));

export function projectName(scope: string): string {
  return scope.replace(/^projects\//, '');
}
