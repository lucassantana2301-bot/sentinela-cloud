'use client';

import { SEVERITY_WEIGHT } from '@sentinela/core/browser';
import { resourceLabel } from '../lib/finding-text';
import type { PlanStep } from '../lib/plan';
import type { FindingIds } from '../lib/use-scan-set';

export interface PlanMarks {
  readonly fixedIds: FindingIds;
  readonly litIds: readonly string[];
  readonly onToggle: (findingId: string) => void;
  readonly onLight: (findingIds: readonly string[]) => void;
}

/** Um conserto do plano, com o motivo. Marcar simula só ele. */
export function PlanItem({ step: { finding, reason }, fixedIds, litIds, onToggle, onLight }: PlanMarks & { readonly step: PlanStep }) {
  const light = () => onLight([finding.id]);
  const dim = () => onLight([]);
  return (
    <label className="plan-item" data-lit={litIds.includes(finding.id)} onPointerEnter={light} onPointerLeave={dim} onFocus={light} onBlur={dim}>
      <input type="checkbox" checked={fixedIds.has(finding.id)} onChange={() => onToggle(finding.id)} />
      <span className="plan-name">
        {finding.title} <code>{resourceLabel(finding)}</code>
      </span>
      <span className="plan-points">+{SEVERITY_WEIGHT[finding.severity]}</span>
      <span className="plan-reason">{reason}</span>
    </label>
  );
}
