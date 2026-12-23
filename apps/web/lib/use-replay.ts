import { useCallback, useEffect, useState } from 'react';

export const REPLAY_STEP_MS = 1500;

export type ReplayStatus = 'idle' | 'playing' | 'paused';

/** O que o botão faz em cada momento. */
export const REPLAY_LABEL: Readonly<Record<ReplayStatus, string>> = {
  idle: 'Rever a evolução',
  playing: 'Pausar a evolução',
  paused: 'Continuar a evolução',
};

export interface Replay {
  readonly status: ReplayStatus;
  /** Continua de onde pausou; fora isso, recomeça da primeira varredura. */
  readonly play: () => void;
  readonly pause: () => void;
  readonly stop: () => void;
}

/** Percorre as varreduras em ordem e para sozinho na última. Só começa quando alguém pede. */
export function useReplay(count: number, index: number, goTo: (index: number) => void): Replay {
  const [status, setStatus] = useState<ReplayStatus>('idle');
  const last = count - 1;

  useEffect(() => {
    if (status !== 'playing') return undefined;
    const timer = setTimeout(() => {
      const next = Math.min(index + 1, last);
      goTo(next);
      if (next === last) setStatus('idle');
    }, REPLAY_STEP_MS);
    return () => clearTimeout(timer);
  }, [status, index, last, goTo]);

  const play = useCallback(() => {
    if (last < 1) return;
    if (status !== 'paused' || index === last) goTo(0);
    setStatus('playing');
  }, [status, index, last, goTo]);
  const pause = useCallback(() => setStatus('paused'), []);
  const stop = useCallback(() => setStatus('idle'), []);

  return { status, play, pause, stop };
}
