'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import type { Cloud } from '../lib/cloud';
import { cloudOf } from '../lib/cloud';
import type { PanelActions, PanelState } from '../lib/panel-commands';
import { panelCommands } from '../lib/panel-commands';
import type { PanelScan } from '../lib/scan-file';
import { usePanel } from '../lib/use-panel';
import type { ScanHistory } from '../lib/use-scans';
import { useScans } from '../lib/use-scans';
import { useWebGl } from '../lib/use-webgl';
import { usePaletteShortcut } from '../lib/use-shortcut';
import type { ScanView } from '../lib/view';
import { counted, longDate, projectName } from '../lib/view';
import { scenePaths } from '../lib/worst-paths';
import { CloudContext } from './cloud-context';
import { CommandPalette } from './command-palette';
import { CoverageMatrix } from './coverage-matrix';
import { SimulationDock } from './dock';
import { FindingList } from './finding-list';
import './first-screen.css';
import { FixFirst } from './fix-first';
import { Footer } from './footer';
import { HistoryPanel } from './history-panel';
import { LiveMap } from './live-map';
import { MapPanel } from './map-panel';
import { PhoneAlert } from './phone-alert';
import { ScanUpload } from './scan-upload';
import { ScoreBoard } from './score-board';
import { SectionBar } from './section-bar';
import { SectionHead } from './section-head';
import { Timeline } from './timeline';
import { TopBar } from './top-bar';

interface Props {
  readonly demo: readonly PanelScan[];
  /** Quando vem, a demonstração ganha um botão para trocar de nuvem. */
  readonly awsDemo?: readonly PanelScan[];
}

export function Dashboard({ demo, awsDemo }: Props) {
  const demos = useMemo(() => (awsDemo === undefined ? [demo] : [demo, awsDemo]), [demo, awsDemo]);
  const history = useScans(demos);
  const scan = history.scans[history.index];
  if (scan === undefined) return null;
  return (
    <CloudContext value={cloudOf(scan.inventory.provider)}>
      <Panel history={history} scan={scan} />
    </CloudContext>
  );
}

function Panel({ history, scan }: { readonly history: ScanHistory; readonly scan: PanelScan }) {
  const { scans, index, isDemo } = history;
  const { findings, inventory } = scan;
  const panel = usePanel(scan, history);
  const { before, after, fixedIds, litIds } = panel;
  const controls = { replay: panel.replay, onPlay: panel.play, onPause: panel.pause };
  const marks = { fixedIds, litIds, onToggle: panel.toggleFix, onLight: panel.light };
  const fileInput = useRef<HTMLInputElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const findingsSection = useRef<HTMLElement>(null);
  const firstScreen = useRef<HTMLElement>(null);
  const topBar = useRef<HTMLElement>(null);
  const planBox = useRef<HTMLElement>(null);
  const hasWebGl = useWebGl();
  const [isFlat, setIsFlat] = useState(false);
  /** A placa de vídeo desistiu no meio. Insistir travaria de novo. */
  const [isBroken, setIsBroken] = useState(false);
  // No HTML do build ainda não se sabe: o espaço do 3D já fica guardado, para nada pular quando ele chega.
  const view = isFlat || isBroken || hasWebGl === false ? '2d' : '3d';
  const inScene = useMemo(() => scenePaths(scan.attackPaths).length, [scan]);
  const [isSearching, setIsSearching] = useState(false);
  const openPalette = useCallback(() => setIsSearching(true), []);
  usePaletteShortcut(openPalette);

  const cloud = cloudOf(inventory.provider);
  const otherDemo = history.otherDemo && cloudOf(history.otherDemo.provider).name;
  const project = projectName(inventory.scope);
  const date = longDate(inventory.collectedAt);
  const isSimulating = fixedIds.size > 0;
  const status = isSimulating
    ? `Simulação: ${changeOf(before, after)}, ${counted(fixedIds.size, 'correção marcada', 'correções marcadas')}.`
    : `${date}: ${after.score} de 100 pontos.`;

  /** Quem pede o 2D quer ver o mapa, e ele fica logo abaixo. */
  function switchView() {
    setIsFlat(view === '3d');
    if (view === '3d') requestAnimationFrame(() => document.getElementById('mapa')?.scrollIntoView());
    else window.scrollTo({ top: 0 });
  }

  // Os dois botões somem ao serem usados. Sem um destino, o teclado recomeçaria do nada.
  function undoAll() {
    panel.clearSimulation();
    findingsSection.current?.focus({ preventScroll: true });
  }
  function backToDemo() {
    panel.backToDemo();
    openButton.current?.focus({ preventScroll: true });
  }

  return (
    <div className="panel" data-posture={after.posture} data-docked={isSimulating}>
      {view === '3d' && hasWebGl === true && (
        <LiveMap
          scan={scan}
          fixedIds={fixedIds}
          activeFindingId={litIds.length === 1 ? (litIds[0] ?? null) : null}
          covers={{ top: topBar, right: planBox }}
          onFail={() => setIsBroken(true)}
        />
      )}
      <TopBar
        ref={topBar}
        project={project}
        isDemo={isDemo}
        collectedAt={inventory.collectedAt}
        position={index + 1}
        count={scans.length}
        {...controls}
        onSearch={openPalette}
        onBackToDemo={backToDemo}
        onSwitchCloud={history.otherDemo && panel.showOtherDemo}
      >
        <ScanUpload inputRef={fileInput} buttonRef={openButton} current={isDemo ? null : scan} onOpen={panel.openScans} />
      </TopBar>
      <SectionBar firstScreen={firstScreen} score={after.score} scanCount={scans.length} {...controls} onSearch={openPalette} />
      <main>
        <section ref={firstScreen} id="inicio" tabIndex={-1} className="first" data-view={view} aria-label="Situação de agora">
          <ScoreBoard project={project} before={before} after={after} isSimulating={isSimulating} inventory={inventory}>
            {view === '3d' && inScene < scan.attackPaths.length && (
              <p className="scene-note">
                No mapa, só os mais graves: {inScene} de {scan.attackPaths.length} caminhos.
              </p>
            )}
            {hasWebGl === true && !isBroken && (
              <button type="button" className="view-switch" onClick={switchView}>
                {view === '3d' ? 'Ver em 2D' : 'Ver em 3D'}
                <span className="sr-only">, o mapa de ataque</span>
              </button>
            )}
          </ScoreBoard>
          <FixFirst
            ref={planBox}
            plan={panel.plan}
            total={findings.length}
            before={before}
            withPlan={panel.withPlan}
            hasOwners={panel.hasOwners}
            isApplied={panel.isPlanApplied}
            onApply={panel.applyPlan}
            onClear={panel.clearSimulation}
            onInspect={panel.inspect}
            {...marks}
          />
          <Timeline scans={scans} index={index} onSelect={panel.selectScan} />
        </section>
        <p className="sr-only" role="status">
          {status}
        </p>
        <MapPanel scan={scan} fixedIds={fixedIds} litIds={litIds} isDrawn={view === '2d'} onInspect={panel.inspect} />
        <section ref={findingsSection} className="section" aria-labelledby="fix-title" id="achados" tabIndex={-1}>
          <SectionHead
            titleId="fix-title"
            {...findingsHeading(before, findings.length, cloud)}
          />
          <div className="work">
            <CoverageMatrix
              scan={scan}
              fixedIds={fixedIds}
              filter={panel.filter}
              litIds={litIds}
              shown={panel.visible.length}
              onFilter={panel.changeFilter}
              onLight={panel.light}
            />
            <FindingList
              scope={inventory.scope}
              findings={findings}
              visible={panel.visible.length}
              entries={panel.entries}
              paths={scan.attackPaths}
              planIds={panel.planIds}
              filter={panel.filter}
              fixedIds={fixedIds}
              openIds={panel.openIds}
              openGroups={panel.groupsShown}
              litIds={litIds}
              onFilter={panel.changeFilter}
              onClearFilter={panel.clearFilter}
              onToggle={panel.toggleFix}
              onExpand={panel.expand}
              onExpandGroup={panel.expandGroup}
              onFixGroup={panel.fixGroup}
              onLight={panel.light}
            />
          </div>
        </section>
        <HistoryPanel scans={scans} index={index} {...controls} onSelect={panel.selectScan} />
        <PhoneAlert />
      </main>
      <Footer isDemo={isDemo} />
      {isSimulating && <SimulationDock before={before} after={after} marked={fixedIds.size} onClear={undoAll} />}
      {isSearching && (
        <PanelPalette
          state={{ findings, scans, isDemo, otherDemo, isFiltering: panel.isFiltering, isPlanApplied: panel.isPlanApplied, marked: fixedIds.size, replay: panel.replay }}
          actions={{ ...panel, pickFile: () => fileInput.current?.click(), goToSection }}
          onClose={() => setIsSearching(false)}
        />
      )}
    </div>
  );
}

/** O que a simulação mudou, para quem ouve: com a nota presa no zero, são os caminhos que contam. */
function changeOf(before: ScanView, after: ScanView): string {
  return before.score === after.score && before.openPaths !== after.openPaths
    ? `a nota segue em ${after.score}, de ${before.openPaths} para ${after.openPaths} caminhos abertos`
    : `de ${before.score} para ${after.score} pontos`;
}

function findingsHeading({ posture, openPaths }: ScanView, count: number, { catalog }: Cloud): { readonly title: string; readonly lead: string } {
  if (count > 0) return { title: 'O que corrigir primeiro', lead: 'Marque um achado e veja a nota mudar.' };
  if (openPaths > 0) return { title: 'Nenhum achado', lead: 'Mesmo assim há um caminho de ataque aberto: veja acima.' };
  if (posture === 'parcial') return { title: 'Verificação incompleta', lead: 'Nenhum achado no que foi lido.' };
  return { title: 'Nada a corrigir agora', lead: `Nenhuma das ${catalog.length} regras encontrou problema.` };
}

interface PanelPaletteProps {
  readonly state: PanelState;
  readonly actions: PanelActions;
  readonly onClose: () => void;
}

function PanelPalette({ state, actions, onClose }: PanelPaletteProps) {
  return <CommandPalette commands={panelCommands(state, actions)} onClose={onClose} />;
}

function goToSection(id: string) {
  const section = document.getElementById(id);
  section?.scrollIntoView();
  section?.focus({ preventScroll: true });
}
