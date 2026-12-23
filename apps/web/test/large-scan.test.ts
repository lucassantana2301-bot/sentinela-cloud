import type { ScanResult } from '@sentinela/core/browser';
import { describe, expect, it } from 'vitest';
import { bestPlan } from '../lib/plan';
import { parseScan, readScanFiles } from '../lib/scan-file';
import { asFile, findingOf, pathOf, scanOf } from './fixture';

const AT = '2026-12-01T12:00:00.000Z';
const many = <T>(count: number, item: (i: number) => T) => Array.from({ length: count }, (_, i) => item(i));
const machines = (count: number) => many(count, (i) => findingOf('SEN-VM-003', `vm-${i}`));
const read = (scan: ScanResult) => parseScan(JSON.stringify(asFile(scan)), 'grande.json');

describe('projeto grande de verdade', () => {
  it('abre com 10 mil achados e 8 mil caminhos, e ainda monta o plano', () => {
    const findings = machines(10_000);
    const paths = findings.slice(0, 8000).map((finding, i) => pathOf(`p${i}`, 'alta', [finding]));
    const scan = read(scanOf('s', AT, findings, paths));
    expect(scan.findings).toHaveLength(10_000);
    expect(bestPlan(scan.findings, scan.attackPaths)).toHaveLength(3);
  });

  it.each([
    ['achados', () => scanOf('s', AT, machines(10_001)), '10.001 achados', '10.000'],
    [
      'ligações',
      () => {
        const [only] = machines(1);
        if (only === undefined) throw new Error('sem achado');
        return scanOf('s', AT, [only], [{ ...pathOf('p', 'alta', []), brokenByTogether: [Array.from({ length: 125_000 }, () => only.id)], shorter: { ...pathOf('c', 'alta', []), brokenBy: Array.from({ length: 125_000 }, () => only.id) } }]);
      },
      '250.001 ligações entre achados e caminhos',
      '250.000',
    ],
    ['caminhos', () => scanOf('s', AT, [], many(8001, (i) => pathOf(`p${i}`, 'alta', []))), '8.001 caminhos de ataque', '8.000'],
  ])('com %s demais, diz que o limite é do painel e como ler tudo, sem chamar de alterado', (_, scan, found, limit) => {
    const open = () => read(scan());
    expect(open).toThrow(`grande.json tem ${found}, e o painel mostra até ${limit}.`);
    expect(open).toThrow('isto não é sinal de arquivo alterado');
    expect(open).toThrow('npm run sentinela -- varrer --projeto');
  });

  it('recusa pelo tamanho antes de ler o conteúdo', async () => {
    const MB = 1024 * 1024;
    const file = (size: number, text: () => Promise<string>) =>
      Object.defineProperty(Object.assign(new File([], 'x.json'), { text }), 'size', { value: size });
    await expect(readScanFiles([file(40 * MB + 1, () => Promise.reject(new Error('leu o arquivo')))])).rejects.toThrow('x.json tem 41 MB, e o painel mostra até 40.');
    await expect(readScanFiles([file(40 * MB, () => Promise.resolve(JSON.stringify(asFile(scanOf('s', AT, [])))))])).resolves.toHaveLength(1);
  });
});
