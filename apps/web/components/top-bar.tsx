'use client';

import type { ReactNode, Ref } from 'react';
import { useShortcutLabel } from '../lib/use-shortcut';
import { longDate } from '../lib/view';
import { useCloud } from './cloud-context';
import { CloudSwitch } from './cloud-switch';
import { Icon } from './icons';
import type { ReplayControls } from './replay-button';
import { ReplayButton } from './replay-button';
import './top-bar.css';

interface Props extends ReplayControls {
  readonly ref: Ref<HTMLElement>;
  readonly project: string;
  readonly isDemo: boolean;
  readonly collectedAt: string;
  readonly position: number;
  readonly count: number;
  readonly onSearch: () => void;
  readonly onBackToDemo: () => void;
  /** Ausente fora da demonstração, ou quando só há uma. */
  readonly onSwitchCloud: (() => void) | undefined;
  /** Botão de abrir arquivo. */
  readonly children: ReactNode;
}

export function TopBar({ ref, project, isDemo, collectedAt, position, count, onSearch, onBackToDemo, onSwitchCloud, children, ...controls }: Props) {
  const shortcut = useShortcutLabel();
  const { brand } = useCloud();
  return (
    <header ref={ref} className="top" data-crowded={!isDemo && count > 1} data-dated={count > 1}>
      <p className="brand">
        Sentinela Cloud <small>{brand}</small>
      </p>
      <div className="top-scan">
        <p>
          <code>{project}</code>
          {isDemo && <span className="demo-tag">loja inventada</span>}
        </p>
        <p className="top-date">
          Varredura de {longDate(collectedAt)}
          {count > 1 && (
            <>
              , <span className="top-position">{`${position} de ${count}`}</span>
            </>
          )}
        </p>
      </div>
      {onSwitchCloud !== undefined && <CloudSwitch onSwitch={onSwitchCloud} />}
      {count > 1 && <ReplayButton {...controls} className="button compact" />}
      <button type="button" className="button compact" aria-haspopup="dialog" onClick={onSearch}>
        <Icon name="search" />
        <span>Buscar ou agir</span> <kbd aria-hidden="true">{shortcut}</kbd>
      </button>
      {children}
      {!isDemo && (
        <button type="button" className="button back" onClick={onBackToDemo}>
          Voltar à demonstração
        </button>
      )}
    </header>
  );
}
