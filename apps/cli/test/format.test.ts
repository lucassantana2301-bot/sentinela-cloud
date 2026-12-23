import { describe, expect, it } from 'vitest';
import type { AttackPath } from '@sentinela/core';
import { formatReport } from '../src/format.js';
import { escapeUnsafe, safeIo } from '../src/terminal.js';
import { finding, path, scanOf } from './support.js';

const chain: AttackPath = {
  ...path('p', ['a', 'b', 'achado-que-nao-existe']),
  title: 'Da internet ao controle do projeto inteiro, passando pela máquina do site e pela conta padrão dela',
  impact: 'Quem percorre o caminho consegue ler, alterar e apagar tudo no projeto, inclusive os dados dos clientes.',
  steps: [
    { kind: 'internet', label: 'internet', detail: 'Qualquer pessoa alcança a porta de administração.' },
    { kind: 'instance', label: 'vm-site', detail: 'Quem entra na máquina passa a usar a identidade dela para falar com a nuvem.' },
    { kind: 'project', label: 'loja', detail: 'Controle amplo.' },
  ],
};

describe('relatório em texto', () => {
  const report = formatReport(scanOf([finding('a', 'alta'), finding('b', 'media')], [chain]));

  it('mostra os caminhos de ataque antes dos achados, com as etapas em ordem', () => {
    const positions = ['CAMINHOS DE ATAQUE', '1. Internet', '2. Máquina vm-site', '3. Projeto loja', 'Impacto:', 'ACHADOS'].map((text) => report.indexOf(text));
    expect(positions).not.toContain(-1);
    expect(positions).toEqual([...positions].sort((x, y) => x - y));
  });

  it('diz quais achados interrompem o caminho, sem inventar os que não conhece', () => {
    expect(report).toContain('- título a (SEN-NET-002) em recurso-a');
    expect(report).toContain('- título b (SEN-LOG-001) em recurso-b');
    expect(report).not.toContain('achado-que-nao-existe');
  });

  it('cabe em 80 colunas', () => {
    expect(report.split('\n').filter((line) => line.length > 80)).toEqual([]);
  });

  it('mostra o nível de cada regra e a pontuação', () => {
    expect(report).toContain('Nível básico · NIST AC-3 · LGPD Art. 46');
    expect(report).toContain('Nível intermediário · NIST');
    expect(report).toContain('Pontuação: 86 de 100 · Caminhos de ataque: 1');
  });

  it('não abre seção vazia', () => {
    const clean = formatReport(scanOf([]));
    expect(clean).toContain('Nenhum achado nas regras verificadas.');
    expect(clean).not.toMatch(/CAMINHOS DE ATAQUE|ACHADOS/);
  });
});

it('sem ter lido tudo, não diz que está limpo', () => {
  const empty = scanOf([]);
  const report = formatReport({ ...empty, inventory: { ...empty.inventory, unread: [{ id: 'x', name: 'x', part: 'resource' }] } });
  expect(report).toContain('Nenhum achado no que foi lido.');
  expect(report).toContain('Varredura incompleta: 1 recurso sem verificação.');
});

it('não promete fechar o caminho quando sobra um trecho, e junta o que só resolve junto', () => {
  const linked: AttackPath = { ...chain, brokenBy: ['a'], brokenByTogether: [['a', 'b'], ['a', 'x']], shorter: path('q') };
  const report = formatReport(scanOf([finding('a', 'alta'), finding('b', 'media')], [linked]));
  expect(report).toContain('Corrigir qualquer um destes fecha ou encurta o caminho:');
  expect(report.match(/Corrigir todos estes, juntos/g)).toHaveLength(1);
});

it('nem a tela nem o JSON recebem caractere de controle ou invisível, e o valor do JSON não muda', () => {
  const evil = 'a\u001b[2J\u009b31m\u202eb\u200bc\u2028d';
  let shown = '';
  const io = safeIo({ out: (text) => (shown += text), err: (text) => (shown += text) });
  io.out(`${evil}\n`);
  io.err(evil);
  expect(shown).toBe('a[2J31mbcd\na[2J31mbcd');
  const json = escapeUnsafe(JSON.stringify({ evil }));
  expect(json).not.toMatch(/[\p{Cc}\p{Cf}\u2028]/u);
  expect(JSON.parse(json)).toEqual({ evil });
});

it('remove sequências de controle do terminal vindas da nuvem', () => {
  const evil = 'nome\u001b[2J\u009b31m\n[CRÍTICA] linha forjada';
  const report = formatReport(
    scanOf(
      [finding('a', 'alta', { detail: evil, resource: { provider: 'gcp', kind: 'bucket', id: 'b', name: evil, location: evil } })],
      [{ ...chain, title: evil, impact: evil, steps: chain.steps.map((step) => ({ ...step, label: evil, detail: evil })) }],
    ),
  );
  expect(report).not.toContain('\u001b');
  expect(report).not.toContain('\u009b');
  expect(report).not.toMatch(/^\[CRÍTICA\] linha forjada/m);
});
