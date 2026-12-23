import type { RefObject } from 'react';
import { useEffect, useState } from 'react';

export interface SectionNav {
  /** Verdadeiro depois que a primeira tela saiu por cima. */
  readonly isPast: boolean;
  /** Seção que está no meio da tela. */
  readonly current: string | null;
}

/** Sem IntersectionObserver a barra não aparece, e a página funciona igual. */
export function useSectionNav(firstScreen: RefObject<HTMLElement | null>, ids: readonly string[]): SectionNav {
  const [isPast, setIsPast] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);

  useEffect(() => {
    if (firstScreen.current === null || typeof IntersectionObserver === 'undefined') return undefined;
    const leaving = new IntersectionObserver(([entry]) => {
      if (entry !== undefined) setIsPast(!entry.isIntersecting && entry.boundingClientRect.bottom <= 0);
    });
    leaving.observe(firstScreen.current);

    const middle = new IntersectionObserver(
      (entries) => {
        for (const { isIntersecting, target } of entries) {
          setCurrent((id) => (isIntersecting ? target.id : id === target.id ? null : id));
        }
      },
      { rootMargin: '-45% 0px -55%' },
    );
    for (const id of ids) {
      const section = document.getElementById(id);
      if (section !== null) middle.observe(section);
    }
    return () => {
      leaving.disconnect();
      middle.disconnect();
    };
  }, [firstScreen, ids]);

  return { isPast, current };
}
