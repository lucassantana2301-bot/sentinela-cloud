import { describe, expect, it } from 'vitest';
import { axisTicks } from '../components/history-chart';
import { buildDemoHistory } from '../lib/demo-history';
import { parseScan, toHistory } from '../lib/scan-file';
import { describeDiff, viewOf } from '../lib/view';

const demo = await buildDemoHistory();

describe('histórico de demonstração', () => {
  it('melhora, tem uma recaída e termina sem falha crítica', () => {
    expect(demo.map((s) => viewOf(s).summary.bySeverity.critica)).toEqual([2, 1, 2, 0]);
    expect(demo.map((s) => viewOf(s).posture)).toEqual(['risco', 'risco', 'risco', 'atencao']);
  });
});

describe('arquivo de varredura', () => {
  const [first, second] = demo;
  if (first === undefined || second === undefined) throw new Error('demonstração vazia');

  it('aceita o JSON gerado pela CLI', () => {
    expect(parseScan(JSON.stringify(first), 'a.json')).toEqual(first);
  });

  it.each([
    ['texto solto', 'olá', 'não é um JSON'],
    ['JSON de outra coisa', '{"nome":"x"}', '--formato json'],
    ['gravidade desconhecida', JSON.stringify(first).replace('"critica"', '"fatal"'), '--formato json'],
  ])('recusa %s', (_name, text, message) => {
    expect(() => parseScan(text, 'a.json')).toThrow(message);
  });

  it('ordena por data e ignora repetidos', () => {
    expect(toHistory([second, first, second]).map((s) => s.scanId)).toEqual(['demo-1', 'demo-2']);
  });

  it('recusa misturar projetos', () => {
    const other = { ...second, inventory: { ...second.inventory, scope: 'projects/outro' } };
    expect(() => toHistory([first, other])).toThrow('projetos diferentes');
  });
});

it('projeto sem achados fica em ordem', () => {
  const [scan] = demo;
  if (scan === undefined) throw new Error('demonstração vazia');
  expect(viewOf({ ...scan, findings: [] })).toMatchObject({ score: 100, posture: 'ordem' });
  expect(describeDiff({ opened: [], fixed: scan.findings.slice(0, 1) })).toBe('Desde a varredura anterior: 1 corrigido.');
});

it('o eixo usa números inteiros e cobre o maior valor', () => {
  expect(axisTicks(0)).toEqual([0, 1]);
  expect(axisTicks(8)).toEqual([0, 2, 4, 6, 8]);
  expect(axisTicks(23)).toEqual([0, 5, 10, 15, 20, 25]);
});
