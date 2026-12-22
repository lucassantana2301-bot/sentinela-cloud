'use client';

import type { ScanResult } from '@sentinela/core/browser';
import { diffFindings, SEVERITIES } from '@sentinela/core/browser';
import { useState } from 'react';
import { describeDiff, longDate, POSTURE_LABEL, projectName, severityWord, viewOf } from '../lib/view';
import { FindingList } from './finding-list';
import { HistoryChart } from './history-chart';
import { ScanUpload } from './scan-upload';

export function Dashboard({ demo }: { readonly demo: readonly ScanResult[] }) {
  const [own, setOwn] = useState<readonly ScanResult[] | null>(null);
  const scans = own ?? demo;
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const found = scans.findIndex((s) => s.scanId === selectedId);
  const index = found === -1 ? scans.length - 1 : found;
  const scan = scans[index];
  if (scan === undefined) return null;

  const view = viewOf(scan);
  const previous = scans[index - 1];
  const show = (next: readonly ScanResult[] | null) => {
    setOwn(next);
    setSelectedId(null);
  };

  return (
    <>
      <header className="hero" data-posture={view.posture}>
        <div className="wrap">
          <div className="bar">
            <p className="brand">Sentinela Cloud</p>
            <ScanUpload onLoad={show} onReset={own === null ? undefined : () => show(null)} />
          </div>
          <div className="hero-grid">
            <div aria-live="polite">
              <h1>
                <span className="project">{projectName(scan.inventory.scope)}</span>
                <span className="score">
                  {view.score}
                  <small> de 100</small>
                </span>
              </h1>
              <div className="meter" aria-hidden="true">
                <i style={{ width: `${view.score}%` }} />
              </div>
              <p className="verdict">
                <strong>{POSTURE_LABEL[view.posture]}.</strong> {view.verdict}
              </p>
              <p className="meta">
                Varredura de {longDate(scan.inventory.collectedAt)}.{' '}
                {previous === undefined ? 'É a primeira do histórico.' : describeDiff(diffFindings(previous.findings, scan.findings))}
              </p>
            </div>
            <ul className="counts" aria-label="Achados por gravidade">
              {SEVERITIES.map((severity) => (
                <li key={severity} data-empty={view.summary.bySeverity[severity] === 0}>
                  <b>{view.summary.bySeverity[severity]}</b> {severityWord(severity, view.summary.bySeverity[severity])}
                </li>
              ))}
            </ul>
          </div>
          {own === null && <p className="demo-note">Loja inventada, com achados gerados pelas regras reais do scanner.</p>}
        </div>
      </header>
      <main className="wrap body-grid">
        <HistoryChart scans={scans} selectedId={scan.scanId} onSelect={setSelectedId} />
        <FindingList key={scan.scanId} findings={scan.findings} warnings={scan.inventory.warnings} />
      </main>
      <footer className="wrap foot">
        <p>
          A pontuação começa em 100 e perde 20 por achado crítico, 10 por alto, 4 por médio e 1 por baixo. É um critério
          próprio, não uma nota oficial. A relação com a LGPD é orientação técnica, não parecer jurídico.
        </p>
        <a href="https://github.com/lucassantana2301-bot/sentinela-cloud">Código no GitHub</a>
      </footer>
    </>
  );
}
