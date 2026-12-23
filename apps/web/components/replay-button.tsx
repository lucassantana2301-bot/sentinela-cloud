'use client';

import type { ReplayStatus } from '../lib/use-replay';
import { REPLAY_LABEL } from '../lib/use-replay';
import { Icon } from './icons';

export interface ReplayControls {
  readonly replay: ReplayStatus;
  readonly onPlay: () => void;
  readonly onPause: () => void;
}

/** O mesmo controle no alto, na barra de seções e junto do gráfico: a pausa fica à mão em qualquer altura da página. */
export function ReplayButton({ replay, onPlay, onPause, className }: ReplayControls & { readonly className: string }) {
  const isPlaying = replay === 'playing';
  return (
    <button type="button" className={className} data-replay={replay} onClick={isPlaying ? onPause : onPlay}>
      <Icon name={isPlaying ? 'pause' : 'play'} />
      <span>{REPLAY_LABEL[replay]}</span>
    </button>
  );
}
