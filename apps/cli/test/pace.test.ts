import { describe, expect, it } from 'vitest';
import type { Finding, ScanResult } from '@sentinela/core';
import { OWNER_MARK } from '@sentinela/core';
import { finding, INTERVAL_MS, path, scanOf, watchScript } from './support.js';

/** Uma rodada a cada 15 minutos. */
const DAY = (24 * 60 * 60_000) / INTERVAL_MS;
const rounds = (total: number, at: (round: number) => ScanResult): ScanResult[] => Array.from({ length: total }, (_, i) => at(i));

const closed = scanOf([finding('m', 'media')]);
const flaw = finding('c', 'critica', { exposes: ['ler'] });
const open = scanOf([finding('m', 'media'), flaw], [path('p')]);
const unread = (scan: ScanResult, ...ids: string[]): ScanResult => ({
  ...scan,
  inventory: { ...scan.inventory, unread: ids.map((id) => ({ id: `//${id}`, name: id, kind: 'bucket', part: 'resource' })) },
});

const tally = (titles: readonly string[]): Record<string, number> => {
  const totals: Record<string, number> = {};
  for (const title of titles) totals[title] = (totals[title] ?? 0) + 1;
  return totals;
};

describe('o que abre e fecha sem parar', () => {
  it('passa a ter um resumo por dia a partir da terceira volta', async () => {
    const { titles, delivered } = await watchScript(rounds(3 * DAY, (i) => (i % 2 === 0 ? open : closed)));
    // Eram 96 avisos por dia.
    expect(titles.slice(0, 7)).toEqual([
      'Vigia começou',
      'Corrigido: 1 falha crítica',
      'Novo: 1 falha crítica',
      'Corrigido: 1 falha crítica',
      'Novo: 1 falha crítica',
      'Corrigido: 1 falha crítica',
      'Está abrindo e fechando',
    ]);
    expect(titles.slice(7)).toEqual(['Está abrindo e fechando', 'Está abrindo e fechando']);
    expect(delivered[6]?.body).toContain('Agora aberto: 1 falha crítica, 1 caminho de ataque');
    expect(delivered[6]?.urgency).toBe('alta');
  });

  it('quando para aberta, o celular fica sabendo, e depois os avisos normais voltam', async () => {
    const { titles, delivered } = await watchScript([...rounds(7, (i) => (i % 2 === 0 ? open : closed)), ...rounds(DAY + 1, () => open), closed]);
    expect(titles.slice(7)).toEqual(['Parou de abrir e fechar', 'Corrigido: 1 falha crítica']);
    expect(delivered[7]).toMatchObject({ urgency: 'alta', body: expect.stringContaining('Agora aberto: 1 falha crítica') as string });
  });

  /** Já em silêncio pela falha que oscila; a rodada seguinte traz a novidade. */
  const flapping = rounds(8, (i) => (i % 2 === 0 ? open : closed));
  const after = async (next: ScanResult): Promise<string[]> => (await watchScript([...flapping, next])).titles.slice(7);

  it.each<[string, ScanResult, string]>([
    ['falha nova', scanOf([...closed.findings, finding('nova', 'alta')]), 'Novo: 1 falha grave'],
    ['falha nova junto com a que oscila', scanOf([...open.findings, finding('nova', 'alta')], open.attackPaths), 'Novo: 1 falha grave'],
    ['a mesma falha, que voltou pior', scanOf([...closed.findings, { ...flaw, exposes: ['gravar', 'ler'] }]), 'Novo: 1 falha crítica'],
    ['dono novo', scanOf([...closed.findings, finding('d', 'baixa', { ruleId: 'SEN-IAM-002', exposes: [`${OWNER_MARK}user:x`] })]), 'Novo dono no projeto'],
  ])('não espera: %s', async (_name, next, title) => {
    expect(await after(closed)).toEqual([]);
    expect(await after(next)).toEqual([title]);
  });

  it('não espera a piora de quem está oscilando e aberta', async () => {
    const worse = scanOf([finding('m', 'media'), { ...flaw, exposes: ['gravar', 'ler'] }], [path('p')]);
    expect((await watchScript([...flapping, open, worse])).titles.slice(7)).toEqual(['Piorou: 1 falha crítica']);
  });

  it('dono que entra e sai avisa em toda entrada', async () => {
    const owner = (who: string): Finding => finding(who, 'alta', { ruleId: 'SEN-IAM-002', exposes: [`${OWNER_MARK}user:${who}`] });
    const { titles } = await watchScript(rounds(20, (i) => scanOf(i % 2 === 0 ? [owner('a')] : [owner('a'), owner('b')])));
    expect(tally(titles)['Novo dono no projeto']).toBe(10);
  });

  it('uma volta por dia não é oscilação', async () => {
    const { titles } = await watchScript(rounds(5 * DAY, (i) => (Math.floor(i / DAY) % 2 === 0 ? open : closed)));
    expect(titles).not.toContain('Está abrindo e fechando');
    expect(tally(titles)).toMatchObject({ 'Novo: 1 falha crítica': 2, 'Corrigido: 1 falha crítica': 2 });
  });
});

describe('leitura incompleta', () => {
  it('do mesmo recurso, avisa no máximo uma vez por dia', async () => {
    const { titles } = await watchScript(rounds(2 * DAY + 1, (i) => (i % 2 === 0 ? closed : unread(closed, 'a'))));
    expect(titles).toEqual(['Vigia começou', 'Varredura incompleta', 'Varredura incompleta']);
  });

  it('de outro recurso, avisa na hora', async () => {
    const { titles } = await watchScript([closed, unread(closed, 'a'), closed, unread(closed, 'a', 'b')]);
    expect(titles).toEqual(['Vigia começou', 'Varredura incompleta', 'Varredura incompleta']);
  });

  it('que não passa, lembra uma vez por semana', async () => {
    const { titles } = await watchScript([closed, ...rounds(15 * DAY, () => unread(closed, 'a'))]);
    expect(titles).toEqual(['Vigia começou', 'Varredura incompleta', 'Varredura incompleta', 'Varredura incompleta']);
  });

  it('não segura a falha nova que chega junto', async () => {
    const { titles } = await watchScript([closed, unread(closed, 'a'), closed, unread(open, 'a')]);
    expect(titles.at(-1)).toBe('Novo: 1 falha crítica');
  });
});
