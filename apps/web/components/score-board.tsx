'use client';

import type { ReactNode } from 'react';
import type { PanelScan } from '../lib/scan-file';
import { useCountUp } from '../lib/use-count-up';
import type { ScanView } from '../lib/view';
import { ReadWarnings } from './read-warnings';
import { SeverityCounts } from './severity-counts';

interface Props {
  readonly project: string;
  readonly before: ScanView;
  readonly after: ScanView;
  readonly isSimulating: boolean;
  readonly inventory: PanelScan['inventory'];
  /** O botão que troca o desenho do mapa. */
  readonly children: ReactNode;
}

/** A nota, a situação em uma frase e o que falta ler. É a primeira coisa que se vê. */
export function ScoreBoard({ project, before, after, isSimulating, inventory, children }: Props) {
  const shown = useCountUp(after.score);
  return (
    <div className="score">
      <h1 className="sr-only">
        {project}: {isSimulating ? `na simulação, ${after.score} de 100 pontos; hoje, ${before.score}` : `${after.score} de 100 pontos`}
      </h1>
      {/* O valor final já está no título, para leitor de tela não ouvir a contagem. */}
      <p className="score-number" aria-hidden="true">
        <b>{shown}</b> <span>{isSimulating ? `de 100, hoje ${before.score}` : 'de 100'}</span>
      </p>
      {/* A chave troca o parágrafo inteiro: o veredito novo entra, em vez de só mudar de letra. */}
      <p className="verdict" key={after.label + after.verdict}>
        <strong>{after.label}.</strong> {after.verdict}
      </p>
      <SeverityCounts summary={after.summary} label="Achados abertos por gravidade" />
      <ReadWarnings inventory={inventory} />
      {children}
    </div>
  );
}
