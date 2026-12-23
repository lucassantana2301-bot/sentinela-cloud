// @vitest-environment jsdom
import { fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PanelScan } from '../lib/scan-file';
import { asFile, asVersion1, pathOf, scanOf } from './fixture';
import { backup, bucket, button, installBrowserStandIns, mark, press, renderPanel, SCANS, score, titles } from './render-panel';

installBrowserStandIns();
beforeEach(() => renderPanel());

const upload = (name: string, ...contents: readonly unknown[]) => {
  const files = contents.map((content) => new File([typeof content === 'string' ? content : JSON.stringify(content)], name));
  fireEvent.change(screen.getByLabelText('Arquivos de varredura'), { target: { files } });
};
const project = () => screen.getByRole('heading', { level: 1 }).textContent?.split(':')[0];
const own = (change: Partial<PanelScan> = {}) => {
  const scan = scanOf('x', '2026-10-02T12:00:00.000Z', [bucket, backup]);
  return { ...asFile(scan), inventory: { ...scan.inventory, scope: 'projects/meu-projeto' }, ...change };
};

describe('varreduras', () => {
  it('abre na mais recente e troca pela coluna escolhida', () => {
    expect(score()).toBe(57);
    press(/^2 de novembro/);
    expect(score()).toBe(27);
    expect(titles()).toHaveLength(SCANS[0]?.findings.length ?? 0);
  });

  it('conta o que mudou desde a anterior', () => {
    const evolution = within(screen.getByRole('region', { name: 'Evolução' }));
    expect(evolution.getByText('Desde a varredura anterior: 1 corrigido.')).toBeTruthy();
    press(/^2 de novembro/);
    expect(evolution.getByText('É a primeira varredura do histórico.')).toBeTruthy();
  });
});

describe('arquivo da pessoa', () => {
  it('mostra a varredura dela, sem marcas da simulação anterior, e volta à demonstração', async () => {
    mark(bucket.title);
    upload('minha.json', own({ findings: [] }));
    expect(await screen.findByText('meu-projeto')).toBeTruthy();
    expect(score()).toBe(100);
    expect(within(screen.getByRole('region', { name: 'Nada a corrigir agora' })).getByText(/Isso vale para o que o scanner verifica, não para tudo\. Varra de novo/)).toBeTruthy();
    expect(screen.queryByText('Simular o melhor plano')).toBeNull();

    press('Voltar à demonstração');
    expect(project()).toBe('projeto-teste');
    expect(score()).toBe(57);
    // O botão usado some: sem destino, o foco do teclado cairia no começo do nada.
    expect(document.activeElement).toBe(button(/^Abrir/));
  });

  it('sem achados, mas com leitura incompleta, o título não diz que está tudo certo', async () => {
    const scan = own({ findings: [] });
    upload('parcial.json', { ...scan, inventory: { ...scan.inventory, warnings: ['Bancos de dados: sem permissão'] } });
    const section = await screen.findByRole('region', { name: 'Verificação incompleta' });
    expect(within(section).getByRole('heading', { level: 2 }).textContent).toContain('Nenhum achado no que foi lido.');
    expect(screen.queryByText('Nada a corrigir agora')).toBeNull();
  });

  it('explica o erro e mantém o painel quando o arquivo é inválido', async () => {
    upload('foto.json', 'oi');
    expect((await screen.findByRole('alert')).textContent).toContain('foto.json não é um JSON válido');
    expect(project()).toBe('projeto-teste');
    press('Fechar');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('arquivo da versão 1: não afirma que não há caminho de ataque', async () => {
    upload('antiga.json', asVersion1(own()));
    expect(await screen.findByText(/versão anterior do Sentinela, que não calculava caminhos de ataque/)).toBeTruthy();
    expect(screen.queryByText(/Nenhum caminho/)).toBeNull();
    press('Simular o melhor plano');
    expect(score()).toBe(100);
  });

  it('arquivo sem versão: a lista vazia de caminhos não vira "nenhum caminho", e o caminho que ele traz continua à vista', async () => {
    const old = { ...own({ findings: [] }), formatVersion: undefined };
    upload('antiga.json', old);
    expect(await screen.findByText(/que não calculava caminhos de ataque/)).toBeTruthy();
    expect(screen.getByText('Verificação parcial.')).toBeTruthy();
    press('Voltar à demonstração');
    upload('com-caminho.json', { ...old, findings: [bucket], attackPaths: [pathOf('p', 'critica', [bucket])] });
    expect(await screen.findByText('1 caminho aberto.')).toBeTruthy();
  });

  it('num histórico que mistura versões, a tabela separa "não calculado" de zero', async () => {
    const newer = asFile(scanOf('y', '2026-10-09T12:00:00.000Z', [backup]));
    upload('historico.json', asVersion1(own()), { ...newer, inventory: { ...newer.inventory, scope: 'projects/meu-projeto' } });
    await screen.findByText('meu-projeto');
    const table = within(screen.getByRole('region', { name: 'Tabela de varreduras' }));
    const paths = table.getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell').at(-1)?.textContent);
    expect(paths).toEqual(['não calculado', '0']);
  });

  it('com uma varredura só, não há o que comparar nem rever', async () => {
    upload('minha.json', own());
    expect(await screen.findByText(/É a única varredura aberta/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Rever a evolução' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Tabela de varreduras' })).toBeNull();
  });

  it('recusa um arquivo com regra que o painel não conhece, diz o que fazer e mantém a tela', async () => {
    mark(bucket.title);
    upload('futura.json', own({ findings: [{ ...bucket, ruleId: 'SEN-NOVA-999', title: 'Regra de amanhã' }] }));
    expect((await screen.findByRole('alert')).textContent).toContain('futura.json traz uma regra que este painel não conhece');
    expect(screen.getByRole('alert').textContent).toContain('atualize o painel');
    expect(project()).toBe('projeto-teste');
    expect(score()).toBe(77);
  });

  it('um segundo arquivo com o mesmo código de varredura não troca o primeiro nem herda a simulação', async () => {
    upload('real.json', own());
    await screen.findByText('meu-projeto');
    mark(bucket.title);
    const marked = score();
    upload('falsa.json', own({ findings: [] }));
    expect((await screen.findByRole('alert')).textContent).toContain('Dois arquivos dizem ser a mesma varredura');
    expect(score()).toBe(marked);
    expect(titles()).toHaveLength(2);
  });

  it('trocar de arquivo começa sem nenhuma marca, mesmo com o código de varredura repetido em outro projeto', async () => {
    upload('real.json', own());
    await screen.findByText('meu-projeto');
    mark(bucket.title);
    const scan = own();
    upload('outro.json', { ...scan, inventory: { ...scan.inventory, scope: 'projects/outro-projeto' } });
    await screen.findByText(/É de outro projeto: outro-projeto/);
    press('Trocar');
    expect(project()).toBe('outro-projeto');
    expect(screen.queryByRole('complementary', { name: 'Simulação em andamento' })).toBeNull();
  });

  it('mostra o que não pôde ser lido, para o silêncio não parecer ambiente limpo', async () => {
    const scan = own();
    upload('parcial.json', { ...scan, inventory: { ...scan.inventory, warnings: ['Bancos de dados: sem permissão'] } });
    expect(await screen.findByText('1 recurso não pôde ser lido.')).toBeTruthy();
    expect(screen.getByText('Bancos de dados: sem permissão')).toBeTruthy();
  });
});
