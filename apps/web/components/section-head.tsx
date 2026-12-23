import type { ReactNode } from 'react';

interface Props {
  /** Só o título dá nome à seção; a frase que o completa fica de fora. */
  readonly titleId: string;
  readonly title: string;
  readonly lead: string;
  /** Ação da seção inteira. */
  readonly children?: ReactNode;
}

export function SectionHead({ titleId, title, lead, children }: Props) {
  return (
    <header className="section-head rise">
      <h2>
        <span id={titleId}>{title}</span>. <span className="lead">{lead}</span>
      </h2>
      {children}
    </header>
  );
}
