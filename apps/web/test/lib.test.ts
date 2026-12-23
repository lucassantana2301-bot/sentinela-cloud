import { describe, expect, it } from 'vitest';
import { axisTicks } from '../lib/axis';
import { changesSince } from '../lib/changes';
import { buildDemoHistory } from '../lib/demo-history';
import { fixAsText } from '../lib/finding-text';
import type { PanelScan } from '../lib/scan-file';
import { parseScan, toHistory } from '../lib/scan-file';
import { describeEvolution, viewOf, withFixes } from '../lib/view';
import { asFile, asVersion1, findingOf, longPath, pathOf, scanOf } from './fixture';

const critical = findingOf('SEN-STO-001', 'fotos');
const high = findingOf('SEN-NET-002', 'ssh');
const low = findingOf('SEN-VM-003', 'vm');
const first = scanOf('a', '2026-11-02T12:00:00.000Z', [critical, high], [pathOf('p', 'critica', [high])]);
const second = scanOf('b', '2026-11-09T12:00:00.000Z', [high]);

describe('histórico de demonstração', () => {
  it('vem em ordem, melhora do começo ao fim e tem o que contar em cada parte do painel', async () => {
    const demo = await buildDemoHistory();
    const latest = demo.at(-1);
    expect(toHistory(demo)).toEqual(demo);
    expect(demo.length).toBeGreaterThan(2);
    expect(latest && viewOf(latest).score).toBeGreaterThan(demo[0] ? viewOf(demo[0]).score : 100);
    expect(latest?.findings.length).toBeGreaterThan(0);
  });
});

describe('arquivo de varredura', () => {
  it('aceita o JSON gerado pela CLI', () => {
    expect(parseScan(JSON.stringify(asFile(first)), 'a.json')).toEqual(first);
  });

  it('marca o arquivo antigo, em que ninguém calculou os caminhos', () => {
    const old = parseScan(JSON.stringify(asVersion1(second)), 'a.json');
    expect(old).toEqual({ ...second, attackPaths: [], fromVersion1: true });
    expect(parseScan(JSON.stringify(asFile(second)), 'a.json').fromVersion1).toBeUndefined();
  });

  it.each([
    ['texto solto', 'olá', 'não é um JSON'],
    ['JSON de outra coisa', '{"nome":"x"}', '--formato json'],
    ['gravidade desconhecida', JSON.stringify(asFile(first)).replace('"critica"', '"fatal"'), '--formato json'],
    ['caminho sem passos', JSON.stringify({ ...asFile(second), attackPaths: [{ ...pathOf('p', 'alta', []), steps: [] }] }), '--formato json'],
  ])('recusa %s', (_name, text, message) => {
    expect(() => parseScan(text, 'a.json')).toThrow(message);
  });

  it('ordena por data e ignora repetidos', () => {
    expect(toHistory([second, first, second]).map((s) => s.scanId)).toEqual(['a', 'b']);
  });

  it('recusa misturar projetos', () => {
    const other = { ...second, inventory: { ...second.inventory, scope: 'projects/outro' } };
    expect(() => toHistory([first, other])).toThrow('projetos diferentes');
  });
});

describe('situação do projeto', () => {
  const day = '2026-11-16T12:00:00.000Z';
  const unread = (scan: PanelScan): PanelScan => ({ ...scan, inventory: { ...scan.inventory, warnings: ['Bancos de dados: sem permissão'] } });

  it('fica em risco com falha crítica ou com caminho crítico aberto, por mais alta que seja a nota', () => {
    expect(viewOf(scanOf('x', day, [critical]))).toMatchObject({ score: 80, posture: 'risco' });
    expect(viewOf(scanOf('x', day, [high], [pathOf('p', 'critica', [high])]))).toMatchObject({ score: 90, posture: 'risco' });
  });

  it('só diz "em ordem" sem nenhum caminho aberto', () => {
    expect(viewOf(scanOf('x', day, [low], [pathOf('p', 'media', [low])])).posture).toBe('atencao');
    expect(viewOf(scanOf('x', day, [low])).posture).toBe('ordem');
    expect(viewOf(scanOf('x', day, []))).toMatchObject({ score: 100, label: 'Em ordem', verdict: 'Nenhum achado nas regras verificadas.' });
  });

  it('não diz "em ordem" quando parte do projeto não foi lida ou quando o arquivo é antigo', () => {
    expect(viewOf(unread(scanOf('x', day, [])))).toMatchObject({ score: 100, posture: 'parcial', verdict: 'Nenhum achado no que foi lido.' });
    const old = viewOf({ ...scanOf('x', day, [low]), fromVersion1: true });
    expect(old).toMatchObject({ posture: 'parcial', label: 'Verificação parcial' });
    expect(old.verdict).toMatch(/^Nada grave, mas este arquivo antigo só passou por 9 das \d+ regras\.$/);
  });

  it('uma leitura incompleta não esconde o que já é grave', () => {
    expect(viewOf(unread(scanOf('x', day, [critical]))).posture).toBe('risco');
  });

  it('nunca diz "em ordem" com falha alta aberta, por mais alta que seja a nota, nem na simulação', () => {
    expect(viewOf(scanOf('x', day, [high]))).toMatchObject({ score: 90, posture: 'atencao', label: 'Atenção', verdict: 'Nenhuma falha crítica, mas uma de gravidade alta.' });
    expect(viewOf(scanOf('x', day, [high]), true).label).toBe('Ainda pede atenção');
  });

  it('também não diz "em ordem" quando só a lista do que faltou ler avisa', () => {
    const scan = scanOf('x', day, []);
    const inventory = { ...scan.inventory, unread: [{ id: '//banco', name: 'banco', part: 'resource' as const }] };
    expect(viewOf({ ...scan, inventory }).posture).toBe('parcial');
  });

  it('não diz "nada grave" quando muitas falhas médias derrubam a nota', () => {
    const many = Array.from({ length: 6 }, (_, i) => findingOf('SEN-SQL-003', `banco-${i}`));
    expect(viewOf(scanOf('x', day, many))).toMatchObject({ posture: 'atencao', verdict: 'Nenhuma falha crítica ou alta, mas 6 de gravidade média pesam juntas na nota.' });
  });

  it('na simulação, fala do que aconteceria', () => {
    const say = (...args: Parameters<typeof viewOf>) => `${viewOf(...args).label}. ${viewOf(...args).verdict}`;
    expect(say(scanOf('x', day, [low]), true)).toBe('Ficaria em ordem. Nada grave, só ajustes menores.');
    expect(say(scanOf('x', day, [low], [pathOf('p', 'media', [low])]), true)).toBe('Ainda pede atenção. Um caminho aberto levaria da internet até dentro do projeto.');
    expect(say(scanOf('x', day, [critical]), true)).toBe('Ainda em risco. Uma falha crítica sem correção.');
  });

  it('com correções simuladas, tira os achados e os caminhos que eles sustentam', () => {
    expect(withFixes(first, new Set([high.id]))).toMatchObject({ findings: [critical], attackPaths: [] });
    expect(withFixes(first, new Set())).toBe(first);
  });

  it('com o projeto protegido e a máquina exposta, o caminho continua na conta, mais curto', () => {
    const identity = findingOf('SEN-IAM-003', 'papel');
    const { whole, start } = longPath([high], [identity]);
    const scan = scanOf('x', day, [high, identity], [whole]);
    expect(withFixes(scan, new Set([identity.id])).attackPaths).toEqual([start]);
    expect(viewOf(withFixes(scan, new Set([identity.id])), true)).toMatchObject({ openPaths: 1, posture: 'atencao' });
    expect(withFixes(scan, new Set([identity.id, high.id])).attackPaths).toEqual([]);
  });
});

describe('o que mudou entre duas varreduras', () => {
  const [before, after] = ['2026-11-02T12:00:00.000Z', '2026-11-09T12:00:00.000Z'];

  const names = (changes: ReturnType<typeof changesSince>) => Object.fromEntries(changes.groups.map(({ title, items }) => [title, items.map((item) => item.id)]));
  const machine = { ...low, resource: { ...low.resource, kind: 'instance' as const } };
  const unread = (scan: PanelScan, ...resources: readonly string[]): PanelScan => ({
    ...scan,
    inventory: { ...scan.inventory, warnings: resources.map((id) => `Sem permissão (${id})`), unread: resources.map((id) => ({ id, name: id, part: 'resource' as const })) },
  });

  it('conta achados corrigidos e novos, e quantos caminhos eram e são', () => {
    const changes = changesSince(scanOf('a', before, [low, high], [pathOf('p', 'alta', [high]), pathOf('q', 'alta', [high])]), scanOf('b', after, [critical, high], [pathOf('p', 'alta', [high])]));
    expect(names(changes)).toEqual({ Novo: [critical.id], Corrigido: [low.id], 'Caminho fechado': ['q'] });
    expect(changes.summary).toBe('Desde a varredura anterior: 1 corrigido e 1 novo. Caminhos de ataque: de 2 para 1.');
    expect(changesSince(scanOf('a', before, [low]), scanOf('b', after, [low]))).toEqual({ summary: 'Nenhum achado mudou desde a varredura anterior.', groups: [] });
  });

  it('caminho que encurtou é melhora: não aparece como novo nem como fechado', () => {
    const { whole, start } = longPath([high]);
    const changes = changesSince(scanOf('a', before, [high], [whole]), scanOf('b', after, [high], [start]));
    expect(names(changes)).toEqual({ 'Caminho mais curto': [whole.id] });
    expect(changes.groups[0]?.items[0]?.note).toBe('Agora para em vm-site.');
    expect(changes.summary).toContain('1 caminho ficou mais curto: a entrada continua');
  });

  it('o mesmo achado com mais coisa aberta conta como piora, e diz o que abriu', () => {
    const changes = changesSince(scanOf('a', before, [{ ...high, exposes: ['SSH (22)'] }]), scanOf('b', after, [{ ...high, exposes: ['SSH (22)', 'RDP (3389)'] }]));
    expect(changes.groups).toMatchObject([{ title: 'Piorou', items: [{ id: high.id, note: 'Agora também: RDP (3389).' }] }]);
    expect(changes.summary).toBe('Desde a varredura anterior: 1 piorou.');
  });

  it('contra um arquivo da versão 1, não chama de novo o que ele nem verificava', () => {
    const changes = changesSince({ ...scanOf('a', before, [high]), fromVersion1: true }, scanOf('b', after, [critical, high, low], [pathOf('p', 'alta', [high])]));
    expect(names(changes)).toEqual({ Novo: [critical.id] });
    expect(changes.summary).toContain('só as 9 regras que ela tinha entram na comparação');
    expect(changes.summary).not.toContain('Caminhos');
  });

  it('dono novo vem primeiro e com o que conferir, mesmo com gravidade baixa, e conta uma vez só', () => {
    const owner = { ...findingOf('SEN-IAM-002', 'projeto'), severity: 'baixa' as const, exposes: ['dono: user:estranha@example.com'], detail: 'user:estranha@example.com tem o papel roles/owner, que dá controle amplo sobre projeto.' };
    const changes = changesSince(scanOf('a', before, []), scanOf('b', after, [critical, owner]));
    expect(names(changes)).toEqual({ 'Novo dono do projeto': [owner.id], Novo: [critical.id] });
    expect(changes.groups[0]).toMatchObject({ tone: 'alarm', advice: expect.stringContaining('Você reconhece esta pessoa?'), items: [{ note: 'Quem: estranha@example.com' }] });
    expect(changes.summary).toContain('2 novos');
  });

  it('o que sumiu porque não foi lido nunca é chamado de corrigido', () => {
    const changes = changesSince(scanOf('a', before, [machine, high]), unread(scanOf('b', after, []), machine.resource.id));
    expect(names(changes)).toEqual({ Corrigido: [high.id], 'Não foi possível verificar': [low.id] });
    expect(changes.summary).toContain('Um item sumiu porque o recurso não foi lido desta vez: não quer dizer que foi corrigido.');
  });

  it('o que voltou a ser lido está aberto, mas não é chamado de novo', () => {
    const changes = changesSince(unread(scanOf('a', before, []), machine.resource.id), scanOf('b', after, [machine]));
    expect(names(changes)).toEqual({ 'Aberto, mas não é novidade': [low.id] });
    expect(changes.summary).not.toContain('1 novo');
  });
});

it('resume a evolução da primeira à última varredura', () => {
  const at = (day: number, score: number) => ({ at: `2026-11-0${day}T12:00:00.000Z`, score });
  expect(describeEvolution([at(1, 2), at(4, 90), at(8, 65)])).toBe('De 2 para 65 pontos em 7 dias.');
  expect(describeEvolution([at(1, 60), at(2, 50)])).toBe('De 60 para 50 pontos em 1 dia.');
  expect(describeEvolution([at(1, 60), at(1, 70)])).toBe('De 60 para 70 pontos no mesmo dia.');
  expect(describeEvolution([at(1, 60), at(8, 60)])).toBe('A nota segue em 60 pontos.');
  expect(describeEvolution([at(1, 60)])).toBe('Uma varredura até aqui.');
});

it('a correção em texto diz o recurso, o problema, o que fazer e a referência', () => {
  expect(fixAsText(high)).toBe(
    [
      `[Alta] ${high.title}`,
      'Recurso: ssh',
      'Problema: Problema em ssh.',
      `Como corrigir: ${high.remediation}`,
      `Referência: SEN-NET-002 · NIST ${high.nistControls.join(', ')} · LGPD ${high.lgpdArticles.join(', ')}`,
    ].join('\n'),
  );
});

it('o eixo usa números inteiros e cobre o maior valor', () => {
  expect(axisTicks(0)).toEqual([0, 1]);
  expect(axisTicks(8)).toEqual([0, 2, 4, 6, 8]);
  expect(axisTicks(23)).toEqual([0, 5, 10, 15, 20, 25]);
});
