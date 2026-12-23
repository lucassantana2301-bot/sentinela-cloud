import type { AttackPath } from '@sentinela/core/browser';
import { describe, expect, it } from 'vitest';
import { buildDemoHistory } from '../lib/demo-history';
import { sceneGraph, sceneState } from '../lib/scene-graph';
import { bestPlan } from '../lib/plan';
import { MAX_PATHS, MAX_POINTS, scenePaths, worstPaths } from '../lib/worst-paths';

const [worst] = await buildDemoHistory();
if (worst === undefined) throw new Error('a demonstração não tem varreduras');
const paths = scenePaths(worst.attackPaths);
const graph = sceneGraph(paths);
const findings = new Map(worst.findings.map((finding) => [finding.id, finding]));
const stateWith = (ids: Iterable<string>, activeFindingId: string | null = null) => sceneState(graph, paths, { fixedIds: new Set(ids), findings, activeFindingId });
const nodeOf = (label: string) => {
  const node = graph.nodes.find((item) => item.label === label);
  if (node === undefined) throw new Error(`ponto fora da cena: ${label}`);
  return node;
};

/** Um caminho com `size` pontos só dele, além da internet. */
const chain = (id: string, size: number, severity: AttackPath['severity'] = 'alta'): AttackPath => {
  const [model] = worst.attackPaths;
  if (model === undefined) throw new Error('a demonstração não tem caminhos');
  const steps = Array.from({ length: size }, (_, i) => ({ kind: 'instance' as const, label: `${id}-${i}`, detail: '' }));
  return { ...model, id, severity, steps: [{ kind: 'internet', label: 'Internet', detail: '' }, ...steps] };
};

describe('cena 3D: onde cada ponto fica', () => {
  it('cada recurso aparece uma vez, e toda ligação une dois pontos que existem', () => {
    const labels = new Set(paths.flatMap(({ steps }) => steps.map(({ kind, label }) => `${kind}|${label}`)));
    expect(graph.nodes).toHaveLength(labels.size);
    const ids = new Set(graph.nodes.map(({ id }) => id));
    for (const { from, to } of graph.edges) expect(ids.has(from) && ids.has(to)).toBe(true);
  });

  it('a internet fica numa ponta, o projeto na outra, e o alvo direto sai da fila das máquinas', () => {
    const along = graph.nodes.map((node) => node.along);
    expect(graph.nodes.find(({ kind }) => kind === 'internet')?.along).toBe(Math.min(...along));
    expect(nodeOf('loja-exemplo-demo').along).toBe(Math.max(...along));
    const [vm, photos] = [nodeOf('vm-site'), nodeOf('loja-exemplo-fotos')];
    expect(Math.abs(photos.across - vm.across)).toBeGreaterThan(8);
  });

  it('uma coluna cheia encolhe em vez de sair do chão', () => {
    const crowd = sceneGraph(Array.from({ length: MAX_PATHS }, (_, i) => chain(`c${i}`, 2)));
    for (const { across, scale } of crowd.nodes) {
      expect(Math.abs(across)).toBeLessThanOrEqual(17);
      expect(scale).toBeLessThanOrEqual(1);
    }
    expect(new Set(crowd.nodes.map(({ along, across }) => `${along}|${across}`)).size).toBe(crowd.nodes.length);
  });
});

describe('cena 3D: o que a simulação muda', () => {
  it('sem correção, tudo está aberto e quem ataca chega a todos os pontos', () => {
    const { edges, reached } = stateWith([]);
    expect([...edges.values()].every(({ status, isDimmed }) => status === 'open' && !isDimmed)).toBe(true);
    expect(reached.size).toBe(graph.nodes.length);
  });

  it('com tudo corrigido, toda rota tem um corte e nenhum alvo é alcançado', () => {
    const { edges, reached } = stateWith(findings.keys());
    for (const route of graph.routes.values()) {
      const statuses = route.slice(1).map((id, i) => edges.get(`${route[i]}>${id}`)?.status);
      expect(statuses).toContain('cut');
      expect(reached.has(route.at(-1) ?? '')).toBe(false);
    }
  });

  it('com o melhor plano, o projeto e as fotos saem do alcance, como na lista', () => {
    const { reached } = stateWith(bestPlan(worst.findings, worst.attackPaths).map(({ finding }) => finding.id));
    expect(reached.has(nodeOf('loja-exemplo-demo').id)).toBe(false);
    expect(reached.has(nodeOf('loja-exemplo-fotos').id)).toBe(false);
  });

  it('um achado em foco apaga só os caminhos que não dependem dele', () => {
    const bucket = worst.findings.find(({ ruleId }) => ruleId === 'SEN-STO-001');
    const { edges } = stateWith([], bucket?.id);
    const lit = graph.edges.filter(({ id }) => edges.get(id)?.isDimmed === false);
    expect(lit.map(({ to }) => to)).toEqual([nodeOf('loja-exemplo-fotos').id]);
  });
});

describe('quantos caminhos cabem', () => {
  const many = Array.from({ length: 500 }, (_, i) => chain(`p${i}`, 11, i === 499 ? 'critica' : 'baixa'));

  it('ficam os mais graves, cada um uma vez', () => {
    const { all, shown } = worstPaths([...many, ...many]);
    expect(all).toHaveLength(500);
    expect(shown).toHaveLength(MAX_PATHS);
    expect(shown[0]?.id).toBe('p499');
  });

  it('a cena nunca passa do limite de pontos, e o pior caminho sempre entra', () => {
    const shown = scenePaths(many);
    expect(shown[0]?.id).toBe('p499');
    expect(sceneGraph(shown).nodes.length).toBeLessThanOrEqual(MAX_POINTS);
    expect(scenePaths([chain('sozinho', 40)])).toHaveLength(1);
    expect(scenePaths(worst.attackPaths)).toHaveLength(worst.attackPaths.length);
  });
});
