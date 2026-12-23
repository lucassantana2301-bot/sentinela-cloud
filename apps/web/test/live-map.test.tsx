// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SceneOptions } from '../components/scene/attack-scene';
import type { SceneGraph, SceneState } from '../lib/scene-graph';
import { bucket, button, installBrowserStandIns, mark, press, renderPanel, SCANS, score } from './render-panel';

const scene = vi.hoisted(() => ({ show: vi.fn(), update: vi.fn(), dispose: vi.fn() }));
const start = vi.hoisted(() => vi.fn());
vi.mock('../lib/use-webgl', () => ({ useWebGl: () => true }));
vi.mock('../components/scene/attack-scene', () => ({ startAttackScene: start }));

installBrowserStandIns();
const open = async () => {
  renderPanel();
  await waitFor(() => expect(scene.show).toHaveBeenCalled());
};
beforeEach(() => {
  vi.clearAllMocks();
  start.mockResolvedValue(scene);
});

const points = () => screen.queryByRole('group', { name: /^Pontos do mapa/ });
const names = () => within(points() ?? document.body).getAllByRole('button').map((item) => item.textContent);
const drawn = () => scene.show.mock.lastCall?.[0] as SceneGraph;
const state = () => scene.update.mock.lastCall?.[0] as SceneState;

describe('mapa em 3D', () => {
  it('a cena recebe a varredura, a simulação e a data do painel', async () => {
    await open();
    expect(drawn().routes.size).toBe(2);
    const before = state().reached.size;

    mark(bucket.title);
    expect(state().reached.size).toBeLessThan(before);

    scene.show.mockClear();
    press(/^09\/11 47/);
    expect(score()).toBe(47);
    expect(scene.show).toHaveBeenCalledOnce();
    expect(state().reached.size).toBe(before);
    expect(start).toHaveBeenCalledOnce();
  });

  it('cada ponto existe em texto, e as setas andam entre eles com uma parada de Tab só', async () => {
    await open();
    expect(names()).toHaveLength(drawn().nodes.length);
    expect(names()[0]).toMatch(/^Internet, em 2 caminhos/);
    const [first, second] = within(points() ?? document.body).getAllByRole('button');
    act(() => first?.focus());
    fireEvent.keyDown(first ?? document.body, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(second);
    expect(within(points() ?? document.body).getAllByRole('button').filter(({ tabIndex }) => tabIndex === 0)).toEqual([second]);
  });

  it('um ponto aberto explica o que é, fecha com Esc e devolve o foco', async () => {
    await open();
    const [, point] = within(points() ?? document.body).getAllByRole('button');
    fireEvent.click(point ?? document.body);
    const card = screen.getByRole('dialog');
    expect(document.activeElement).toBe(within(card).getByRole('button', { name: 'Fechar' }));
    fireEvent.keyDown(card, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(point);
  });

  it('o ponto que a simulação protege diz isso em texto, não só na cor', async () => {
    await open();
    mark(bucket.title);
    expect(names().some((name) => name?.includes('nenhum caminho aberto chega aqui'))).toBe(true);
  });

  it('com o 3D na tela o desenho em 2D não se repete, mas a lista de caminhos continua', async () => {
    await open();
    const paths = () => within(screen.getByRole('region', { name: 'Caminhos de ataque' }));
    expect(paths().queryByRole('group', { name: 'Mapa dos caminhos' })).toBeNull();
    expect(paths().getByText('2 caminhos abertos.')).toBeTruthy();

    press(/^Ver em 2D/);
    expect(paths().getByRole('group', { name: 'Mapa dos caminhos' })).toBeTruthy();
    expect(points()).toBeNull();
    expect(scene.dispose).toHaveBeenCalledOnce();

    press(/^Ver em 3D/);
    await waitFor(() => expect(points()).not.toBeNull());
  });

  it.each([
    ['não consegue começar', () => start.mockRejectedValue(new Error('sem placa de vídeo'))],
    ['desiste no meio', () => start.mockImplementation((options: SceneOptions) => (queueMicrotask(options.onFail), Promise.resolve(scene)))],
  ])('se a placa de vídeo %s, entra o 2D, sem botão para tentar de novo', async (_name, prepare) => {
    prepare();
    renderPanel();
    expect(await screen.findByRole('group', { name: 'Mapa dos caminhos' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Ver em/ })).toBeNull();
    expect(score()).toBe(57);
  });
});

describe('o que o mapa deixa de fora', () => {
  it('diz quantos caminhos mostra quando nem todos cabem', async () => {
    const [scan] = SCANS;
    if (scan === undefined) throw new Error('sem varredura');
    const [path] = scan.attackPaths;
    if (path === undefined) throw new Error('sem caminho');
    renderPanel([{ ...scan, attackPaths: Array.from({ length: 30 }, (_, i) => ({ ...path, id: `p${i}` })) }]);
    await waitFor(() => expect(scene.show).toHaveBeenCalled());
    expect(screen.getByText('No mapa, só os mais graves: 8 de 30 caminhos.')).toBeTruthy();
    expect(button('Simular o melhor plano')).toBeTruthy();
  });
});

describe('sem nenhum caminho', () => {
  it('desenha o projeto intacto, mas não num arquivo antigo, que nunca procurou caminhos', async () => {
    const [scan] = SCANS;
    if (scan === undefined) throw new Error('sem varredura');
    renderPanel([{ ...scan, attackPaths: [] }]);
    await waitFor(() => expect(scene.show).toHaveBeenLastCalledWith(expect.anything(), true));
    renderPanel([{ ...scan, attackPaths: [], fromVersion1: true }]);
    await waitFor(() => expect(scene.show).toHaveBeenLastCalledWith(expect.anything(), false));
  });
});
