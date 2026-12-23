'use client';

import type { PanelScan } from '../lib/scan-file';
import type { FindingIds } from '../lib/use-scan-set';
import { AttackMap } from './attack-map';

interface Props {
  readonly scan: PanelScan;
  readonly fixedIds: FindingIds;
  readonly litIds: readonly string[];
  /** Falso quando o 3D da primeira tela já desenha os caminhos. */
  readonly isDrawn: boolean;
  readonly onInspect: (findingId: string) => void;
}

export function MapPanel({ scan, fixedIds, litIds, isDrawn, onInspect }: Props) {
  const [only] = litIds;
  return (
    <div className="map section" id="mapa" tabIndex={-1} role="region" aria-label="Mapa de ataque">
      {scan.fromVersion1 === true && scan.attackPaths.length === 0 ? (
        <OldFile />
      ) : (
        <AttackMap
          paths={scan.attackPaths}
          findings={scan.findings}
          fixedIds={fixedIds}
          onInspect={onInspect}
          isDrawn={isDrawn}
          activeFindingId={litIds.length === 1 ? (only ?? null) : null}
        />
      )}
    </div>
  );
}

/** "Nenhum caminho" seria mentira aqui: ninguém procurou. */
function OldFile() {
  return (
    <section aria-labelledby="map-title">
      <h2 id="map-title">Caminhos de ataque</h2>
      <p className="empty map-empty">
        Este arquivo é de uma versão anterior do Sentinela, que não calculava caminhos de ataque. Varra o projeto de novo
        para vê-los.
      </p>
    </section>
  );
}
