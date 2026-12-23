'use client';

interface Props {
  /** Monta a página de novo, do começo. */
  readonly reset: () => void;
}

/** Só aparece se o próprio painel falhar ao desenhar. Diz o que a pessoa mais quer saber: nada saiu daqui nem mudou lá. */
export default function PanelError({ reset }: Props) {
  return (
    <main className="panel failure">
      <h1>O painel parou por um erro nosso.</h1>
      <p>Nada mudou na sua nuvem e nenhum dado saiu deste navegador. Se aconteceu ao abrir um arquivo, ele continua no seu computador.</p>
      <button type="button" className="button primary" onClick={reset}>
        Recomeçar
      </button>
    </main>
  );
}
