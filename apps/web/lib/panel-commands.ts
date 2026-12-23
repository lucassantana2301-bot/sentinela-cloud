import type { Finding } from '@sentinela/core/browser';
import type { Command } from './commands';
import { searchable } from './filter';
import type { PanelScan } from './scan-file';
import type { ReplayStatus } from './use-replay';
import { REPLAY_LABEL } from './use-replay';
import { counted, longDate, viewOf } from './view';

export const SECTIONS = [
  { id: 'mapa', name: 'Caminhos', label: 'Ir para os caminhos de ataque' },
  { id: 'achados', name: 'Achados', label: 'Ir para os achados' },
  { id: 'evolucao', name: 'Evolução', label: 'Ir para a evolução' },
  { id: 'aviso', name: 'Celular', label: 'Ir para o aviso no celular' },
] as const;

export interface PanelState {
  readonly findings: readonly Finding[];
  readonly scans: readonly PanelScan[];
  readonly isDemo: boolean;
  /** Nome do botão que troca a demonstração de nuvem. Ausente quando não há outra. */
  readonly otherDemo?: string;
  readonly isFiltering: boolean;
  readonly isPlanApplied: boolean;
  readonly marked: number;
  readonly replay: ReplayStatus;
}

export interface PanelActions {
  readonly applyPlan: () => void;
  readonly clearSimulation: () => void;
  readonly play: () => void;
  readonly pause: () => void;
  readonly pickFile: () => void;
  readonly backToDemo: () => void;
  readonly showOtherDemo: () => void;
  readonly clearFilter: () => void;
  readonly inspect: (findingId: string) => void;
  readonly selectScan: (index: number) => void;
  readonly goToSection: (id: string) => void;
}

/** Só entra na lista o que faz sentido agora: nada de "desfazer" sem simulação. */
export function panelCommands(state: PanelState, actions: PanelActions): Command[] {
  return [...actionCommands(state, actions), ...findingCommands(state, actions), ...scanCommands(state, actions)];
}

function actionCommands(state: PanelState, actions: PanelActions): Command[] {
  const action = (available: boolean, id: string, label: string, run: () => void, hint?: string, keywords?: string): Command[] =>
    available ? [{ id, group: 'Ações', label, run, hint, keywords }] : [];
  const isPlaying = state.replay === 'playing';
  return [
    ...action(!state.isPlanApplied, 'plano', 'Simular o melhor plano', actions.applyPlan, 'não muda nada na nuvem', 'corrigir'),
    ...action(state.marked > 0, 'desfazer', 'Desfazer a simulação', actions.clearSimulation, counted(state.marked, 'correção marcada', 'correções marcadas')),
    ...action(state.scans.length > 1, 'reprise', REPLAY_LABEL[state.replay], isPlaying ? actions.pause : actions.play, undefined, 'histórico reprise play'),
    ...action(true, 'abrir', 'Abrir minha varredura', actions.pickFile, 'lida só no seu navegador', 'arquivo json'),
    ...action(!state.isDemo, 'demonstracao', 'Voltar à demonstração', actions.backToDemo),
    ...action(state.otherDemo !== undefined, 'outra-demonstracao', `Trocar para a demonstração: ${state.otherDemo ?? ''}`, actions.showOtherDemo, undefined, 'aws google cloud nuvem'),
    ...action(state.isFiltering, 'filtros', 'Limpar filtros', actions.clearFilter),
    ...SECTIONS.flatMap(({ id, label }) => action(true, `ir-${id}`, label, () => actions.goToSection(id), undefined, 'seção')),
  ];
}

function findingCommands({ findings }: PanelState, { inspect }: PanelActions): Command[] {
  return findings.map((finding) => ({
    id: `achado-${finding.id}`,
    group: 'Achados',
    label: finding.title,
    hint: finding.resource.name,
    keywords: searchable(finding),
    run: () => inspect(finding.id),
  }));
}

function scanCommands({ scans }: PanelState, { selectScan }: PanelActions): Command[] {
  return scans
    .map((scan, index): Command => ({
      id: `varredura-${scan.scanId}`,
      group: 'Varreduras',
      label: longDate(scan.inventory.collectedAt),
      hint: `${viewOf(scan).score} de 100`,
      run: () => selectScan(index),
    }))
    .reverse();
}
