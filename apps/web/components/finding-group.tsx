'use client';

import type { AttackPath } from '@sentinela/core/browser';
import { SEVERITY_LABEL, SEVERITY_WEIGHT } from '@sentinela/core/browser';
import { memo, useEffect, useRef, useState } from 'react';
import { areaOf } from '../lib/finding-text';
import type { FindingGroup as Group } from '../lib/groups';
import { totalsOf } from '../lib/groups';
import type { FindingIds } from '../lib/use-scan-set';
import { counted } from '../lib/view';
import type { FindingActions } from './finding-item';
import { FindingItem } from './finding-item';

/** Num projeto grande um grupo tem centenas de recursos: desenhar todos de uma vez travaria a página. */
const FIRST_ROWS = 40;
const MORE_ROWS = 100;

interface Props extends FindingActions {
  readonly group: Group;
  readonly pathsOf: ReadonlyMap<string, readonly AttackPath[]>;
  readonly fixedIds: FindingIds;
  readonly openIds: FindingIds;
  readonly lit: FindingIds;
  readonly isOpen: boolean;
  readonly onExpandGroup: (key: string, isOpen: boolean) => void;
  readonly onFixGroup: (findingIds: readonly string[], isFixed: boolean, row: Element | null) => void;
}

/** A mesma falha em vários recursos: uma linha, que abre em uma linha por recurso. */
export const FindingGroup = memo(function FindingGroup({ group, pathsOf, fixedIds, openIds, lit, isOpen, onExpandGroup, onFixGroup, ...actions }: Props) {
  const { key, severity, title, findings } = group;
  const { fixed, open, regained } = totalsOf(group, fixedIds);
  const isAllFixed = fixed === findings.length;
  const row = useRef<HTMLLIElement>(null);
  const rows = useRef<HTMLOListElement>(null);
  const [limit, setLimit] = useState(FIRST_ROWS);
  const isGrown = useRef(false);

  // Um achado aberto por outra parte do painel aparece mesmo que esteja além do limite.
  const shown = findings.filter(({ id }, index) => index < limit || openIds.has(id));
  const hidden = findings.length - shown.length;

  // O botão desce, ou some, depois de usado: o foco vai para a primeira linha nova.
  useEffect(() => {
    if (!isGrown.current) return;
    isGrown.current = false;
    rows.current?.children[limit - MORE_ROWS]?.querySelector('summary')?.focus();
  }, [limit]);

  return (
    <li ref={row} className="finding finding-group" data-severity={severity} data-fixed={isAllFixed} data-lit={!isOpen && findings.some(({ id }) => lit.has(id))}>
      <label className="finding-check">
        <input
          type="checkbox"
          checked={isAllFixed}
          ref={(box) => {
            if (box !== null) box.indeterminate = fixed > 0 && !isAllFixed;
          }}
          onChange={() => onFixGroup(findings.map(({ id }) => id), !isAllFixed, row.current)}
        />
        <span className="sr-only">
          Simular a correção dos {findings.length} recursos: {title}
        </span>
      </label>
      <details open={isOpen} onToggle={(event) => event.target === event.currentTarget && onExpandGroup(key, event.currentTarget.open)}>
        {/* Abre pelo estado, e não pelo navegador: assim as linhas já existem quando o bloco começa a deslizar. */}
        <summary
          className="disclosure"
          onClick={(event) => {
            event.preventDefault();
            onExpandGroup(key, !isOpen);
          }}
        >
          <span className="finding-weight">
            <i style={{ '--weight': SEVERITY_WEIGHT[severity] }} />
            {SEVERITY_LABEL[severity]}
          </span>
          <h3 className="finding-name">
            <span className="finding-title">{title}</span>{' '}
            <span className="finding-count">
              {findings.length} recursos
              {fixed > 0 && !isAllFixed && <span>, {counted(fixed, 'corrigido', 'corrigidos')} na simulação</span>}
            </span>
          </h3>
          <span className="finding-area">{areaOf(group)}</span>
          <span className="finding-points">{isAllFixed ? `+${regained}` : `−${open}`} pts</span>
        </summary>
        {isOpen && (
          <>
            <ol ref={rows} className="finding-rows">
              {shown.map((finding) => (
                <FindingItem
                  key={finding.id}
                  finding={finding}
                  paths={pathsOf.get(finding.id)}
                  step={0}
                  isNested
                  isFixed={fixedIds.has(finding.id)}
                  isOpen={openIds.has(finding.id)}
                  isLit={lit.has(finding.id)}
                  {...actions}
                />
              ))}
            </ol>
            {hidden > 0 && (
              <button
                type="button"
                className="finding-more"
                onClick={() => {
                  isGrown.current = true;
                  setLimit(limit + MORE_ROWS);
                }}
              >
                Mostrar mais {Math.min(hidden, MORE_ROWS)}, de {hidden} que faltam
              </button>
            )}
          </>
        )}
      </details>
    </li>
  );
});
