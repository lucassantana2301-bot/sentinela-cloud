'use client';

import type { RuleCategory } from '@sentinela/core/browser';
import { CATEGORY_LABEL, LEVEL_LABEL, RULE_LEVELS } from '@sentinela/core/browser';
import { useState } from 'react';
import type { CoverageCell, RuleStatus } from '../lib/coverage';
import { coverageOf } from '../lib/coverage';
import type { FindingFilter } from '../lib/filter';
import { VERSION_1_RULES } from '../lib/rules';
import type { PanelScan } from '../lib/scan-file';
import type { FindingIds } from '../lib/use-scan-set';
import { counted } from '../lib/view';
import { useCloud } from './cloud-context';
import './coverage-matrix.css';

type Area = Pick<FindingFilter, 'category' | 'level'>;

interface Props {
  readonly scan: PanelScan;
  readonly fixedIds: FindingIds;
  readonly filter: Area;
  readonly litIds: readonly string[];
  /** Quantos achados a lista mostra com os filtros de agora. */
  readonly shown: number;
  readonly onFilter: (area: Area) => void;
  readonly onLight: (findingIds: readonly string[]) => void;
}

/** Categoria por nível. Cada marca é uma regra do scanner; tocar numa célula filtra a lista. */
export function CoverageMatrix({ scan, fixedIds, filter, litIds, shown, onFilter, onLight }: Props) {
  const { findings } = scan;
  const { catalog, provider } = useCloud();
  const isOldFile = scan.fromVersion1 === true;
  const lit = new Set(litIds);
  const litRules = new Set(lit.size === 0 ? [] : findings.filter((f) => lit.has(f.id)).map((f) => f.ruleId));
  const rows = coverageOf(scan, fixedIds, provider);
  const failing = rows.flatMap(({ cells }) => cells).reduce((sum, cell) => sum + cell.failing, 0);
  const [isShown, setIsShown] = useState(false);

  const isActive = (area: Area) => filter.category === area.category && filter.level === area.level && (area.category ?? area.level) !== null;
  const choose = (area: Area) => onFilter(isActive(area) ? { category: null, level: null } : area);
  const light = (cell: CoverageCell) => {
    const rules = new Set(cell.checks.map((c) => c.rule.id));
    onLight(findings.filter((f) => rules.has(f.ruleId)).map((f) => f.id));
  };

  return (
    <section className="coverage surface follow" aria-label="O que foi verificado">
      {/* No celular a matriz empurraria o primeiro achado duas telas para baixo: lá ela começa fechada. */}
      <h3 className="coverage-title">O que foi verificado</h3>
      <h3 className="coverage-toggle">
        <button type="button" className="disclosure" aria-expanded={isShown} aria-controls="coverage-body" onClick={() => setIsShown(!isShown)}>
          <span>
            O que foi verificado{' '}
            <small>
              {isOldFile ? VERSION_1_RULES.size : catalog.length} regras, {failing} com achado
            </small>
          </span>
        </button>
      </h3>
      <div id="coverage-body" className="coverage-body" data-shown={isShown}>
      <p className="hint">
        {isOldFile
          ? `Este arquivo é antigo: só ${VERSION_1_RULES.size} das ${catalog.length} regras de hoje existiam. Varra de novo para verificar as outras.`
          : `${catalog.length} regras, do erro mais comum ao que exige conhecer a nuvem a fundo. Escolha uma célula para filtrar os achados.`}
      </p>
      <table onPointerLeave={() => onLight([])}>
        <thead>
          <tr>
            <td />
            {RULE_LEVELS.map((level) => (
              <th key={level} scope="col">
                <HeaderButton label={LEVEL_LABEL[level]} pressed={isActive({ category: null, level })} onClick={() => choose({ category: null, level })} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ category, cells }) => (
            <tr key={category}>
              <th scope="row">
                <HeaderButton label={CATEGORY_LABEL[category]} pressed={isActive({ category, level: null })} onClick={() => choose({ category, level: null })} />
              </th>
              {cells.map((cell) => (
                <td key={cell.level}>
                  {cell.checks.length === 0 ? (
                    <span className="no-rule">sem regra</span>
                  ) : (
                    <CellButton
                      category={category}
                      cell={cell}
                      litRules={litRules}
                      pressed={isActive({ category, level: cell.level })}
                      onClick={() => choose({ category, level: cell.level })}
                      onLight={() => light(cell)}
                      onLeave={() => onLight([])}
                    />
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {(filter.category ?? filter.level) !== null && shown > 0 && (
        <a href="#lista" className="button to-list">
          Ver {counted(shown, 'achado', 'achados')} na lista
        </a>
      )}
      <ul className="coverage-key">
        <li>
          <i className="mark" data-status="problema" /> com problema
        </li>
        <li>
          <i className="mark" data-status="limpa" /> sem achado
        </li>
        {isOldFile && (
          <li>
            <i className="mark" data-status="ausente" /> não verificada nesta varredura
          </li>
        )}
        {fixedIds.size > 0 && (
          <li>
            <i className="mark" data-status="simulada" /> corrigida na simulação
          </li>
        )}
      </ul>
      <p className="hint">“Sem achado” não quer dizer seguro. Quer dizer que a regra não encontrou problema nesta varredura.</p>
      </div>
    </section>
  );
}

function HeaderButton({ label, pressed, onClick }: { readonly label: string; readonly pressed: boolean; readonly onClick: () => void }) {
  return (
    <button type="button" aria-label={label} aria-pressed={pressed} onClick={onClick}>
      {label === LEVEL_LABEL.intermediario ? <BrokenWord /> : label}
    </button>
  );
}

/** É a única palavra que não cabe inteira na coluna do celular. O hífen vem do estilo: no texto, o nome lido seria outro. */
function BrokenWord() {
  return (
    <>
      <span className="syllables">{LEVEL_LABEL.intermediario.slice(0, 5)}</span>
      {LEVEL_LABEL.intermediario.slice(5)}
    </>
  );
}

interface CellProps {
  readonly category: RuleCategory;
  readonly cell: CoverageCell;
  readonly litRules: ReadonlySet<string>;
  readonly pressed: boolean;
  readonly onClick: () => void;
  readonly onLight: () => void;
  readonly onLeave: () => void;
}

function CellButton({ category, cell, litRules, pressed, onClick, onLight, onLeave }: CellProps) {
  const { checks, failing, level, verified } = cell;
  return (
    <button
      type="button"
      className="cell"
      aria-pressed={pressed}
      aria-label={`${CATEGORY_LABEL[category]}, ${LEVEL_LABEL[level]}: ${describe(cell)}`}
      data-failing={failing > 0}
      data-lit={checks.some((c) => litRules.has(c.rule.id))}
      onClick={onClick}
      onPointerEnter={onLight}
      onFocus={onLight}
      onBlur={onLeave}
    >
      <span className="marks">
        {checks.map(({ rule, status, severity }) => (
          <i key={rule.id} className="mark" data-status={status} data-severity={severity} data-lit={litRules.has(rule.id)} />
        ))}
      </span>
      <span className="tally">
        {verified === 0 ? (
          'não verificada'
        ) : (
          <>
            <b>{failing}</b> de {verified}
          </>
        )}
      </span>
    </button>
  );
}

/** Ex.: "2 de 3 com problema, 1 sem achado". Começa pelo que está escrito na célula, para quem comanda por voz. */
function describe({ checks, failing, verified }: CoverageCell): string {
  const count = (status: RuleStatus) => checks.filter((c) => c.status === status).length;
  const parts = [
    verified > 0 && `${failing} de ${verified} com problema`,
    count('simulada') > 0 && counted(count('simulada'), 'corrigida na simulação', 'corrigidas na simulação'),
    count('limpa') > 0 && `${count('limpa')} sem achado`,
    count('ausente') > 0 && counted(count('ausente'), 'regra não verificada nesta varredura', 'regras não verificadas nesta varredura'),
  ].filter(Boolean);
  return verified === 0 ? 'não verificada nesta varredura' : parts.join(', ');
}
