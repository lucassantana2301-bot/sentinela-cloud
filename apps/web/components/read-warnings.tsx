import { withoutDoubts } from '@sentinela/core/browser';
import type { PanelScan } from '../lib/scan-file';
import { counted } from '../lib/view';
import { Icon } from './icons';

/** Leitura incompleta fica junto da nota: longe dela, o que faltou ler pareceria limpo. */
export function ReadWarnings({ inventory: { warnings, unread } }: { readonly inventory: PanelScan['inventory'] }) {
  // Arquivo antigo não traz a lista: cada aviso era de um recurso.
  const missing = unread === undefined ? warnings.length : withoutDoubts(unread).length;
  const notes = warnings.length > 0 ? warnings : (unread ?? []).map(({ name, part }) => `${name || 'Recurso sem nome'}: ${part === 'resource' ? 'não foi lido' : 'não deu para ver quem tem acesso'}`);
  if (notes.length === 0) return null;
  return (
    <details className="unread">
      <summary className="disclosure">
        <Icon name="alert" />
        <span>
          <strong>{missing > 0 ? counted(missing, 'recurso não pôde ser lido.', 'recursos não puderam ser lidos.') : counted(notes.length, 'ponto ficou sem análise.', 'pontos ficaram sem análise.')}</strong> A nota não
          conta o que faltou.
        </span>
      </summary>
      <ul>
        {notes.map((note, index) => (
          <li key={index}>{note}</li>
        ))}
      </ul>
    </details>
  );
}
