// @vitest-environment jsdom
import { act, fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { groupFindings } from '../lib/groups';
import { bestPlan } from '../lib/plan';
import { findingOf, pathOf, scanOf } from './fixture';
import { button, installBrowserStandIns, list, press, renderPanel, score, titles } from './render-panel';

const BUCKETS = Array.from({ length: 60 }, (_, i) => findingOf('SEN-STO-002', `arquivos-${String(i).padStart(2, '0')}`));
const ssh = findingOf('SEN-NET-002', 'libera-ssh');
const backups = ['a', 'b'].map((name) => findingOf('SEN-SQL-003', name));
/** O plano leva o SSH e os dois backups; as sessenta baixas ficam num grupo só. */
const ALL = [ssh, ...backups, ...BUCKETS];
const HIDDEN = 'arquivos-55';

installBrowserStandIns();
beforeEach(() => renderPanel([scanOf('x', '2026-11-16T12:00:00.000Z', ALL, [pathOf('p', 'alta', [ssh])])]));

const all = () => within(list()).getByRole<HTMLInputElement>('checkbox', { name: /^Simular a correção dos \d+ recursos/ });
function group(): HTMLElement {
  const row = all().closest('li');
  if (row === null) throw new Error('grupo fora da lista');
  return row;
}
function summary(): HTMLElement {
  const line = group().querySelector('summary');
  if (line === null) throw new Error('grupo sem linha');
  return line;
}
const rows = () => within(list()).queryAllByRole('heading', { level: 4 }).filter((heading) => heading.className === 'finding-name').map((heading) => heading.textContent?.trim());
const one = (name: string) => within(group()).getByRole('checkbox', { name: new RegExp(`, ${name}$`) });

describe('achados iguais', () => {
  it('viram uma linha, e os do plano ficam soltos no topo', () => {
    expect(titles()).toHaveLength(4);
    expect(titles()[0]).toContain(ssh.title);
    expect(group().textContent).toContain('60 recursos');
    expect(group().textContent).toContain('−60 pts');
    expect(within(list()).getByText('63 achados')).toBeTruthy();
    expect(rows()).toEqual([]);
  });

  it('simular o grupo inteiro e desfazer dá a conta certa', () => {
    const before = score();
    expect(before).toBe(100 - 10 - 8 - 60);
    fireEvent.click(all());
    expect(score()).toBe(before + 60);
    expect(all().checked).toBe(true);
    expect(group().textContent).toContain('+60 pts');
    fireEvent.click(all());
    expect(score()).toBe(before);
  });

  it('simular um item deixa o grupo pela metade; marcar o grupo completa, sem contar duas vezes', () => {
    const before = score();
    fireEvent.click(summary());
    fireEvent.click(one('arquivos-03'));
    expect(score()).toBe(before + 1);
    expect(all().indeterminate).toBe(true);
    expect(group().textContent).toContain('−59 pts');
    expect(group().textContent).toContain('1 corrigido na simulação');
    fireEvent.click(all());
    expect(score()).toBe(before + 60);
    expect(all().indeterminate).toBe(false);
  });

  it('abre em uma linha por recurso, e "mostrar mais" leva o foco à primeira nova', () => {
    fireEvent.click(summary());
    expect(rows()).toHaveLength(40);
    expect(rows()[0]).toBe('arquivos-00');
    press('Mostrar mais 20, de 20 que faltam');
    expect(rows()).toHaveLength(60);
    expect(document.activeElement?.textContent).toContain('arquivos-40');
    fireEvent.click(summary());
    expect(rows()).toEqual([]);
  });

  it('a busca abre o grupo, e a pessoa ainda pode fechá-lo', () => {
    const search = (text: string) => fireEvent.change(within(list()).getByRole('searchbox'), { target: { value: text } });
    search('arquivos-5');
    expect(within(list()).getByText('10 de 63 achados')).toBeTruthy();
    expect(rows()).toHaveLength(10);
    fireEvent.click(summary());
    expect(rows()).toHaveLength(0);
    search(HIDDEN);
    // Um só já não é grupo: volta a ser uma linha comum, com o título.
    expect(titles()).toEqual([expect.stringContaining(HIDDEN)]);
  });

  it('chegar a um achado pela paleta abre o grupo, mesmo além das primeiras linhas, e põe o foco nele', () => {
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const field = screen.getByRole('combobox', { name: 'Buscar ação, achado ou data' });
    fireEvent.change(field, { target: { value: HIDDEN } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(rows()).toContain(HIDDEN);
    expect(document.activeElement?.textContent).toContain(HIDDEN);
    expect(document.activeElement?.closest('details')?.open).toBe(true);
  });

  it('abrir o grupo não tira o foco da linha dele', () => {
    act(() => summary().focus());
    fireEvent.click(summary());
    expect(summary().closest('details')?.open).toBe(true);
    expect(document.activeElement).toBe(summary());
  });
});

describe('quando juntar', () => {
  it('só a partir de três, da mesma regra e da mesma gravidade', () => {
    const owners = ['a', 'b', 'c'].map((name) => findingOf('SEN-IAM-002', name));
    const lower = owners.map((finding, i) => (i === 0 ? { ...finding, severity: 'baixa' as const } : finding));
    expect(groupFindings(backups, []).map((entry) => entry.group)).toEqual([undefined, undefined]);
    expect(groupFindings(owners, [])).toMatchObject([{ group: { findings: owners } }]);
    expect(groupFindings(lower, [])).toHaveLength(3);
  });

  it('nenhum achado some nem se repete', () => {
    const plan = bestPlan(ALL, []).map((step) => step.finding.id);
    const flat = groupFindings(ALL, plan).flatMap((entry) => (entry.group === undefined ? [entry.finding] : entry.group.findings));
    expect(flat.map((finding) => finding.id).sort()).toEqual(ALL.map((finding) => finding.id).sort());
  });
});

it('a matriz do celular começa fechada e diz quantas regras acusaram', () => {
  const toggle = button(/^O que foi verificado/);
  expect(toggle.textContent).toMatch(/\d+ regras, 3 com achado$/);
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
});
