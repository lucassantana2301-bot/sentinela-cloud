// @vitest-environment jsdom
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backup, boot, bucket, button, identity, installBrowserStandIns, list, press, publicIp, renderPanel, rowOf, ssh, titles } from './render-panel';

installBrowserStandIns();
beforeEach(() => renderPanel());

const count = () => within(list()).getByText(/^\d+( de \d+)? achados?$/).textContent;
const search = (text: string) => fireEvent.change(within(list()).getByRole('searchbox', { name: 'Buscar nos achados' }), { target: { value: text } });
const choose = (label: string, option: string) => {
  const field = within(list()).getByRole('combobox', { name: label });
  fireEvent.change(field, { target: { value: within(field).getByRole<HTMLOptionElement>('option', { name: option }).value } });
};
const shown = () => titles().map((title) => [bucket, ssh, identity, publicIp, backup, boot].find((f) => title?.startsWith(f.title))?.ruleId);

describe('filtros', () => {
  it('combina gravidade, categoria, nível e busca, sempre com a contagem à vista', () => {
    expect(count()).toBe('6 achados');

    fireEvent.click(within(list()).getByRole('button', { name: /^Média/ }));
    expect(shown()).toEqual([identity.ruleId, publicIp.ruleId, backup.ruleId]);
    expect(count()).toBe('3 de 6 achados');

    choose('Categoria', 'Rede');
    expect(shown()).toEqual([publicIp.ruleId]);

    press('Limpar filtros');
    expect(count()).toBe('6 achados');
    expect(document.activeElement).toBe(within(list()).getByRole('searchbox'));

    choose('Nível', 'Avançado');
    expect(shown()).toEqual([identity.ruleId, boot.ruleId]);

    press('Limpar filtros');
    search('maquina publico');
    expect(shown()).toEqual([publicIp.ruleId]);
  });

  it('lista vazia por causa do filtro não diz que está seguro', () => {
    search('não existe');
    expect(titles()).toEqual([]);
    expect(within(list()).getByText(/Isso não quer dizer que essa parte está segura/)).toBeTruthy();
  });

  it('mostra categoria e nível em cada achado', () => {
    expect(within(rowOf(ssh.title)).getByText('Rede, básico')).toBeTruthy();
    expect(within(rowOf(identity.title)).getByText('Máquinas, avançado')).toBeTruthy();
  });
});

describe('matriz de cobertura', () => {
  it('a célula filtra a lista; tocar de novo desfaz', () => {
    const cell = button(/^Rede, Básico: 2 de 3 com problema/);
    fireEvent.click(cell);
    expect(shown()).toEqual([ssh.ruleId, publicIp.ruleId]);
    expect(cell.getAttribute('aria-pressed')).toBe('true');
    expect(within(list()).getByRole<HTMLSelectElement>('combobox', { name: 'Categoria' }).selectedOptions[0]?.textContent).toBe('Rede');

    // No celular a lista fica abaixo da matriz: o atalho mostra que algo mudou e leva até ela.
    expect(screen.getByRole('link', { name: 'Ver 2 achados na lista' }).getAttribute('href')).toBe('#lista');

    fireEvent.click(cell);
    expect(count()).toBe('6 achados');
    expect(screen.queryByRole('link', { name: /na lista$/ })).toBeNull();
  });

  it('o nome lido contém o texto que está escrito, para quem comanda por voz', () => {
    const plain = (text: string | null) => (text ?? '').replaceAll('\u00AD', '').trim();
    const named = screen.getAllByRole('button').filter((item) => item.hasAttribute('aria-label') && plain(item.textContent) !== '');
    expect(named.length).toBeGreaterThan(20);
    for (const item of named) expect(item.getAttribute('aria-label')).toContain(plain(item.textContent));
  });

  it('o nome da linha filtra a categoria inteira, sem perder a gravidade escolhida', () => {
    fireEvent.click(within(list()).getByRole('button', { name: /^Alta/ }));
    press('Rede');
    expect(shown()).toEqual([ssh.ruleId]);
  });

  it('apontar para um achado acende a célula da regra dele, e apontar para a célula acende o achado', () => {
    const row = rowOf(identity.title);
    const cell = button(/^Máquinas, Avançado/);

    fireEvent.pointerEnter(row);
    expect(cell.dataset['lit']).toBe('true');
    fireEvent.pointerLeave(row);
    expect(cell.dataset['lit']).toBe('false');

    fireEvent.focus(cell);
    expect(row.dataset['lit']).toBe('true');
  });
});

describe('copiar a correção', () => {
  const setClipboard = (writeText: (text: string) => Promise<void>) => vi.stubGlobal('navigator', { clipboard: { writeText } });
  const copyFix = () => act(async () => void fireEvent.click(within(rowOf(bucket.title)).getByRole('button', { name: 'Copiar a correção' })));
  afterEach(() => vi.unstubAllGlobals());

  it('copia o passo a passo em texto e confirma', async () => {
    const write = vi.fn<(text: string) => Promise<void>>().mockResolvedValue();
    setClipboard(write);
    await copyFix();
    const [text] = write.mock.calls[0] ?? [];
    expect(text).toContain(`[Crítica] ${bucket.title}`);
    expect(text).toContain(`Como corrigir: ${bucket.remediation}`);
    expect(screen.getByText('Copiado')).toBeTruthy();
  });

  it('avisa quando o navegador não deixa copiar', async () => {
    setClipboard(() => Promise.reject(new Error('negado')));
    await copyFix();
    expect(screen.getByText('Não deu para copiar. Selecione o texto.')).toBeTruthy();
  });
});
