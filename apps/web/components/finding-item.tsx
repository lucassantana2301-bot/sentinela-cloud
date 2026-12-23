'use client';

import type { AttackPath, Finding } from '@sentinela/core/browser';
import { SEVERITY_LABEL, SEVERITY_WEIGHT } from '@sentinela/core/browser';
import { memo } from 'react';
import { areaOf, fixAsText, references, resourceLabel } from '../lib/finding-text';
import { rowId } from '../lib/use-panel';
import { counted } from '../lib/view';
import { breakable } from './breakable';
import { useCloud } from './cloud-context';
import { CopyButton } from './copy-button';
import { ReadyFix } from './ready-fix';

/** O que toda linha recebe da lista, igual para todas. */
export interface FindingActions {
  /** Projeto da varredura: o conserto só pode mirar nele. */
  readonly scope: string;
  readonly onToggle: (findingId: string) => void;
  readonly onExpand: (findingId: string, isOpen: boolean) => void;
  readonly onLight: (findingIds: readonly string[]) => void;
}

interface Props extends FindingActions {
  readonly finding: Finding;
  readonly paths: readonly AttackPath[] | undefined;
  /** Posição no melhor plano; zero fora dele. */
  readonly step: number;
  /** Dentro de um grupo: o título já está na linha de cima, e o que distingue um do outro é o recurso. */
  readonly isNested?: boolean;
  readonly isFixed: boolean;
  readonly isOpen: boolean;
  readonly isLit: boolean;
}

/** Memorizado: apontar para um achado redesenha só as linhas que mudam, não a lista inteira. */
export const FindingItem = memo(function FindingItem({ finding, paths = NO_PATHS, step, isNested = false, isFixed, isOpen, isLit, scope, onToggle, onExpand, onLight }: Props) {
  const { severity } = finding;
  const { target } = useCloud();
  const [Title, Subtitle] = isNested ? (['h4', 'h5'] as const) : (['h3', 'h4'] as const);
  const light = () => onLight([finding.id]);
  const dim = () => onLight([]);
  return (
    <li
      id={rowId(finding.id)}
      className="finding"
      data-nested={isNested}
      data-severity={severity}
      data-fixed={isFixed}
      data-lit={isLit}
      onPointerEnter={light}
      onPointerLeave={dim}
      onFocus={light}
      onBlur={dim}
    >
      <label className="finding-check">
        <input type="checkbox" checked={isFixed} onChange={() => onToggle(finding.id)} />
        <span className="sr-only">Simular a correção: {finding.title}, {finding.resource.name}</span>
      </label>
      <details open={isOpen} onToggle={(event) => event.target === event.currentTarget && onExpand(finding.id, event.currentTarget.open)}>
        <summary className="disclosure">
          <span className="finding-weight">
            <i style={{ '--weight': SEVERITY_WEIGHT[severity] }} />
            {SEVERITY_LABEL[severity]}
          </span>
          <Title className="finding-name">
            {!isNested && <span className="finding-title">{finding.title}</span>} <code className={isNested ? 'finding-title' : undefined}>{resourceLabel(finding)}</code>
          </Title>
          <span className="finding-area">
            {step > 0 && <b>{step}º do plano</b>} {areaOf(finding)}
          </span>
          <span className="finding-points">
            {isFixed ? '+' : '−'}
            {SEVERITY_WEIGHT[severity]} pts
          </span>
        </summary>
        <div className="finding-body">
          {isFixed && <p className="simulated">Corrigido só na simulação. Na sua nuvem ele continua aberto.</p>}
          <p>{breakable(finding.detail)}</p>
          <Subtitle>Como corrigir</Subtitle>
          <p>{finding.remediation}</p>
          {paths.length > 0 && (
            <p>
              Corrigir interrompe {counted(paths.length, 'caminho', 'caminhos')} de ataque: {names(paths)}.{' '}
              {paths.some((path) => path.shorter !== undefined && !path.shorter.brokenBy.includes(finding.id)) && `${target} sai do alcance, mas a máquina continua exposta. `}
              <a href="#mapa">Ver no mapa</a>
            </p>
          )}
          <ReadyFix finding={finding} scope={scope} />
          <p className="refs">{references(finding)}</p>
          <CopyButton text={fixAsText(finding)} label="Copiar a correção" />
        </div>
      </details>
    </li>
  );
});

const NO_PATHS: readonly AttackPath[] = [];
const MAX_NAMES = 3;

function names(paths: readonly AttackPath[]): string {
  const rest = paths.length - MAX_NAMES;
  return `${paths.slice(0, MAX_NAMES).map((path) => path.title).join('; ')}${rest > 0 ? ` e mais ${rest}` : ''}`;
}
