'use client';

import { useCopy } from '../lib/use-copy';

interface Props {
  readonly text: string;
  readonly label: string;
  /** Nome completo, começando pelo texto do botão, quando há vários iguais por perto. */
  readonly name?: string;
}

/** O nome da ação fica fixo para o leitor de tela; o resultado sai na região de aviso. */
export function CopyButton({ text, label, name }: Props) {
  const { status, copy } = useCopy(text);
  const feedback = status === 'copied' ? 'Copiado' : status === 'failed' ? 'Não deu para copiar. Selecione o texto.' : '';
  return (
    <span className="copy">
      <button type="button" className="button" aria-label={name} onClick={copy}>
        {label}
      </button>
      <span role="status">{feedback}</span>
    </span>
  );
}
