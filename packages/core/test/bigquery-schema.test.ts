import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { ScanResult } from '@sentinela/core';
import { toBigQueryRow } from '@sentinela/core';

interface Field {
  readonly name: string;
  readonly fields?: readonly Field[];
}

const schema = JSON.parse(
  readFileSync(new URL('../../../bigquery/varreduras.schema.json', import.meta.url), 'utf8'),
) as readonly Field[];

const names = (fields: readonly Field[] | undefined): string[] => (fields ?? []).map((f) => f.name).sort();

/** O bq load rejeita a carga se houver campo fora do esquema. */
it('o esquema do BigQuery acompanha a linha exportada', () => {
  const result: ScanResult = {
    scanId: 'x',
    inventory: { provider: 'gcp', scope: 's', collectedAt: '2026-01-01T00:00:00.000Z', warnings: [] },
    findings: [
      {
        id: 'i', ruleId: 'r', title: 't', severity: 'alta', detail: 'd', remediation: 'c',
        resource: { provider: 'gcp', kind: 'bucket', id: 'b', name: 'b' },
        nistControls: ['AC-3'], lgpdArticles: ['Art. 46'],
      },
    ],
    attackPaths: [],
  };
  const row = toBigQueryRow(result);
  expect(Object.keys(row).sort()).toEqual(names(schema));
  expect(Object.keys(row.findings[0] ?? {}).sort()).toEqual(names(schema.find((f) => f.name === 'findings')?.fields));
});
