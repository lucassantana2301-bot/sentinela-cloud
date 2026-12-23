import type { CSSProperties } from 'react';
import type { MapNode } from '../../lib/path-layout';
import type { PathView } from './path-state';
import { place, span } from './place';
import type { Point, RouteShape } from './route-shape';
import { halfway, WIDTH } from './route-shape';

export interface MapLine extends PathView {
  readonly nodeIds: readonly string[];
  /** Os pontos aonde quem ataca ainda chega. */
  readonly reachedIds: readonly string[];
  readonly shape: RouteShape;
}

interface Props {
  readonly lines: readonly MapLine[];
  readonly selected: MapLine | undefined;
  readonly nodes: readonly MapNode[];
  readonly columns: number;
  readonly height: number;
  readonly lively: boolean;
}

export function MapLines({ lines, selected, nodes, columns, height, lively }: Props) {
  const drawing = { className: 'am-lines', viewBox: `0 0 ${WIDTH} ${height}`, preserveAspectRatio: 'none', 'aria-hidden': true, focusable: false } as const;
  const selectedLast = [...lines].sort((a, b) => Number(a === selected) - Number(b === selected));

  return (
    <>
      <svg {...drawing}>
        {selectedLast.map((line) => (
          <g key={line.path.id} data-severity={line.path.severity} data-selected={line === selected} data-cut={line.cutAt !== null} data-focus={line.focus}>
            <path className="am-casing" d={line.shape.inside} />
            <path className="am-beyond" d={line.shape.beyond} />
            <path className="am-reached" d={line.shape.reached} />
          </g>
        ))}
      </svg>
      {selected !== undefined && (
        // Uma janela que anda para a direita revela a linha; o conteúdo anda ao contrário e fica parado.
        <div key={selected.path.id} className="am-chosen" data-severity={selected.path.severity} data-cut={selected.cutAt !== null} data-focus={selected.focus} data-lively={lively}>
          <div>
            <div>
              <svg {...drawing}>
                <path className="am-live" d={selected.shape.whole} />
                {selected.cutAt !== null && <path className="am-reached" d={selected.shape.reached} />}
              </svg>
              {nodes.map(
                (node) =>
                  node.column > 0 &&
                  selected.nodeIds.includes(node.id) && (
                    <i key={node.id} className="am-ring" data-reached={selected.reachedIds.includes(node.id)} style={span(node, columns)} />
                  ),
              )}
              <Ends gap={selected.shape.gap} />
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** As duas pontas de um circuito aberto. Elas saltam do meio do vão para o lugar. */
function Ends({ gap: [before, after] }: Pick<RouteShape, 'gap'>) {
  if (before === undefined || after === undefined) return null;
  const end = (point: Point, other: Point) => {
    const [x, y] = halfway(point, other).map(Math.round);
    return <i className="am-end" style={{ ...place(point), '--am-x': `${x}px`, '--am-y': `${y}px` } as CSSProperties} />;
  };
  return (
    <>
      {end(before, after)}
      {end(after, before)}
    </>
  );
}
