'use client';

import type { RefObject } from 'react';
import { SECTIONS } from '../lib/panel-commands';
import { useSectionNav } from '../lib/use-section-nav';
import { Icon } from './icons';
import type { ReplayControls } from './replay-button';
import { ReplayButton } from './replay-button';
import './section-bar.css';

const SECTION_IDS = SECTIONS.map(({ id }) => id);

interface Props extends ReplayControls {
  /** A barra só aparece depois que este trecho saiu da tela. */
  readonly firstScreen: RefObject<HTMLElement | null>;
  readonly score: number;
  readonly scanCount: number;
  readonly onSearch: () => void;
}

/** A nota e o caminho para cada seção, sempre à mão depois da primeira tela. */
export function SectionBar({ firstScreen, score, scanCount, onSearch, ...controls }: Props) {
  const { isPast, current } = useSectionNav(firstScreen, SECTION_IDS);
  return (
    <nav className="bar" aria-label="Seções" data-shown={isPast}>
      <a href="#inicio" className="bar-score">
        <b>{score}</b> <span className="bar-total">de 100</span> <span className="sr-only">pontos, voltar ao topo</span>
      </a>
      <ul>
        {SECTIONS.map(({ id, name }) => (
          <li key={id}>
            <a href={`#${id}`} aria-current={current === id ? 'true' : undefined}>
              {name}
            </a>
          </li>
        ))}
      </ul>
      {scanCount > 1 && <ReplayButton {...controls} className="bar-replay" />}
      <button type="button" className="bar-search" aria-haspopup="dialog" aria-label="Buscar ou agir" onClick={onSearch}>
        <Icon name="search" />
      </button>
    </nav>
  );
}
