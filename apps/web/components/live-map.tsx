'use client';

import type { Finding, PathNodeKind } from '@sentinela/core/browser';
import { SEVERITIES } from '@sentinela/core/browser';
import type { KeyboardEvent, RefObject } from 'react';
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import type { Bounds } from '../lib/label-layout';
import { prefersReducedMotion } from '../lib/motion';
import type { PanelScan } from '../lib/scan-file';
import type { SceneNode } from '../lib/scene-graph';
import { sceneGraph, sceneState } from '../lib/scene-graph';
import type { FindingIds } from '../lib/use-scan-set';
import { counted } from '../lib/view';
import { scenePaths } from '../lib/worst-paths';
import { plainName } from './attack-map/labels';
import { useCloud } from './cloud-context';
import type { AttackScene } from './scene/attack-scene';
import './live-map.css';

interface Props {
  readonly scan: PanelScan;
  readonly fixedIds: FindingIds;
  /** Achado sob o cursor ou o foco: os caminhos que não dependem dele apagam. */
  readonly activeFindingId: string | null;
  /** O que fica por cima da cena, para ela se centrar no espaço que sobra. */
  readonly covers: { readonly top: RefObject<HTMLElement | null>; readonly right: RefObject<HTMLElement | null> };
  readonly onFail: () => void;
}

/** O mapa de ataque em 3D. O desenho é só para os olhos: os nomes são botões, e a lista de caminhos diz tudo em texto. */
export function LiveMap({ scan, fixedIds, activeFindingId, covers, onFail }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const labels = useRef(new Map<string, HTMLButtonElement>());
  const [scene, setScene] = useState<AttackScene>();
  const [picked, setPicked] = useState<{ readonly scan: PanelScan; readonly node: SceneNode } | null>(null);
  const shown = useMemo(() => scenePaths(scan.attackPaths), [scan]);
  const graph = useMemo(() => sceneGraph(shown), [shown]);
  const findings = useMemo(() => new Map(scan.findings.map((finding) => [finding.id, finding] satisfies [string, Finding])), [scan]);
  const state = useMemo(() => sceneState(graph, shown, { fixedIds, findings, activeFindingId }), [graph, shown, fixedIds, findings, activeFindingId]);
  // Arquivo antigo não calculava caminhos: desenhar o projeto intacto diria que ele está seguro.
  const hasCalmTarget = shown.length === 0 && scan.fromVersion1 !== true;
  const insets = useEffectEvent((): Bounds => freeSpace(host.current, covers.top.current, covers.right.current));
  const fail = useEffectEvent(onFail);

  useEffect(() => {
    const place = host.current;
    if (place === null) return undefined;
    let isGone = false;
    let started: AttackScene | undefined;
    const start = async () => {
      const { startAttackScene } = await import('./scene/attack-scene');
      if (isGone) return;
      const next = await startAttackScene({
        host: place,
        labelOf: (id) => labels.current.get(id),
        insets: () => insets(),
        colors: severityColors(),
        isCalm: prefersReducedMotion(),
        isSmall: !window.matchMedia('(min-width: 64rem)').matches,
        onFail: () => fail(),
      });
      if (isGone) return next.dispose();
      started = next;
      setScene(next);
    };
    // Depois da primeira pintura: a nota e o plano não esperam pelo 3D.
    const cancel = whenIdle(() => void start().catch(() => !isGone && fail()));
    return () => {
      isGone = true;
      cancel();
      started?.dispose();
    };
  }, []);

  useEffect(() => scene?.show(graph, hasCalmTarget), [scene, graph, hasCalmTarget]);
  useEffect(() => scene?.update(state), [scene, state, graph]);

  const keepLabel = useCallback((id: string, button: HTMLButtonElement | null) => {
    if (button === null) labels.current.delete(id);
    else labels.current.set(id, button);
  }, []);

  const open = picked?.scan === scan ? picked.node : null;
  return (
    <div className="live-map" data-ready={scene !== undefined}>
      <div ref={host} className="live-scene" />
      <div className="live-veil" aria-hidden="true" />
      <Labels nodes={graph.nodes} reached={state.reached} onLabel={keepLabel} onPick={(node) => setPicked({ scan, node })} />
      {open !== null && (
        <NodeCard
          key={open.id}
          node={open}
          onClose={() => {
            setPicked(null);
            labels.current.get(open.id)?.focus({ preventScroll: true });
          }}
        />
      )}
    </div>
  );
}

interface LabelsProps {
  readonly nodes: readonly SceneNode[];
  readonly reached: ReadonlySet<string>;
  /** A cena põe cada botão no lugar dele. */
  readonly onLabel: (nodeId: string, button: HTMLButtonElement | null) => void;
  readonly onPick: (node: SceneNode) => void;
}

/** Uma parada de Tab só, e as setas andam da internet até o alvo, como no mapa em 2D. */
function Labels({ nodes, reached, onLabel, onPick }: LabelsProps) {
  const { kindLabel } = useCloud();
  const [current, setCurrent] = useState(0);
  const last = nodes.length - 1;

  function move(event: KeyboardEvent<HTMLDivElement>) {
    const step = STEPS[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = step === 'first' ? 0 : step === 'last' ? last : Math.max(0, Math.min(last, current + step));
    event.currentTarget.querySelectorAll('button')[next]?.focus({ preventScroll: true });
  }

  if (nodes.length === 0) return null;
  return (
    <div role="group" aria-label="Pontos do mapa. Setas andam da internet até o alvo." className="live-labels" onKeyDown={move}>
      {nodes.map((node, index) => {
        const isReached = reached.has(node.id);
        const name = shortName(plainName(node));
        return (
          <button
            key={node.id}
            ref={(button) => onLabel(node.id, button)}
            type="button"
            className="live-label"
            data-kind={node.kind}
            data-reached={isReached}
            tabIndex={index === Math.min(current, last) ? 0 : -1}
            title={name === plainName(node) ? undefined : plainName(node)}
            onFocus={() => setCurrent(index)}
            onClick={() => onPick(node)}
          >
            {node.kind !== 'internet' && <span className="sr-only">{kindLabel[node.kind]} </span>}
            {node.kind === 'internet' ? kindLabel.internet : name}
            <span className="sr-only">
              , em {counted(node.pathCount, 'caminho', 'caminhos')}
              {!isReached && ', nenhum caminho aberto chega aqui'}
            </span>
          </button>
        );
      })}
    </div>
  );
}

const STEPS: Readonly<Record<string, number | 'first' | 'last'>> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1, Home: 'first', End: 'last' };

function NodeCard({ node, onClose }: { readonly node: SceneNode; readonly onClose: () => void }) {
  const { kindLabel } = useCloud();
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => close.current?.focus({ preventScroll: true }), []);
  return (
    <div className="live-card" role="dialog" aria-label={`${kindLabel[node.kind]} ${plainName(node)}`} onKeyDown={(event) => event.key === 'Escape' && onClose()}>
      <button ref={close} type="button" className="live-close" aria-label="Fechar" onClick={onClose}>
        <span aria-hidden="true">×</span>
      </button>
      <p>{kindName(node.kind, kindLabel)}</p>
      <h2>{plainName(node)}</h2>
      {plainName(node) !== node.label && <code>{node.label}</code>}
      <p>{node.detail}</p>
      <a href="#mapa">Ver o caminho passo a passo</a>
    </div>
  );
}

/** Na internet, o tipo e o nome são a mesma palavra. */
const kindName = (kind: PathNodeKind, names: Readonly<Record<PathNodeKind, string>>): string => (kind === 'internet' ? 'De onde o ataque vem' : names[kind]);

const MAX_NAME = 24;

/** O começo e o fim: é no fim ("-fotos", "-backups") que um nome costuma diferir do outro. */
function shortName(name: string): string {
  if (name.length <= MAX_NAME) return name;
  const own = name.includes('@') ? name.slice(0, name.indexOf('@')) : name;
  return own.length <= MAX_NAME ? own : `${own.slice(0, 13)}…${own.slice(-9)}`;
}

function freeSpace(host: HTMLElement | null, top: HTMLElement | null, right: HTMLElement | null): Bounds {
  if (host === null) return { left: 0, right: 1, top: 0, bottom: 1 };
  const area = host.getBoundingClientRect();
  const beside = right?.getBoundingClientRect();
  const above = top?.getBoundingClientRect();
  const isBeside = beside !== undefined && beside.top < area.bottom && beside.left > area.left + area.width / 2;
  return {
    left: 8,
    right: (isBeside ? beside.left - area.left : area.width) - 8,
    top: (above === undefined ? 0 : Math.max(0, above.bottom - area.top)) + 8,
    // Sem o plano ao lado, a nota entra por cima do pé da cena.
    bottom: area.height - (isBeside ? 8 : 88),
  };
}

/** As mesmas da lista e dos gráficos, já validadas para daltonismo. */
function severityColors() {
  const style = getComputedStyle(document.documentElement);
  return Object.fromEntries(SEVERITIES.map((severity) => [severity, style.getPropertyValue(`--${severity}`).trim()])) as Record<(typeof SEVERITIES)[number], string>;
}

function whenIdle(run: () => void): () => void {
  if (typeof requestIdleCallback === 'undefined') {
    const timer = setTimeout(run, 200);
    return () => clearTimeout(timer);
  }
  const request = requestIdleCallback(run, { timeout: 1500 });
  return () => cancelIdleCallback(request);
}
