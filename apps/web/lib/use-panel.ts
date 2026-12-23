import { useCallback, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import type { FindingFilter } from './filter';
import { filterFindings, isFiltering, NO_FILTER } from './filter';
import { groupFindings, groupKey } from './groups';
import { bestPlan, isOwnerGrant, planFirst } from './plan';
import type { PanelScan } from './scan-file';
import { steadily } from './steady';
import { useReplay } from './use-replay';
import { NO_IDS, toggled, useScanSet } from './use-scan-set';
import type { ScanHistory } from './use-scans';
import { viewOf, withFixes } from './view';

export const rowId = (findingId: string): string => `achado-${findingId}`;

/** Estado de tudo o que reage à varredura em tela: simulação, filtros, destaque e reprise. */
export function usePanel(scan: PanelScan, history: ScanHistory) {
  const { scans, index, goTo: showScan } = history;
  const plan = useMemo(() => bestPlan(scan.findings, scan.attackPaths), [scan]);
  const ordered = useMemo(() => planFirst(scan.findings, plan), [scan, plan]);
  const firstOpen = useMemo(() => new Set(ordered.slice(0, 1).map((f) => f.id)), [ordered]);
  const [fixedIds, updateFixed] = useScanSet(scan);
  const [openIds, updateOpen] = useScanSet(scan, firstOpen);
  const [openGroups, updateGroups] = useScanSet(scan);
  /** Na busca os grupos já abrem; aqui ficam os que a pessoa fechou. */
  const [shutGroups, updateShut] = useScanSet(scan);
  const [filter, setFilter] = useState<FindingFilter>(NO_FILTER);
  /** Achados apontados pelo mouse ou pelo foco, em qualquer parte da página. */
  const [litIds, setLitIds] = useState<readonly string[]>([]);
  const goTo = useCallback((next: number) => steadily(() => showScan(next)), [showScan]);
  const replay = useReplay(scans.length, index, goTo);
  const visible = useMemo(() => filterFindings(ordered, filter), [ordered, filter]);

  const planIds = useMemo(() => plan.map((step) => step.finding.id), [plan]);
  const entries = useMemo(() => groupFindings(visible, planIds), [visible, planIds]);
  const isSearching = filter.query.trim() !== '';
  const before = useMemo(() => viewOf(scan), [scan]);
  const after = useMemo(() => viewOf(withFixes(scan, fixedIds), fixedIds.size > 0), [scan, fixedIds]);
  const withPlan = useMemo(() => viewOf(withFixes(scan, new Set(planIds)), true), [scan, planIds]);
  const hasOwners = useMemo(() => scan.findings.some(isOwnerGrant), [scan]);
  const groupsShown = useMemo(
    () => (isSearching ? new Set(entries.flatMap(({ group }) => (group !== undefined && !shutGroups.has(group.key) ? [group.key] : []))) : openGroups),
    [isSearching, entries, shutGroups, openGroups],
  );

  const expandGroup = useCallback(
    (key: string, isOpen: boolean) => {
      const set = (ids: ReadonlySet<string>, has: boolean) => (ids.has(key) === has ? ids : toggled(ids, key));
      if (isSearching) updateShut((ids) => set(ids, !isOpen));
      else updateGroups((ids) => set(ids, isOpen));
    },
    [isSearching, updateShut, updateGroups],
  );
  /** Marca ou desmarca o grupo inteiro de uma vez. */
  const fixGroup = useCallback(
    (ids: readonly string[], isFixed: boolean, row: Element | null) =>
      steadily(
        () =>
          updateFixed((fixed) => {
            const next = new Set(fixed);
            for (const id of ids) {
              if (isFixed) next.add(id);
              else next.delete(id);
            }
            return next;
          }),
        row,
      ),
    [updateFixed],
  );

  const toggleFix = useCallback(
    (id: string) => steadily(() => updateFixed((ids) => toggled(ids, id)), document.getElementById(rowId(id))),
    [updateFixed],
  );
  const expand = useCallback(
    (id: string, isOpen: boolean) => updateOpen((ids) => (ids.has(id) === isOpen ? ids : toggled(ids, id))),
    [updateOpen],
  );

  /** Leva a pessoa até o achado na lista, já aberto, mesmo que um filtro o escondesse. */
  const inspect = useCallback(
    (id: string) => {
      // A linha pode não existir ainda: sem desenhar antes, não haveria o que focar.
      flushSync(() => {
        setFilter((current) => (filterFindings(scan.findings, current).some((f) => f.id === id) ? current : NO_FILTER));
        expand(id, true);
        const target = planIds.includes(id) ? undefined : scan.findings.find((f) => f.id === id);
        if (target !== undefined) {
          const key = groupKey(target);
          updateGroups((keys) => new Set([...keys, key]));
          updateShut((keys) => (keys.has(key) ? toggled(keys, key) : keys));
        }
        setLitIds([id]);
      });
      const row = document.getElementById(rowId(id));
      row?.scrollIntoView({ block: 'center' });
      row?.querySelector('summary')?.focus({ preventScroll: true });
    },
    [scan, planIds, expand, updateGroups, updateShut],
  );

  /** Outra varredura na tela, outra história: recomeça pela nota, sem os filtros da anterior. */
  function startOver(change: () => void) {
    // Primeiro a troca: se o arquivo for recusado, nada do que está na tela muda.
    change();
    replay.stop();
    setFilter(NO_FILTER);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  return {
    before,
    after,
    plan,
    planIds,
    hasOwners,
    withPlan,
    isPlanApplied: planIds.every((id) => fixedIds.has(id)),
    fixedIds,
    openIds,
    litIds,
    filter,
    visible,
    entries,
    groupsShown,
    expandGroup,
    fixGroup,
    isFiltering: isFiltering(filter),
    replay: replay.status,
    toggleFix,
    expand,
    inspect,
    light: setLitIds,
    changeFilter: (change: Partial<FindingFilter>) => setFilter((current) => ({ ...current, ...change })),
    clearFilter: () => setFilter(NO_FILTER),
    applyPlan: () => steadily(() => updateFixed((ids) => new Set([...ids, ...planIds]))),
    clearSimulation: () => steadily(() => updateFixed(() => NO_IDS)),
    play: () => {
      updateFixed(() => NO_IDS);
      replay.play();
    },
    pause: replay.pause,
    selectScan: (next: number) => {
      replay.stop();
      goTo(next);
    },
    openScans: (next: readonly PanelScan[]) => startOver(() => history.open(next)),
    backToDemo: () => startOver(history.backToDemo),
    showOtherDemo: () => startOver(() => history.otherDemo?.show()),
  };
}

export type Panel = ReturnType<typeof usePanel>;
