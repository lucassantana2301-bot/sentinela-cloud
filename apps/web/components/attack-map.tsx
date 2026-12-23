'use client';

import type { AttackPath, Finding } from '@sentinela/core/browser';
import { pathsAfterFixes } from '@sentinela/core/browser';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { MapNode } from '../lib/path-layout';
import { layoutPaths } from '../lib/path-layout';
import { worstPaths } from '../lib/worst-paths';
import { counted } from '../lib/view';
import { plainName } from './attack-map/labels';
import { useCloud } from './cloud-context';
import { PathList } from './attack-map/path-list';
import { PathMap } from './attack-map/path-map';
import type { PathView } from './attack-map/path-state';
import { dependsOn, stateOf } from './attack-map/path-state';
import { PathTip } from './attack-map/path-tip';
import './attack-map.css';

interface Props {
  readonly paths: readonly AttackPath[];
  readonly findings: readonly Finding[];
  /** Achados marcados como corrigidos na simulação. */
  readonly fixedIds: ReadonlySet<string>;
  readonly onInspect: (findingId: string) => void;
  /** Achado sob o cursor ou o foco em outra parte do painel: destaca os caminhos que ele sustenta. */
  readonly activeFindingId?: string | null;
  /** Falso quando a cena 3D já desenha os mesmos caminhos: aqui ficam só os textos. */
  readonly isDrawn?: boolean;
}

export function AttackMap({ paths, findings, fixedIds, onInspect, activeFindingId = null, isDrawn = true }: Props) {
  const titleId = useId();
  const { target } = useCloud();
  const drawing = useRef<HTMLDivElement>(null);
  const [choice, setChoice] = useState<string | null>();
  const [announcement, setAnnouncement] = useState('');
  const [lively, setLively] = useState(false);
  const empty = paths.length === 0;
  const { all, shown, layout } = useMemo(() => {
    const worst = worstPaths(paths);
    return { ...worst, layout: layoutPaths(worst.shown) };
  }, [paths]);

  useEffect(() => {
    if (drawing.current === null || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => entry?.isIntersecting && setLively(true), { rootMargin: '0px 0px -60% 0px' });
    observer.observe(drawing.current);
    return () => observer.disconnect();
  }, [empty]);

  const byId = useMemo(() => new Map(findings.map((finding) => [finding.id, finding])), [findings]);
  const active = new Set(shown.filter((path) => activeFindingId !== null && dependsOn(path, activeFindingId)));
  const views = shown.map((path): PathView => ({
    ...stateOf(path, fixedIds, byId),
    focus: active.size === 0 ? null : active.has(path) ? 'active' : 'dimmed',
  }));
  const selected = choice === null ? undefined : (shown.find((path) => path.id === choice) ?? shown[0]);
  const { open, shortened } = useMemo(() => {
    const after = pathsAfterFixes(all, fixedIds);
    const known = new Set(all);
    return { open: after.length, shortened: after.filter((path) => !known.has(path)).length };
  }, [all, fixedIds]);

  const select = (pathId: string | null) => {
    setChoice(pathId);
    setLively(true);
  };

  /** Escolher de novo o mesmo ponto passa para o próximo caminho por ele. */
  function pick(node: MapNode) {
    const { pathIds } = node;
    const at = pathIds.indexOf(selected?.id ?? '');
    const firstOpen = pathIds.findIndex((id) => views.some(({ path, cutAt }) => path.id === id && cutAt === null));
    const next = at === -1 ? Math.max(0, firstOpen) : (at + 1) % pathIds.length;
    const path = shown.find(({ id }) => id === pathIds[next]);
    if (path === undefined) return;
    select(path.id);
    setAnnouncement(`Caminho ${next + 1} de ${pathIds.length} por ${plainName(node)}: ${path.title}. Os detalhes estão na lista abaixo.`);
  }

  /** Limpa o aviso do mapa: se a pessoa voltar ao mesmo ponto, o texto igual não seria lido de novo. */
  function toggle(pathId: string) {
    select(pathId === selected?.id ? null : pathId);
    setAnnouncement('');
  }

  return (
    <section aria-labelledby={titleId} className="attack-map">
      <h2 id={titleId}>Caminhos de ataque</h2>
      {empty ? (
        <p className="am-lead">
          <strong>Nenhum caminho encontrado entre os que o scanner sabe verificar.</strong> Isso não garante que não exista outro.
        </p>
      ) : (
        <>
          <p className="am-lead" data-safe={open === 0}>
            <strong role="status">{statusText(open, all.length, shortened)}</strong> Falhas que, juntas, levam da internet até o que importa.
          </p>
          <p className="am-note" role="status">
            {fixedIds.size === 0
              ? 'É uma possibilidade calculada pela configuração, não prova de invasão.'
              : simulationNote(open === all.length && shortened === 0, shortened, target)}
          </p>
          <div ref={drawing} className="am-body">
            {isDrawn && <PathMap layout={layout} views={views} selectedId={selected?.id ?? null} lively={lively} onPick={pick} />}
            {all.length > shown.length && <p className="am-note">{isDrawn ? 'O mapa mostra' : 'Aqui estão'} os {shown.length} caminhos mais graves, de {all.length}. Os outros estão na lista de achados.</p>}
            {isDrawn && all.length > 1 && <PathTip paths={all} findings={findings} fixedIds={fixedIds} onInspect={onInspect} />}
            <PathList
              views={views}
              selectedId={selected?.id ?? null}
              lively={lively}
              findings={byId}
              fixedIds={fixedIds}
              onToggle={toggle}
              onInspect={onInspect}
            />
          </div>
          <p role="status" className="am-sr">
            {announcement}
          </p>
        </>
      )}
    </section>
  );
}

function simulationNote(isUnchanged: boolean, shortened: number, target: string): string {
  if (isUnchanged) return 'O que você marcou não interrompe nenhum caminho. É uma estimativa. A próxima varredura confirma.';
  return `É uma estimativa. A próxima varredura confirma.${shortened > 0 ? ` No que ficou mais curto, ${target.toLowerCase()} sai do alcance, mas a máquina continua exposta.` : ''}`;
}

function statusText(open: number, total: number, shortened: number): string {
  if (shortened > 0) {
    const size = shortened === open ? (open === 1 ? 'mais curto' : 'todos mais curtos') : counted(shortened, 'deles mais curto', 'deles mais curtos');
    return `Na simulação, ${open} de ${counted(total, 'caminho', 'caminhos')} ${open === 1 ? 'continuaria aberto' : 'continuariam abertos'}, ${size}.`;
  }
  if (open === 0) return total === 1 ? 'Na simulação, o único caminho seria interrompido.' : `Na simulação, os ${total} caminhos seriam interrompidos.`;
  if (open === total) return total === 1 ? '1 caminho aberto.' : `${total} caminhos abertos.`;
  return `Na simulação, ${open} de ${total} caminhos ${open === 1 ? 'continuaria aberto' : 'continuariam abertos'}.`;
}
