import type { AttackPath, Finding, ScanResult } from '@sentinela/core';
import { compareScans, securityScore, summarize } from '@sentinela/core';
import { formatDuration } from './duration.js';
import { unreadCount, unreadText } from './known.js';
import { clean } from './terminal.js';

interface Issues {
  readonly findings: readonly Finding[];
  readonly paths: readonly AttackPath[];
}

export type AlertOutcome = 'none' | 'delivered' | 'failed';

const OUTCOME_LABEL: Readonly<Record<AlertOutcome, string>> = {
  none: '',
  delivered: ' · aviso enviado',
  failed: ' · AVISO NÃO ENTREGUE',
};

/** Uma página de erro em HTML pode vir inteira na mensagem. */
const MAX_REASON = 240;

/** Uma linha por rodada: hora, pontuação e o que mudou desde a varredura anterior. */
export function roundLine(at: Date, previous: ScanResult | undefined, current: ScanResult, outcome: AlertOutcome): string {
  const score = String(securityScore(current.findings)).padStart(3);
  const news = previous === undefined ? baseline(current) : changes(previous, current);
  const unread = unreadCount(current);
  const partial = unread === 0 ? '' : ` · ${unreadText(unread)}`;
  return `${clock(at)}  ${score}/100  ${news}${partial}${OUTCOME_LABEL[outcome]}\n`;
}

export function failureLine(at: Date, failures: number, reason: string, retryInMs: number): string {
  const streak = failures === 1 ? 'a varredura falhou' : `a varredura falhou ${failures} vezes seguidas`;
  const oneLine = clean(reason.replace(/\s+/g, ' ')).slice(0, MAX_REASON);
  return `${clock(at)}  ${streak}. Nova tentativa em ${formatDuration(retryInMs)}. Motivo: ${oneLine}\n`;
}

function baseline({ findings, attackPaths }: ScanResult): string {
  return `começo: ${tally({ findings, paths: attackPaths }) || 'nada aberto'}`;
}

function changes(previous: ScanResult, current: ScanResult): string {
  const { findings, paths, unread } = compareScans(previous, current);
  const parts = [
    { label: 'DONO NOVO', text: findings.newOwner.length === 0 ? '' : String(findings.newOwner.length) },
    { label: 'novo', text: tally({ findings: findings.opened, paths: paths.opened }) },
    { label: 'piorou', text: tally({ findings: findings.worsened.map(({ after }) => after), paths: paths.worsened.map(({ after }) => after) }) },
    // Não dá para dizer que é novo: antes, ninguém tinha conseguido ler.
    { label: 'aberto', text: tally({ findings: findings.seenAgain, paths: paths.seenAgain }) },
    { label: 'corrigido', text: tally({ findings: findings.fixed, paths: paths.closed }) },
    { label: 'encurtado', text: tally({ findings: [], paths: paths.shortened.map(({ after }) => after) }) },
    { label: 'pode seguir aberto', text: tally({ findings: findings.unverified, paths: paths.unverified }) },
  ].filter(({ text }) => text !== '');
  if (parts.length === 0) return unread.length === 0 ? 'sem mudança' : 'sem mudança no que foi lido';
  return parts.map(({ label, text }) => `${label}: ${text}`).join(' · ');
}

/** "Menores" junta média e baixa, para a linha caber no terminal. */
function tally({ findings, paths }: Issues): string {
  const { critica, alta, media, baixa } = summarize(findings).bySeverity;
  const parts: readonly (readonly [number, string, string])[] = [
    [critica, 'crítica', 'críticas'],
    [alta, 'alta', 'altas'],
    [media + baixa, 'menor', 'menores'],
    [paths.length, 'caminho', 'caminhos'],
  ];
  return parts
    .filter(([count]) => count > 0)
    .map(([count, one, many]) => `${count} ${count === 1 ? one : many}`)
    .join(', ');
}

/** No fuso de quem está olhando a tela, com o dia: o vigia fica ligado por muito tempo. */
function clock(at: Date): string {
  const two = (value: number): string => String(value).padStart(2, '0');
  return `${two(at.getDate())}/${two(at.getMonth() + 1)} ${[at.getHours(), at.getMinutes(), at.getSeconds()].map(two).join(':')}`;
}
