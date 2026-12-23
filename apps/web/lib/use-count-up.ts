import { useEffect, useRef, useState } from 'react';
import { easeOut, MOVE_MS, prefersReducedMotion } from './motion';

/** Número só para os olhos: vai do valor anterior ao novo. Quem usa leitor de tela recebe o final em outro lugar. */
export function useCountUp(target: number): number {
  const [shown, setShown] = useState(target);
  const current = useRef(target);

  useEffect(() => {
    const from = current.current;
    if (from === target) return undefined;
    const duration = prefersReducedMotion() ? 0 : MOVE_MS;
    let start: number | undefined;
    let frame = requestAnimationFrame(function step(now) {
      start ??= now;
      const progress = duration === 0 ? 1 : Math.min(1, (now - start) / duration);
      current.current = Math.round(from + (target - from) * easeOut(progress));
      setShown(current.current);
      if (progress < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [target]);

  return shown;
}
