import type { AttackPath, Finding } from '@sentinela/core/browser';
import { pathsAfterFixes } from '@sentinela/core/browser';
import { useMemo } from 'react';
import { bestPlan } from '../../lib/plan';
import { ArrowIcon } from './icons';

interface Props {
  readonly paths: readonly AttackPath[];
  readonly findings: readonly Finding[];
  readonly fixedIds: ReadonlySet<string>;
  readonly onInspect: (findingId: string) => void;
}

/**
 * O próximo conserto, pelo mesmo cálculo do plano. Quando nada mais ajuda na simulação, volta a indicar o primeiro:
 * na nuvem, nada mudou. É botão nos dois casos, porque virar texto tiraria o foco de quem está no teclado.
 */
export function PathTip({ paths, findings, fixedIds, onInspect }: Props) {
  // O destaque muda a cada movimento do mouse; o plano, só com os achados e a simulação.
  const open = useMemo(() => pathsAfterFixes(paths, fixedIds).length, [paths, fixedIds]);
  const following = useMemo(() => bestPlan(findings, paths, { fixedIds, size: 1 })[0], [findings, paths, fixedIds]);
  const first = useMemo(() => bestPlan(findings, paths, { size: 1 })[0], [findings, paths]);
  const isFollowing = following !== undefined && following.breaks.length > 0;
  const next = isFollowing ? following : first;
  if (next === undefined || next.breaks.length === 0) return null;
  const { finding, breaks } = next;
  return (
    <button type="button" className="am-tip" onClick={() => onInspect(finding.id)}>
      <span>
        <small>{isFollowing ? adviceText(breaks.length, open) : 'Na nuvem nada mudou ainda. Corrija primeiro'}</small> <strong>{finding.title}</strong> <small>em {finding.resource.name}</small>
      </span>
      <ArrowIcon />
    </button>
  );
}

function adviceText(breaks: number, open: number): string {
  if (open === 1) return 'Para interromper o que falta';
  if (breaks === 1) return 'Comece por';
  return `Uma única correção interrompe ${breaks === open ? 'todos eles' : `${breaks} deles`}`;
}
