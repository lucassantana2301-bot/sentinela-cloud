'use client';

import type { AttackPath, Finding } from '@sentinela/core/browser';
import { useMemo, useRef } from 'react';
import type { FindingFilter } from '../lib/filter';
import { isFiltering } from '../lib/filter';
import type { ListEntry } from '../lib/groups';
import { pathsByFinding } from '../lib/plan';
import type { FindingIds } from '../lib/use-scan-set';
import { counted } from '../lib/view';
import { FindingFilters } from './finding-filters';
import { FindingGroup } from './finding-group';
import type { FindingActions } from './finding-item';
import { FindingItem } from './finding-item';
import './finding-list.css';

interface Props extends FindingActions {
  readonly findings: readonly Finding[];
  /** Quantos passam pelos filtros. */
  readonly visible: number;
  /** Os que passam, com os iguais juntos. */
  readonly entries: readonly ListEntry[];
  readonly paths: readonly AttackPath[];
  /** IDs do plano, na ordem dele. */
  readonly planIds: readonly string[];
  readonly filter: FindingFilter;
  readonly fixedIds: FindingIds;
  readonly openIds: FindingIds;
  /** Grupos abertos. */
  readonly openGroups: FindingIds;
  readonly litIds: readonly string[];
  readonly onFilter: (change: Partial<FindingFilter>) => void;
  readonly onClearFilter: () => void;
  readonly onExpandGroup: (key: string, isOpen: boolean) => void;
  readonly onFixGroup: (findingIds: readonly string[], isFixed: boolean, row: Element | null) => void;
}

export function FindingList({ findings, visible, entries, paths, planIds, filter, fixedIds, openIds, openGroups, litIds, onFilter, onClearFilter, onExpandGroup, onFixGroup, ...actions }: Props) {
  const search = useRef<HTMLInputElement>(null);
  const pathsOf = useMemo(() => pathsByFinding(paths), [paths]);
  const lit = useMemo(() => new Set(litIds), [litIds]);

  /** O botão some ao ser usado: o foco segue para a busca, que é por onde se filtra de novo. */
  function clear() {
    onClearFilter();
    search.current?.focus({ preventScroll: true });
  }

  return (
    <div className="fix" id="lista" tabIndex={-1} role="region" aria-label="Lista de achados">
      {findings.length === 0 ? (
        <p className="empty">Isso vale para o que o scanner verifica, não para tudo. Varra de novo depois de cada mudança.</p>
      ) : (
        <>
          <FindingFilters searchRef={search} findings={findings} filter={filter} onChange={onFilter} />
          <p className="result-count">
            <span role="status">{isFiltering(filter) ? `${visible} de ${counted(findings.length, 'achado', 'achados')}` : counted(findings.length, 'achado', 'achados')}</span>
            {isFiltering(filter) && (
              <button type="button" onClick={clear}>
                Limpar filtros
              </button>
            )}
          </p>
          {visible === 0 ? (
            <p className="empty">Nenhum achado com esses filtros. Isso não quer dizer que essa parte está segura.</p>
          ) : (
            <ol className="findings surface" data-long={entries.length > LONG_LIST}>
              {entries.map(({ finding, group }) =>
                group === undefined ? (
                  <FindingItem
                    key={finding.id}
                    finding={finding}
                    paths={pathsOf.get(finding.id)}
                    step={planIds.indexOf(finding.id) + 1}
                    isFixed={fixedIds.has(finding.id)}
                    isOpen={openIds.has(finding.id)}
                    isLit={lit.has(finding.id)}
                    {...actions}
                  />
                ) : (
                  <FindingGroup
                    key={group.key}
                    group={group}
                    pathsOf={pathsOf}
                    fixedIds={fixedIds}
                    openIds={openIds}
                    lit={lit}
                    isOpen={openGroups.has(group.key)}
                    onExpandGroup={onExpandGroup}
                    onFixGroup={onFixGroup}
                    {...actions}
                  />
                ),
              )}
            </ol>
          )}
        </>
      )}
    </div>
  );
}

/** Daí em diante o navegador só desenha as linhas perto da tela. Em lista curta isso deixaria buracos na impressão. */
const LONG_LIST = 80;
