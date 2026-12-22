// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Dashboard } from '../components/dashboard';
import { buildDemoHistory } from '../lib/demo-history';

const demo = await buildDemoHistory();
const score = () => screen.getByRole('heading', { level: 1 }).textContent;
const items = () => within(screen.getByRole('region', { name: 'O que corrigir primeiro' })).getAllByRole('listitem');
const upload = (...files: File[]) => fireEvent.change(screen.getByLabelText('Arquivos de varredura'), { target: { files } });

beforeEach(() => {
  render(<Dashboard demo={demo} />);
});
afterEach(cleanup);

it('abre na varredura mais recente e troca pela coluna escolhida', () => {
  const latest = score();
  fireEvent.click(screen.getByRole('button', { name: /23 de novembro/ }));
  expect(score()).not.toBe(latest);
  expect(items()).toHaveLength(demo[0]?.findings.length ?? 0);
});

it('filtra por gravidade', () => {
  fireEvent.click(screen.getByRole('button', { name: /^Alta/ }));
  expect(items()).toHaveLength(demo.at(-1)?.findings.filter((f) => f.severity === 'alta').length ?? 0);
});

it('mostra a varredura da pessoa e volta à demonstração', async () => {
  const own = { ...demo[0], scanId: 'x', inventory: { ...demo[0]?.inventory, scope: 'projects/meu-projeto' }, findings: [] };
  upload(new File([JSON.stringify(own)], 'minha.json'));
  expect(await screen.findByText('meu-projeto')).toBeTruthy();
  expect(score()).toContain('100');
  fireEvent.click(screen.getByRole('button', { name: 'Voltar à demonstração' }));
  expect(score()).toContain('loja-exemplo-demo');
});

it('explica o erro e mantém o painel quando o arquivo é inválido', async () => {
  const before = score();
  upload(new File(['oi'], 'foto.json'));
  expect((await screen.findByRole('alert')).textContent).toContain('foto.json não é um JSON válido');
  expect(score()).toBe(before);
});
