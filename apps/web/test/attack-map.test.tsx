// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AttackMap } from '../components/attack-map';
import { plainName, splitName } from '../components/attack-map/labels';
import { bestPlan } from '../lib/plan';
import { FINDINGS, manyPaths, pathOf, PATHS } from './path-fixture';

type Props = ComponentProps<typeof AttackMap>;

const WORST = 'Da internet ao controle do projeto';
const DEFAULT_ACCOUNT = '123456789012-compute@developer.gserviceaccount.com';
const element = (props: Partial<Props> = {}) => (
  <AttackMap paths={PATHS} findings={FINDINGS} fixedIds={new Set()} onInspect={() => undefined} {...props} />
);
const fixing = (...ids: string[]): Partial<Props> => ({ fixedIds: new Set(ids) });
const row = (title: string) => screen.getByRole('button', { name: new RegExp(`${title} (Por|Direto)`) });
const point = (name: RegExp) => within(screen.getByRole('group', { name: 'Mapa dos caminhos' })).getByRole('button', { name });
const detail = (title: string) => within(screen.getByRole('region', { name: title }));
const steps = (title: string) => detail(title).getAllByRole('listitem').map((item) => item.textContent ?? '');
const status = () => screen.getAllByRole('status').map((region) => region.textContent);

afterEach(cleanup);

describe('escolha do caminho', () => {
  it('abre num dos mais graves, em qualquer ordem que os caminhos cheguem', () => {
    render(element({ paths: [...PATHS].reverse() }));
    expect(screen.getByRole('button', { expanded: true }).textContent).toContain('Crítica');
  });

  it('mostra os passos em ordem, o impacto e o que interrompe', () => {
    render(element());
    const names = [/^Internet/, /^Firewall libera-tudo/, /^Máquina vm-site/, /^Identidade Conta padrão da máquina/, /^Projeto loja-exemplo-demo/];
    names.forEach((name, i) => expect(steps(WORST)[i]).toMatch(name));
    expect(steps(WORST)[3]).toContain(DEFAULT_ACCOUNT);
    expect(detail(WORST).getByText(/ler, alterar e apagar quase tudo no projeto/)).toBeTruthy();
    expect(detail(WORST).getByRole('heading', { name: 'Corrigir qualquer um destes interrompe o caminho' })).toBeTruthy();
  });

  it('troca e fecha pela lista', () => {
    render(element());
    fireEvent.click(row('Fotos abertas para qualquer pessoa'));
    expect(screen.queryByRole('region', { name: WORST })).toBeNull();
    expect(detail('Fotos abertas para qualquer pessoa').getByRole('heading', { name: 'Corrigir isto interrompe o caminho' })).toBeTruthy();
    fireEvent.click(row('Fotos abertas para qualquer pessoa'));
    expect(screen.queryAllByRole('button', { expanded: true })).toHaveLength(0);
  });

  it('passa pelos caminhos de um ponto do mapa e avisa quem não vê o desenho', () => {
    render(element());
    fireEvent.click(point(/^Firewall libera-ssh/));
    expect(row('Do SSH aberto ao controle do projeto').getAttribute('aria-expanded')).toBe('true');
    expect(status()).toContain('Caminho 1 de 2 por libera-ssh: Do SSH aberto ao controle do projeto. Os detalhes estão na lista abaixo.');
    fireEvent.click(point(/^Firewall libera-ssh/));
    expect(row('Do SSH aberto à máquina de estoque').getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(point(/^Firewall libera-ssh/));
    expect(row('Do SSH aberto ao controle do projeto').getAttribute('aria-expanded')).toBe('true');
  });

  it('repete o aviso quando a pessoa fecha o caminho na lista e volta ao mesmo ponto', () => {
    const photos = 'Fotos abertas para qualquer pessoa';
    const notice = `Caminho 1 de 1 por loja-exemplo-fotos: ${photos}. Os detalhes estão na lista abaixo.`;
    render(element());
    fireEvent.click(point(/^Bucket loja-exemplo-fotos/));
    expect(status()).toContain(notice);
    fireEvent.click(row(photos));
    // Sem esvaziar aqui, o mesmo texto não mudaria a página, e o leitor de tela ficaria calado.
    expect(status()).toContain('');
    fireEvent.click(point(/^Bucket loja-exemplo-fotos/));
    expect(status()).toContain(notice);
  });

  it('pede para ver o achado certo', () => {
    const onInspect = vi.fn();
    render(element({ onInspect }));
    fireEvent.click(detail(WORST).getByRole('button', { name: /^Máquina virtual com IP público vm-site/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Uma única correção interrompe 3 deles Conta de serviço com papel amplo em loja-exemplo-demo' }));
    expect(onInspect.mock.calls).toEqual([['f-ip'], ['f-editor']]);
  });
});

describe('simulação', () => {
  it.each([
    ['o firewall', 'f-tudo', 0],
    ['o IP público da máquina', 'f-ip', 1],
    ['a identidade da máquina', 'f-identidade', 2],
    ['o papel no projeto', 'f-editor', 3],
  ])('corrigir %s interrompe na chegada até ele', (_name, id, at) => {
    render(element(fixing(id)));
    expect(steps(WORST).findIndex((step) => step.includes('Interrompido aqui.'))).toBe(at);
    expect(row(WORST).textContent).toContain('Interrompido');
    expect(detail(WORST).getAllByText('Corrigido na simulação')).toHaveLength(1);
  });

  it('conta o que falta e muda a sugestão', () => {
    const { rerender } = render(element());
    expect(status()).toContain('6 caminhos abertos.');
    rerender(element(fixing('f-editor')));
    expect(status()).toContain('Na simulação, 3 de 6 caminhos continuariam abertos.');
    expect(screen.getByRole('button', { name: 'Comece por Bucket acessível publicamente em loja-exemplo-fotos' })).toBeTruthy();
    expect(point(/^Projeto/).getAttribute('aria-label')).toContain('nenhum caminho aberto chega aqui');
  });

  it('diz quando todos foram interrompidos', () => {
    render(element(fixing('f-editor', 'f-fotos', 'f-sql', 'f-ssh')));
    expect(status()).toContain('Na simulação, os 6 caminhos seriam interrompidos.');
    expect(screen.getByText(/A próxima varredura confirma/)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /Interrompido/ })).toHaveLength(6);
  });

  it('a dica segue o mesmo cálculo do plano: um caminho crítico vem antes de dois mais leves', () => {
    const [worst] = PATHS;
    const lighter = ['a', 'b'].map((id) => ({ ...pathOf(id, ['internet', 'Internet'], ['bucket', id]), severity: 'media' as const, brokenBy: ['f-fotos'] }));
    const paths = worst === undefined ? [] : [worst, ...lighter];
    render(element({ paths }));
    const [first] = bestPlan(FINDINGS, paths);
    expect(screen.getByRole('button', { name: /^Comece por/ }).textContent).toContain(first?.finding.title);
    expect(worst?.brokenBy).toContain(first?.finding.id);
  });

  it('a dica não perde o foco quando o último caminho é interrompido, e volta ao primeiro conserto', () => {
    const { rerender } = render(element());
    const tip = screen.getByRole('button', { name: /^Uma única correção/ });
    tip.focus();
    rerender(element(fixing('f-editor', 'f-fotos', 'f-sql', 'f-ssh')));
    expect(document.activeElement).toBe(tip);
    expect(tip.textContent).toBe('Na nuvem nada mudou ainda. Corrija primeiro Conta de serviço com papel amplo em loja-exemplo-demo');
  });

  it('interrompe na chegada ao alvo quando não sabe onde a correção age', () => {
    render(element({ paths: PATHS.slice(0, 1), findings: [], ...fixing('f-tudo') }));
    expect(steps(WORST).findIndex((step) => step.includes('Interrompido aqui.'))).toBe(3);
  });
});

describe('achado em destaque em outra parte do painel', () => {
  const dimmed = () => screen.getAllByRole('heading', { level: 3 }).filter((title) => title.dataset.focus === 'dimmed');
  const drawn = (container: HTMLElement, focus: string) => container.querySelectorAll(`g[data-focus="${focus}"]`);

  it('deixa em foco só os caminhos que dependem dele, sem mexer no resto', () => {
    const { container, rerender } = render(element());
    fireEvent.click(row(WORST));
    fireEvent.click(row(WORST));
    row('Fotos abertas para qualquer pessoa').focus();
    const moving = container.querySelector('.am-chosen[data-lively="true"]');
    const before = { status: status(), focused: document.activeElement };
    expect(moving).not.toBeNull();

    rerender(element({ activeFindingId: 'f-ssh' }));
    expect(dimmed()).toHaveLength(4);
    expect(drawn(container, 'dimmed')).toHaveLength(4);
    expect(drawn(container, 'active')).toHaveLength(2);
    expect(row(WORST).getAttribute('aria-expanded')).toBe('true');
    expect({ status: status(), focused: document.activeElement }).toEqual(before);
    // O mesmo elemento: um novo começaria o movimento outra vez.
    expect(container.querySelector('.am-chosen')).toBe(moving);

    rerender(element({ activeFindingId: null }));
    expect(dimmed()).toHaveLength(0);
  });

  it('não apaga nada quando nenhum caminho depende dele', () => {
    const { container } = render(element({ activeFindingId: 'f-registro' }));
    expect(dimmed()).toHaveLength(0);
    expect(drawn(container, 'dimmed')).toHaveLength(0);
  });
});

describe('teclado', () => {
  it('entra no mapa por um ponto só e anda com as setas', () => {
    render(element());
    const points = within(screen.getByRole('group', { name: 'Mapa dos caminhos' })).getAllByRole('button');
    expect(points.filter((button) => button.tabIndex === 0)).toEqual([point(/^Internet/)]);
    point(/^Internet/).focus();
    fireEvent.keyDown(point(/^Internet/), { key: 'ArrowRight' });
    const focused = document.activeElement;
    expect(focused?.getAttribute('aria-label')).toMatch(/^Firewall/);
    expect(points.filter((button) => button.tabIndex === 0)).toEqual([focused]);
  });

  it('leva o foco para o primeiro caminho novo ao mostrar mais', () => {
    render(element({ paths: manyPaths(12) }));
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(6);
    fireEvent.click(screen.getByRole('button', { name: 'Ver mais 2 caminhos' }));
    const titles = screen.getAllByRole('heading', { level: 3 });
    expect(titles).toHaveLength(8);
    expect(titles[6]?.contains(document.activeElement)).toBe(true);
  });
});

describe('limites', () => {
  it('sem caminhos, diz o que isso quer dizer', () => {
    render(element({ paths: [] }));
    expect(screen.getByText(/Nenhum caminho encontrado entre os que o scanner sabe verificar/)).toBeTruthy();
    expect(screen.queryByRole('group')).toBeNull();
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('desenha só os 8 mais graves, conta todos e avisa', () => {
    const { container } = render(element({ paths: [...manyPaths(50), pathOf('pior', ['internet', 'Internet'], ['bucket', 'b'])] }));
    expect(container.querySelectorAll('g')).toHaveLength(8);
    expect(status()).toContain('51 caminhos abertos.');
    expect(screen.getByText('O mapa mostra os 8 caminhos mais graves, de 51. Os outros estão na lista de achados.')).toBeTruthy();
  });

  it('ignora um caminho repetido no arquivo aberto', () => {
    render(element({ paths: [...PATHS, ...PATHS] }));
    expect(status()).toContain('6 caminhos abertos.');
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(6);
  });

  it('sai igual do servidor e do navegador', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const container = document.body.appendChild(document.createElement('div'));
    container.innerHTML = renderToString(element(fixing('f-ip')));
    const html = container.innerHTML;
    render(element(fixing('f-ip')), { container, hydrate: true });
    expect(container.innerHTML).toBe(html);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});

it('troca só o endereço da conta padrão por um nome comum', () => {
  expect(plainName({ kind: 'identity', label: DEFAULT_ACCOUNT })).toBe('Conta padrão da máquina');
  expect(plainName({ kind: 'identity', label: 'robo@loja.iam.gserviceaccount.com' })).toBe('robo@loja.iam.gserviceaccount.com');
  expect(plainName({ kind: 'bucket', label: DEFAULT_ACCOUNT })).toBe(DEFAULT_ACCOUNT);
});

it.each([
  ['vm-site', false, ['vm-site', '']],
  ['loja-exemplo-demo', false, ['loja-exemplo-', 'demo']],
  ['123456789012-compute@developer.gserviceaccount.com', false, ['123456789012-', 'compute@developer.gserviceaccount.com']],
  ['robo@projeto.iam.gserviceaccount.com', false, ['robo', '@projeto.iam.gserviceaccount.com']],
  ['nomecompridosemseparador', false, ['nomecompridosemseparador', '']],
  ['pedidos-principal', true, ['pedidos-', 'principal']],
  ['nomecompridosemseparador', true, ['nomecompridosemse', 'parador']],
])('divide o nome %s sem perder o fim (compacto: %s)', (name, compact, parts) => {
  expect(splitName(name, compact)).toEqual(parts);
});
