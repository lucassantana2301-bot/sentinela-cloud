'use client';

import type { Finding, RuleCategory, RuleLevel } from '@sentinela/core/browser';
import { CATEGORY_LABEL, LEVEL_LABEL, RULE_CATEGORIES, RULE_LEVELS, SEVERITIES, SEVERITY_LABEL, summarize } from '@sentinela/core/browser';
import type { RefObject } from 'react';
import { useId } from 'react';
import type { FindingFilter } from '../lib/filter';

interface Props {
  readonly searchRef: RefObject<HTMLInputElement | null>;
  readonly findings: readonly Finding[];
  readonly filter: FindingFilter;
  readonly onChange: (change: Partial<FindingFilter>) => void;
}

export function FindingFilters({ searchRef, findings, filter, onChange }: Props) {
  const searchId = useId();
  const { bySeverity, total } = summarize(findings);
  return (
    <div className="filters">
      <div className="filter-search">
        <label htmlFor={searchId} className="sr-only">
          Buscar nos achados
        </label>
        <input
          ref={searchRef}
          id={searchId}
          type="search"
          placeholder="Buscar recurso, regra ou texto"
          autoComplete="off"
          value={filter.query}
          onChange={(event) => onChange({ query: event.target.value })}
        />
      </div>
      <Choice<RuleCategory>
        label="Categoria"
        all="Toda categoria"
        options={RULE_CATEGORIES}
        names={CATEGORY_LABEL}
        value={filter.category}
        onChange={(category) => onChange({ category })}
      />
      <Choice<RuleLevel>
        label="Nível"
        all="Todo nível"
        options={RULE_LEVELS}
        names={LEVEL_LABEL}
        value={filter.level}
        onChange={(level) => onChange({ level })}
      />
      <div className="severities" role="group" aria-label="Filtrar por gravidade">
        <button type="button" className="button" aria-pressed={filter.severity === null} onClick={() => onChange({ severity: null })}>
          Todas <span>{total}</span>
        </button>
        {SEVERITIES.filter((s) => bySeverity[s] > 0).map((severity) => (
          <button key={severity} type="button" className="button" aria-pressed={filter.severity === severity} onClick={() => onChange({ severity })}>
            <i className="key" data-severity={severity} />
            {SEVERITY_LABEL[severity]} <span>{bySeverity[severity]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

interface ChoiceProps<T extends string> {
  readonly label: string;
  readonly all: string;
  readonly options: readonly T[];
  readonly names: Readonly<Record<T, string>>;
  readonly value: T | null;
  readonly onChange: (value: T | null) => void;
}

function Choice<T extends string>({ label, all, options, names, value, onChange }: ChoiceProps<T>) {
  return (
    <select aria-label={label} value={value ?? ''} onChange={(event) => onChange(options.find((o) => o === event.target.value) ?? null)}>
      <option value="">{all}</option>
      {options.map((option) => (
        <option key={option} value={option}>
          {names[option]}
        </option>
      ))}
    </select>
  );
}
