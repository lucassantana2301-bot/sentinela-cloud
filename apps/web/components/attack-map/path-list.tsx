'use client';

import type { AttackPath, Finding } from '@sentinela/core/browser';
import { SEVERITY_LABEL } from '@sentinela/core/browser';
import { useEffect, useId, useRef, useState } from 'react';
import { BreakIcon } from './icons';
import { plainName } from './labels';
import { PathDetail } from './path-detail';
import type { PathView } from './path-state';

interface Props {
  readonly views: readonly PathView[];
  readonly selectedId: string | null;
  readonly lively: boolean;
  readonly findings: ReadonlyMap<string, Finding>;
  readonly fixedIds: ReadonlySet<string>;
  readonly onToggle: (pathId: string) => void;
  readonly onInspect: (findingId: string) => void;
}

/** O suficiente para comparar sem transformar o celular numa lista sem fim. */
const FIRST_ROWS = 6;

export function PathList({ views, selectedId, onToggle, ...detail }: Props) {
  const [expanded, setExpanded] = useState(false);
  const detailId = useId();
  const firstRevealed = useRef<HTMLButtonElement>(null);
  const toggled = useRef<HTMLButtonElement>(null);

  // O botão some depois de usado: sem isto o foco do teclado cairia no começo da página.
  useEffect(() => {
    if (expanded) firstRevealed.current?.focus();
  }, [expanded]);

  // Abrir um caminho fecha o de cima, e em alguns navegadores a linha tocada sairia da tela.
  useEffect(() => {
    if (toggled.current !== null && 'scrollIntoView' in toggled.current) toggled.current.scrollIntoView({ block: 'nearest' });
    toggled.current = null;
  }, [selectedId]);

  // Esconder um só não vale a pena: o botão ocuparia o lugar dele.
  const all = expanded || views.length <= FIRST_ROWS + 1;
  const rows = views.filter(({ path }, index) => all || index < FIRST_ROWS || path.id === selectedId);
  const hidden = views.length - rows.length;

  return (
    <ol className="am-list">
      {rows.map((view, index) => {
        const { path, cutAt, focus, left } = view;
        const open = path.id === selectedId;
        return (
          <li key={path.id}>
            <h3 className="am-row" data-open={open} data-focus={focus}>
              <button
                ref={index === FIRST_ROWS ? firstRevealed : undefined}
                type="button"
                aria-expanded={open}
                aria-controls={open ? detailId : undefined}
                onClick={(event) => {
                  toggled.current = event.currentTarget;
                  onToggle(path.id);
                }}
              >
                <span className="am-tag" data-severity={path.severity}>
                  {SEVERITY_LABEL[path.severity]}
                </span>{' '}
                {cutAt !== null && (
                  <span className="am-state">
                    <BreakIcon /> {left === null ? 'Interrompido' : 'Mais curto'}
                  </span>
                )}{' '}
                <span className="am-title">{path.title}</span> <span className="am-via">{via(path)}</span>
              </button>
            </h3>
            {open && <PathDetail id={detailId} view={view} {...detail} />}
          </li>
        );
      })}
      {hidden > 0 && (
        <li>
          <button type="button" className="am-more" onClick={() => setExpanded(true)}>
            Ver mais {hidden} {hidden === 1 ? 'caminho' : 'caminhos'}
          </button>
        </li>
      )}
    </ol>
  );
}

function via({ steps }: AttackPath): string {
  const between = steps.slice(1, -1).map(plainName);
  return between.length === 0 ? 'Direto, sem nada no meio' : `Por ${between.join(', ')}`;
}
