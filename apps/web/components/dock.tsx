'use client';

import type { ScanView } from '../lib/view';
import { counted } from '../lib/view';
import { Icon } from './icons';
import './dock.css';

interface Props {
  readonly before: ScanView;
  readonly after: ScanView;
  readonly marked: number;
  readonly onClear: () => void;
}

/** Enquanto há correção marcada, esta barra não sai da tela: ninguém pode confundir a simulação com a nuvem. */
export function SimulationDock({ before, after, marked, onClear }: Props) {
  // Com a nota presa no zero, "0 para 0" pareceria que nada adianta.
  const isStuck = before.score === after.score && before.openPaths !== after.openPaths;
  return (
    <aside className="dock" aria-label="Simulação em andamento">
      <p className="dock-score">
        <span className="sr-only">de </span>
        {isStuck ? before.openPaths : before.score}
        <Icon name="arrow" />
        <span className="sr-only">para </span>
        <b>{isStuck ? after.openPaths : after.score}</b>
        {isStuck && <span className="dock-unit"> {after.openPaths === 1 ? 'caminho' : 'caminhos'}</span>}
      </p>
      <p className="dock-text">
        <strong>Estimativa com {counted(marked, 'correção', 'correções')}.</strong> <span>Nada mudou na nuvem. A próxima varredura confirma.</span>
      </p>
      <button type="button" className="button" onClick={onClear}>
        Desfazer tudo
      </button>
    </aside>
  );
}
