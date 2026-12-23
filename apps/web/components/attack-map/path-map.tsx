'use client';

import type { CSSProperties, KeyboardEvent } from 'react';
import { useId, useState } from 'react';
import type { MapNode, PathLayout } from '../../lib/path-layout';
import { nodeTowards } from '../../lib/path-layout';
import { plainName } from './labels';
import { MapLegend } from './map-legend';
import type { MapLine } from './map-lines';
import { MapLines } from './map-lines';
import { MapPoint } from './map-point';
import type { PathView } from './path-state';
import { rem } from './place';
import { drawRoute } from './route-shape';

interface Props {
  readonly layout: PathLayout;
  readonly views: readonly PathView[];
  readonly selectedId: string | null;
  /** Falso até o mapa aparecer na tela: antes disso o movimento passaria sem ninguém ver. */
  readonly lively: boolean;
  readonly onPick: (node: MapNode) => void;
}

export function PathMap({ layout, views, selectedId, lively, onPick }: Props) {
  const { card, columns, compact, height, nodes, routes } = layout;
  const [current, setCurrent] = useState(0);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const hintId = useId();

  // Com o cursor ou o foco num ponto, só os caminhos que passam por ele ficam acesos.
  const preview = nodes.find(({ id }) => id === previewId);
  const through = preview?.pathIds;
  const previewing = through !== undefined && through.length < views.length;

  const lines = views.map((view): MapLine => {
    const stops = routes.get(view.path.id) ?? [];
    const nodeIds = stops.flatMap(({ nodeId }) => nodeId ?? []);
    return {
      ...view,
      focus: !previewing ? view.focus : through.includes(view.path.id) ? 'active' : 'dimmed',
      nodeIds,
      reachedIds: view.cutAt === null ? nodeIds : nodeIds.slice(0, view.cutAt + 1),
      shape: drawRoute(stops, columns, view.cutAt),
    };
  });
  const selected = lines.find(({ path }) => path.id === selectedId);
  const alive = new Set(lines.flatMap(({ reachedIds }) => reachedIds));
  const lit = new Set(lines.filter(({ focus }) => focus !== 'dimmed').flatMap(({ nodeIds }) => nodeIds));

  function move(event: KeyboardEvent<HTMLDivElement>) {
    const next = nodeTowards(nodes, current, event.key);
    if (next === null) return;
    event.preventDefault();
    event.currentTarget.querySelectorAll('button')[next]?.focus();
  }

  const point = (node: MapNode, index: number) => (
    <MapPoint
      key={node.id}
      node={node}
      columns={columns}
      compact={compact}
      onPath={selected?.nodeIds.includes(node.id) ?? false}
      alive={alive.has(node.id)}
      dimmed={!lit.has(node.id)}
      tabbable={index === Math.min(current, nodes.length - 1)}
      onFocus={() => setCurrent(index)}
      onPreview={setPreviewId}
      onPick={() => onPick(node)}
    />
  );

  return (
    <div className="am-frame" data-compact={compact}>
      <div role="group" aria-label="Mapa dos caminhos" aria-describedby={hintId} className="am-map" onKeyDown={move} style={{ '--am-columns': columns } as CSSProperties}>
        <div className="am-outside">{nodes.map((node, index) => (node.column === 0 ? point(node, index) : null))}</div>
        <div className="am-stage">
          <MapLegend views={views} selected={selected} />
          <div className="am-region" style={{ height: rem(height), '--am-card': rem(card) } as CSSProperties}>
            <MapLines lines={lines} selected={selected} nodes={nodes} columns={columns} height={height} lively={lively} />
            {nodes.map((node, index) => (node.column === 0 ? null : point(node, index)))}
          </div>
          <p id={hintId} className="am-keys">
            As setas andam pelo mapa. Enter abre na lista abaixo um caminho por{' '}
            {/* O cartão pode cortar o nome: aqui ele aparece inteiro também para quem não usa o mouse. */}
            {preview === undefined ? 'este ponto' : <b>{plainName(preview)}</b>}; de novo, o próximo.
          </p>
        </div>
      </div>
    </div>
  );
}
