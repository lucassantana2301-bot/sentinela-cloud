'use client';

import type { MapNode } from '../../lib/path-layout';
import { KindIcon } from './icons';
import { useCloud } from '../cloud-context';
import { plainName, splitName } from './labels';
import { span } from './place';

interface Props {
  readonly node: MapNode;
  readonly columns: number;
  readonly compact: boolean;
  /** Se faz parte do caminho escolhido. */
  readonly onPath: boolean;
  /** Se algum caminho aberto ainda chega aqui. */
  readonly alive: boolean;
  readonly dimmed: boolean;
  readonly tabbable: boolean;
  readonly onFocus: () => void;
  readonly onPreview: (nodeId: string | null) => void;
  readonly onPick: () => void;
}

export function MapPoint({ node, columns, compact, onPath, alive, dimmed, tabbable, onFocus, onPreview, onPick }: Props) {
  const { kindLabel } = useCloud();
  const origin = node.column === 0;
  const name = plainName(node);
  const [first, second] = splitName(name, compact);

  return (
    <button
      type="button"
      className={origin ? 'am-origin' : 'am-node'}
      style={origin ? undefined : span(node, columns)}
      tabIndex={tabbable ? 0 : -1}
      aria-label={describe(node, kindLabel[node.kind], alive, onPath)}
      data-quiet={!alive}
      data-focus={dimmed ? 'dimmed' : null}
      onFocus={(event) => {
        onFocus();
        if (event.currentTarget.matches(':focus-visible')) onPreview(node.id);
      }}
      onBlur={() => onPreview(null)}
      onPointerEnter={(event) => {
        if (event.pointerType !== 'touch') onPreview(node.id);
      }}
      onPointerLeave={() => onPreview(null)}
      onClick={onPick}
    >
      <span className="am-kind">
        <KindIcon kind={node.kind} />
        {kindLabel[node.kind]}
      </span>{' '}
      {!origin && (
        <span className="am-name" title={name}>
          <span>{first}</span>
          <span>{second}</span>
        </span>
      )}
    </button>
  );
}

function describe(node: MapNode, kind: string, alive: boolean, onPath: boolean): string {
  const { column, label, pathIds } = node;
  const plain = plainName(node);
  const parts = [
    column === 0 ? kind : `${kind} ${plain}`,
    plain === label ? '' : label,
    pathIds.length === 1 ? 'em 1 caminho' : `em ${pathIds.length} caminhos`,
    onPath ? 'no caminho escolhido' : '',
    alive ? '' : 'nenhum caminho aberto chega aqui',
  ];
  return parts.filter(Boolean).join(', ');
}
