// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { findingOf, longPath, pathOf, scanOf } from './fixture';
import { bucket, button, installBrowserStandIns, list, mark, press, renderPanel, rowOf, score, ssh, titles } from './render-panel';

installBrowserStandIns();
beforeEach(() => renderPanel());

const bar = () => screen.queryByRole('complementary', { name: 'Simulação em andamento' });
const map = () => screen.getByRole('region', { name: 'Caminhos de ataque' });
const first = () => screen.getByRole('region', { name: 'Corrija primeiro' });

describe('simulador', () => {
  it('marcar um achado muda nota, contagem, veredito e mapa, e desfazer devolve tudo', () => {
    expect(score()).toBe(57);
    expect(bar()).toBeNull();

    mark(bucket.title);

    expect(score()).toBe(77);
    expect(bar()?.textContent).toContain('de 57para 77');
    expect(bar()?.textContent).toContain('Estimativa com 1 correção. Nada mudou na nuvem. A próxima varredura confirma.');
    expect(screen.getByText(/Um caminho aberto levaria/)).toBeTruthy();
    expect(within(map()).getByText('Na simulação, 1 de 2 caminhos continuaria aberto.')).toBeTruthy();
    expect(within(screen.getByRole('list', { name: 'Achados abertos por gravidade' })).getByText(/críticas/).textContent).toBe('0 críticas');

    act(() => button('Desfazer tudo').focus());
    press('Desfazer tudo');

    expect(document.activeElement).toBe(screen.getByRole('region', { name: 'O que corrigir primeiro' }));

    expect(score()).toBe(57);
    expect(bar()).toBeNull();
    expect(within(map()).getByText('2 caminhos abertos.')).toBeTruthy();
  });

  it('avisa quem usa leitor de tela com o valor final, sem esperar a animação', () => {
    mark(bucket.title);
    expect(screen.getByText('Simulação: de 57 para 77 pontos, 1 correção marcada.').getAttribute('role')).toBe('status');
  });

  it('o título lido diz que a nota é de simulação e qual é a de hoje', () => {
    const title = () => screen.getByRole('heading', { level: 1 }).textContent;
    expect(title()).toBe('projeto-teste: 57 de 100 pontos');
    mark(bucket.title);
    expect(title()).toBe('projeto-teste: na simulação, 77 de 100 pontos; hoje, 57');
  });

  it('com a nota presa no zero, o plano e a barra falam dos caminhos', () => {
    cleanup();
    const buckets = Array.from({ length: 12 }, (_, i) => findingOf('SEN-STO-001', `fotos-${i}`));
    renderPanel([scanOf('x', '2026-11-16T12:00:00.000Z', buckets, buckets.map((item, i) => pathOf(`p${i}`, 'critica', [item])))]);
    expect(within(first()).getByText(/^3 correções baixam de 12 para 9 os caminhos abertos\. A nota segue em 0 até/)).toBeTruthy();
    press('Simular o melhor plano');
    expect(bar()?.textContent).toContain('de 12para 9 caminhos');
    expect(screen.getByText(/^Simulação: a nota segue em 0, de 12 para 9 caminhos abertos/)).toBeTruthy();
  });

  it('o achado marcado continua na lista e deixa claro que é simulação', () => {
    mark(bucket.title);
    expect(within(list()).getByText('Corrigido só na simulação. Na sua nuvem ele continua aberto.')).toBeTruthy();
    expect(within(list()).getByText('6 achados')).toBeTruthy();
  });

  it('o melhor plano traz o primeiro conserto pelo nome, o motivo de cada um e o que ele faria', () => {
    expect(within(first()).getByText(ssh.title).textContent).toContain(ssh.resource.name);
    expect(within(first()).getByText('Interrompe o caminho “Caminho projeto”.')).toBeTruthy();
    expect(within(first()).getByText(/^3 correções levam a nota de 57 para 91\. É uma estimativa/)).toBeTruthy();
    expect(within(first()).getByText('Interrompe o último caminho aberto: “Caminho fotos”.')).toBeTruthy();

    press('Simular o melhor plano');

    expect(within(first()).getAllByRole('checkbox', { checked: true })).toHaveLength(3);
    expect(score()).toBe(91);
    expect(within(map()).getByText('Na simulação, os 2 caminhos seriam interrompidos.')).toBeTruthy();
    expect(within(map()).getByText(/É uma estimativa\. A próxima varredura confirma/)).toBeTruthy();

    press('Desfazer a simulação');
    expect(score()).toBe(57);
  });

  it('mapa, plano e lista indicam o mesmo primeiro conserto, e ele leva até os passos', () => {
    expect(within(map()).getByRole('button', { name: /^Comece por/ }).textContent).toContain(ssh.title);
    expect(titles()[0]).toContain(ssh.title);
    expect(within(rowOf(ssh.title)).getByText('1º do plano')).toBeTruthy();

    fireEvent.click(within(first()).getByRole('button', { name: 'Ver como corrigir' }));
    expect(rowOf(ssh.title).contains(document.activeElement)).toBe(true);
    expect(score()).toBe(57);
  });

  it('com o projeto protegido e a máquina exposta, a tela não diz que o caminho fechou', () => {
    cleanup();
    const role = findingOf('SEN-IAM-003', 'papel');
    renderPanel([scanOf('x', '2026-11-16T12:00:00.000Z', [ssh, role], [longPath([ssh], [role]).whole])]);
    mark(role.title);
    expect(within(map()).getByText('Na simulação, 1 de 1 caminho continuaria aberto, mais curto.')).toBeTruthy();
    expect(within(map()).getByText(/Ainda chega a vm-site: falta corrigir a entrada/)).toBeTruthy();
    expect(within(map()).getByRole('button', { name: /Mais curto/ })).toBeTruthy();
    expect(within(map()).queryByRole('button', { name: /Interrompido/ })).toBeNull();
    expect(screen.getByText('Ainda pede atenção.')).toBeTruthy();
  });

  it('avisa quando o que foi marcado não interrompe nenhum caminho', () => {
    mark('Banco de dados sem backup');
    expect(within(map()).getByText(/O que você marcou não interrompe nenhum caminho/).closest('[role=status]')).not.toBeNull();
  });

  it('o plano não apaga o que a pessoa já tinha marcado', () => {
    mark('Banco de dados sem backup');
    press('Simular o melhor plano');
    expect(score()).toBe(95);
  });

  it('o plano fica no lugar enquanto a simulação anda: o foco do teclado não se perde', () => {
    const main = button('Simular o melhor plano');
    main.focus();
    fireEvent.click(main);
    expect(document.activeElement).toBe(button('Desfazer a simulação'));
  });

  it('as marcas valem só para a varredura em que foram feitas', () => {
    mark(bucket.title);
    press(/^9 de novembro/);
    expect(score()).toBe(47);
    expect(bar()).toBeNull();
    press(/^16 de novembro/);
    expect(score()).toBe(57);
  });
});
