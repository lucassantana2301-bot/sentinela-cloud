// @vitest-environment jsdom
import { fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { backup, bucket, installBrowserStandIns, list, press, renderPanel, rowOf, score, titles } from './render-panel';

installBrowserStandIns();
beforeEach(() => renderPanel());

const palette = () => screen.queryByRole('dialog', { name: 'Buscar ou agir' });
const field = () => screen.getByRole('combobox', { name: 'Buscar ação, achado ou data' });
const open = () => void fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
const key = (name: string) => void fireEvent.keyDown(field(), { key: name });
const type = (text: string) => void fireEvent.change(field(), { target: { value: text } });
const options = () => within(screen.getByRole('listbox', { name: 'Resultados' })).queryAllByRole('option');
const active = () => document.getElementById(field().getAttribute('aria-activedescendant') ?? '')?.textContent;

describe('paleta de comandos', () => {
  it('abre com Ctrl K ou ⌘ K e também pelos botões', () => {
    expect(palette()).toBeNull();
    open();
    expect(palette()).toBeTruthy();
    press('Fechar');
    expect(palette()).toBeNull();
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    expect(palette()).toBeTruthy();
    const openers = screen.getAllByRole('button', { name: 'Buscar ou agir' });
    expect(openers).toHaveLength(2);
    for (const opener of openers) {
      press('Fechar');
      fireEvent.click(opener);
      expect(palette()).toBeTruthy();
    }
  });

  it('anda com as setas, dá a volta na lista e executa com Enter', () => {
    open();
    expect(active()).toContain('Simular o melhor plano');
    key('ArrowDown');
    expect(active()).toContain('Rever a evolução');
    key('ArrowUp');
    key('ArrowUp');
    expect(active()).toContain('2 de novembro');
    key('ArrowDown');
    key('Enter');
    expect(palette()).toBeNull();
    expect(score()).toBe(91);
  });

  it('busca sem acento e volta para o primeiro resultado a cada letra', () => {
    open();
    key('ArrowDown');
    type('varredura demonstracao');
    expect(active()).toBeUndefined();
    type('evolucao');
    expect(screen.getByText('2 resultados.').getAttribute('role')).toBe('status');
    expect(active()).toContain('Rever a evolução');
  });

  it('sem resultado, avisa e não executa nada', () => {
    open();
    type('xyz');
    expect(screen.getByText('Nada encontrado para “xyz”.')).toBeTruthy();
    key('Enter');
    expect(palette()).toBeTruthy();
    expect(score()).toBe(57);
  });

  it('leva até um achado que o filtro escondia, aberto e com o foco nele', () => {
    fireEvent.click(within(list()).getByRole('button', { name: /^Crítica/ }));
    expect(titles()).toHaveLength(1);
    open();
    type('backup');
    key('Enter');
    const row = rowOf(backup.title);
    expect(row.querySelector('details')?.open).toBe(true);
    expect(document.activeElement).toBe(row.querySelector('summary'));
    expect(titles()).toHaveLength(6);
  });

  it('abre uma varredura antiga e só oferece desfazer quando há simulação', () => {
    open();
    type('desfazer');
    expect(options()).toEqual([]);
    type('9 de novembro');
    key('Enter');
    expect(score()).toBe(47);

    open();
    type(bucket.title);
    expect(options()).toHaveLength(1);
  });
});
