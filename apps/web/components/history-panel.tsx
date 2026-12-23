'use client';

import { useMemo, useState } from 'react';
import type { ChangeGroup } from '../lib/changes';
import { changesSince } from '../lib/changes';
import type { PanelScan } from '../lib/scan-file';
import type { ScanView } from '../lib/view';
import { counted, describeEvolution, longDate, viewOf } from '../lib/view';
import { HistoryChart } from './history-chart';
import { HistoryTable } from './history-table';
import { Icon } from './icons';
import type { ReplayControls } from './replay-button';
import { ReplayButton } from './replay-button';
import { SectionHead } from './section-head';
import './history-panel.css';

/** Na reprise a lista muda a cada passo: mostrar todos faria a página pular. */
const MAX_NAMES = 4;

interface Props extends ReplayControls {
  readonly scans: readonly PanelScan[];
  readonly index: number;
  readonly onSelect: (index: number) => void;
}

export function HistoryPanel({ scans, index, onSelect, ...controls }: Props) {
  const [hovered, setHovered] = useState<number | null>(null);
  const rows = useMemo(() => scans.map((scan) => ({ scan, view: viewOf(scan) })), [scans]);
  const shown = rows[hovered ?? index] === undefined ? index : (hovered ?? index);

  return (
    <section className="section" aria-labelledby="history-title" id="evolucao" tabIndex={-1}>
      <SectionHead
        titleId="history-title"
        title="Evolução"
        lead={describeEvolution(rows.map(({ scan, view }) => ({ at: scan.inventory.collectedAt, score: view.score })))}
      >
        {scans.length > 1 && <ReplayButton {...controls} className="button" />}
      </SectionHead>
      {/* Uma varredura só não faz gráfico. */}
      {scans.length === 1 ? (
        <Changes row={rows[shown]} previous={undefined} isOnly />
      ) : (
        <>
          <div className="history">
            <HistoryChart rows={rows} index={index} shown={shown} onSelect={onSelect} onHover={setHovered} />
            <Changes row={rows[shown]} previous={scans[shown - 1]} isOnly={false} />
          </div>
          <HistoryTable rows={rows} />
        </>
      )}
    </section>
  );
}

interface ChangesProps {
  readonly row: { readonly scan: PanelScan; readonly view: ScanView } | undefined;
  readonly previous: PanelScan | undefined;
  readonly isOnly: boolean;
}

/** O que mudou na varredura apontada no gráfico ou, sem ponteiro, na escolhida. */
function Changes({ row, previous, isOnly }: ChangesProps) {
  if (row === undefined) return null;
  const { scan, view } = row;
  const changes = previous === undefined ? undefined : changesSince(previous, scan);
  const first = isOnly ? 'É a única varredura aberta. Abra também as de outras datas para comparar.' : 'É a primeira varredura do histórico.';
  return (
    <div className="history-now">
      <h3>{longDate(scan.inventory.collectedAt)}</h3>
      <p className="history-score" data-posture={view.posture}>
        <b>{view.score}</b> {view.score === 1 ? 'ponto' : 'pontos'}, {counted(view.summary.total, 'achado', 'achados')}
      </p>
      <p>{changes?.summary ?? first}</p>
      {changes?.groups.map((group) => <Names key={group.title} {...group} />)}
    </div>
  );
}

function Names({ title, tone, advice, items }: ChangeGroup) {
  const rest = items.length - MAX_NAMES;
  return (
    <div className="history-names" data-tone={tone}>
      <h4>
        {tone === 'alarm' && <Icon name="alert" />} {title}
      </h4>
      {advice !== undefined && <p>{advice}</p>}
      <ul>
        {items.slice(0, MAX_NAMES).map((item) => (
          <li key={item.id}>
            <i className="key" data-severity={item.severity} />
            <span>
              {item.title} {item.resource !== undefined && <code>{item.resource}</code>}
              {item.note !== undefined && <small>{item.note}</small>}
            </span>
          </li>
        ))}
        {rest > 0 && <li>e mais {rest}</li>}
      </ul>
    </div>
  );
}
