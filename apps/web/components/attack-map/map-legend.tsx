import type { PathView } from './path-state';

interface Props {
  readonly views: readonly PathView[];
  readonly selected: PathView | undefined;
}

/** Só para quem vê o desenho: a lista diz o mesmo em texto. */
export function MapLegend({ views, selected }: Props) {
  return (
    <ul className="am-legend" aria-hidden="true">
      {selected === undefined ? (
        <li>Escolha um ponto do mapa ou um caminho da lista.</li>
      ) : (
        <li data-severity={selected.path.severity} data-cut={selected.cutAt !== null}>
          <i />
          <b>{selected.path.title}</b>
        </li>
      )}
      {selected !== undefined && views.length > 1 && (
        <li className="am-others">
          <i />
          Outros
        </li>
      )}
      {views.some(({ cutAt }) => cutAt !== null) && (
        <li>
          <i />
          <i className="am-dots" />
          Interrompido
        </li>
      )}
    </ul>
  );
}
