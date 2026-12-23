import type { AttackPath } from '@sentinela/core/browser';
import { describe, expect, it } from 'vitest';
import { columnSpan, drawRoute } from '../components/attack-map/route-shape';
import type { PathLayout, RouteStop } from '../lib/path-layout';
import { layoutPaths, nodeTowards } from '../lib/path-layout';
import { manyPaths, pathOf, PATHS } from './path-fixture';

const routesOf = (layout: PathLayout) => [...layout.routes.values()];
const nodeNamed = (layout: PathLayout, label: string) => layout.nodes.filter((node) => node.label === label);

/** Pares de linhas que trocam de lado entre uma coluna e a seguinte. */
function crossings(layout: PathLayout): number {
  const hops = routesOf(layout).flatMap((stops) =>
    stops.slice(1).map((stop, i) => ({ column: stop.column, from: stops[i]?.leave ?? 0, to: stop.enter })),
  );
  return hops.reduce(
    (total, a, i) => total + hops.slice(i + 1).filter((b) => a.column === b.column && (a.from - b.from) * (a.to - b.to) < 0).length,
    0,
  );
}

const cycle: readonly AttackPath[] = [
  pathOf('ida', ['internet', 'Internet'], ['instance', 'vm-a'], ['instance', 'vm-b'], ['database', 'banco']),
  pathOf('volta', ['internet', 'Internet'], ['instance', 'vm-b'], ['instance', 'vm-a'], ['project', 'projeto']),
  pathOf('parado', ['internet', 'Internet'], ['instance', 'vm-a'], ['instance', 'vm-a'], ['project', 'projeto']),
];

describe.each([
  ['6 caminhos', PATHS],
  ['40 caminhos', manyPaths(40)],
  ['caminhos em ciclo', cycle],
])('layout com %s', (_name, paths) => {
  const layout = layoutPaths(paths);

  it('põe a internet na primeira coluna e os alvos na última', () => {
    for (const stops of routesOf(layout)) {
      expect(stops[0]).toMatchObject({ column: 0, nodeId: 'internet|0|Internet' });
      expect(stops.at(-1)?.column).toBe(layout.columns);
    }
  });

  it('leva toda linha para a direita, uma coluna por vez', () => {
    for (const stops of routesOf(layout)) expect(stops.map((stop) => stop.column)).toEqual(stops.map((_, i) => i));
  });

  it('não sobrepõe cartões nem passa linha por cima deles', () => {
    for (const node of layout.nodes.filter(({ column }) => column > 0)) {
      const others = layout.nodes.filter(({ column, id }) => column === node.column && id !== node.id);
      const passing = routesOf(layout).flatMap((stops) => stops.filter((stop) => stop.column === node.column && stop.nodeId === null));
      for (const other of others) expect(Math.abs(other.y - node.y)).toBeGreaterThan(layout.card);
      for (const line of passing) expect(Math.abs(line.enter - node.y)).toBeGreaterThan(layout.card / 2);
    }
  });

  it('cabe na altura que informa', () => {
    for (const { y } of layout.nodes.filter(({ column }) => column > 0)) {
      expect(y).toBeGreaterThanOrEqual(layout.card / 2);
      expect(y).toBeLessThanOrEqual(layout.height - layout.card / 2);
    }
  });

  it('dá sempre o mesmo resultado', () => {
    expect(layoutPaths(paths)).toEqual(layout);
  });
});

describe('desenho do mapa', () => {
  it('aceita uma lista vazia', () => {
    expect(layoutPaths([])).toMatchObject({ columns: 1, nodes: [] });
  });

  it('desenha um caminho sozinho como uma linha reta', () => {
    const layout = layoutPaths(PATHS.slice(0, 1));
    const [stops = []] = routesOf(layout);
    expect(layout.nodes.map(({ column }) => column)).toEqual([0, 1, 2, 3, 4]);
    expect(new Set(stops.flatMap(({ enter, leave }) => [enter, leave]))).toEqual(new Set([layout.height / 2]));
  });

  it('junta num ponto só o recurso que aparece em vários caminhos', () => {
    expect(nodeNamed(layoutPaths(PATHS), 'vm-site')).toMatchObject([{ pathIds: ['p-tudo-projeto', 'p-ssh-projeto', 'p-tudo-backups'] }]);
  });

  it('separa recursos de tipos diferentes com o mesmo nome', () => {
    const paths = [
      pathOf('a', ['internet', 'Internet'], ['bucket', 'loja']),
      pathOf('b', ['internet', 'Internet'], ['database', 'loja']),
    ];
    expect(nodeNamed(layoutPaths(paths), 'loja')).toHaveLength(2);
  });

  it('não cruza linhas quando dá para evitar', () => {
    expect(crossings(layoutPaths(PATHS))).toBe(0);
  });

  it('deixa reta a linha que vai direto ao alvo', () => {
    const paths = [
      ...['a', 'b', 'c'].map((name) => pathOf(name, ['internet', 'Internet'], ['firewall', name], ['instance', 'vm'], ['identity', 'conta'], ['project', 'loja'])),
      pathOf('direto', ['internet', 'Internet'], ['bucket', 'fotos']),
    ];
    const [start, ...stops] = layoutPaths(paths).routes.get('direto') ?? [];
    expect(stops).toHaveLength(4);
    expect(new Set([start?.leave, ...stops.flatMap(({ enter, leave }) => [enter, leave])]).size).toBe(1);
  });

  it('põe o caminho mais grave na metade de cima', () => {
    const layout = layoutPaths(PATHS);
    expect(layout.routes.get('p-tudo-projeto')?.at(-1)?.enter).toBeLessThan(layout.height / 2);
  });
});

describe('interrupção da linha', () => {
  const stops: readonly RouteStop[] = layoutPaths(PATHS.slice(0, 1)).routes.get('p-tudo-projeto') ?? [];

  it('desenha a linha inteira enquanto o caminho está aberto', () => {
    const { whole, reached, beyond, gap } = drawRoute(stops, 4, null);
    expect(reached).toBe(whole);
    expect({ beyond, gap }).toEqual({ beyond: '', gap: [] });
  });

  it('abre um vão entre os dois cartões do trecho interrompido', () => {
    const { whole, reached, beyond, gap } = drawRoute(stops, 4, 1);
    const [before, after] = gap;
    expect(before?.[0]).toBeGreaterThan(columnSpan(1, 4).right);
    expect(after?.[0]).toBeGreaterThan(before?.[0] ?? Infinity);
    expect(after?.[0]).toBeLessThan(columnSpan(2, 4).left);
    expect(reached).not.toBe(whole);
    expect(beyond).toMatch(/^M/);
  });
});

describe('setas do teclado', () => {
  const { nodes } = layoutPaths(PATHS);
  const from = (label: string, key: string) => nodes[nodeTowards(nodes, nodes.findIndex((node) => node.label === label), key) ?? -1]?.label;

  it('anda entre colunas e dentro da coluna', () => {
    expect(from('Internet', 'ArrowRight')).toMatch(/^libera-/);
    expect(from('libera-tudo', 'ArrowRight')).toBe('vm-site');
    expect(from('vm-site', 'ArrowLeft')).toBe('libera-tudo');
    expect(from('libera-tudo', 'ArrowDown')).toBe('libera-ssh');
  });

  it('para na borda e ignora outras teclas', () => {
    expect(from('Internet', 'ArrowLeft')).toBeUndefined();
    expect(from('Internet', 'ArrowUp')).toBeUndefined();
    expect(from('Internet', 'a')).toBeUndefined();
  });
});
