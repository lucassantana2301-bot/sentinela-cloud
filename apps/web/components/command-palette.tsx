'use client';

import type { KeyboardEvent, MouseEvent } from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import type { Command } from '../lib/commands';
import { COMMAND_GROUPS, searchCommands } from '../lib/commands';
import { counted } from '../lib/view';
import { Icon } from './icons';
import './command-palette.css';

interface Props {
  readonly commands: readonly Command[];
  readonly onClose: () => void;
}

/** Existe só enquanto está aberta. O `dialog` nativo prende o foco, fecha com Esc e devolve o foco a quem abriu. */
export function CommandPalette({ commands, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const listId = useId();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const { shown, hidden } = searchCommands(commands, query);
  const activeCommand = shown[active];

  useEffect(() => {
    if (dialog.current?.open === false) dialog.current.showModal();
  }, []);

  useEffect(() => {
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [listId, active]);

  function run(command: Command | undefined) {
    if (command === undefined) return;
    // Fecha antes: o foco volta ao lugar de origem e só depois o comando pode levá-lo a outro.
    dialog.current?.close();
    command.run();
  }

  function onKeyDown(event: KeyboardEvent) {
    const last = shown.length - 1;
    if (event.key === 'ArrowDown') setActive(active >= last ? 0 : active + 1);
    else if (event.key === 'ArrowUp') setActive(active <= 0 ? last : active - 1);
    else if (event.key === 'Enter') run(activeCommand);
    else return;
    event.preventDefault();
  }

  function onBackdrop(event: MouseEvent) {
    if (event.target === dialog.current) dialog.current.close();
  }

  return (
    // O teclado já fecha com Esc; o clique fora é só um atalho para o mouse.
    <dialog ref={dialog} className="palette" aria-label="Buscar ou agir" onClose={onClose} onClick={onBackdrop}>
      <div className="palette-box">
        <div className="palette-head">
          <Icon name="search" />
          <input
            type="text"
            role="combobox"
            aria-label="Buscar ação, achado ou data"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={activeCommand === undefined ? undefined : `${listId}-${active}`}
            aria-autocomplete="list"
            autoComplete="off"
            spellCheck={false}
            autoFocus
            placeholder="Ação, achado ou data"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
          />
          <button type="button" onClick={() => dialog.current?.close()}>
            Fechar
          </button>
        </div>
        <div id={listId} role="listbox" aria-label="Resultados" className="palette-results">
          {COMMAND_GROUPS.map((group) => {
            const items = shown.flatMap((command, position) => (command.group === group ? [{ command, position }] : []));
            if (items.length === 0) return null;
            return (
              <div key={group} role="group" aria-label={group}>
                <p aria-hidden="true">{group}</p>
                {items.map(({ command, position }) => (
                  <div
                    key={command.id}
                    id={`${listId}-${position}`}
                    role="option"
                    aria-selected={position === active}
                    className="palette-option"
                    onPointerMove={() => setActive(position)}
                    onClick={() => run(command)}
                  >
                    <span>{command.label}</span>
                    {command.hint !== undefined && <span className="palette-hint">{command.hint}</span>}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
        <p className="palette-foot" role="status">
          {shown.length === 0
            ? `Nada encontrado para “${query}”.`
            : [query.trim() !== '' && `${counted(shown.length, 'resultado', 'resultados')}.`, hidden > 0 && `Mais ${hidden} fora da lista. Escreva para filtrar.`].filter(Boolean).join(' ')}
        </p>
      </div>
    </dialog>
  );
}
