import { describe, expect, it } from 'vitest';
import type { ComparableScan, FirewallRule, Inventory, UnreadResource } from '@sentinela/core';
import { compareScans, OWNER_MARK } from '@sentinela/core/browser';
import { bucket, database, DEFAULT_ACCOUNT, EVERYTHING, firewall, grant, inventory, PROJECT, publicMachine, tcp } from './builders.js';
import { scan } from './fixes.js';

const result = (input: Inventory): ComparableScan => {
  const { findings, paths } = scan(input);
  return { inventory: input, findings, attackPaths: paths };
};
const PUBLIC = [{ role: 'roles/storage.objectViewer', member: 'allUsers' }];
const photos = (overrides = {}) => bucket('fotos', { publicGrants: PUBLIC, publicAccessPrevention: 'not-enforced', ...overrides });
const shop = inventory({ buckets: [photos()], unread: [] });
const unread = (item: Partial<UnreadResource>): UnreadResource => ({ id: '//teste/fotos', name: 'fotos', part: 'resource', ...item });
const rules = (findings: readonly { readonly ruleId: string }[]) => findings.map(({ ruleId }) => ruleId);

describe('achados entre duas varreduras', () => {
  it('sem mudança, todas as listas vêm vazias', () => {
    const { findings, paths, unread: missing } = compareScans(result(shop), result(shop));
    expect([...Object.values(findings), ...Object.values(paths), missing].flat()).toEqual([]);
  });

  it('separa novo de corrigido', () => {
    const change = compareScans(result(shop), result(inventory({ databases: [database('db', { requiresTls: false })], unread: [] })));
    expect(rules(change.findings.opened)).toEqual(['SEN-SQL-002']);
    expect(rules(change.findings.fixed)).toEqual(['SEN-STO-001', 'SEN-STO-002']);
    expect(change.findings.unverified).toEqual([]);
    expect(change.paths.closed).toHaveLength(1);
  });

  it('recurso que não foi lido não vira corrigido, nem o caminho que passa por ele', () => {
    const { findings, paths } = compareScans(result(shop), result(inventory({ unread: [unread({ kind: 'bucket' })] })));
    expect(findings.fixed).toEqual([]);
    expect(rules(findings.unverified)).toEqual(['SEN-STO-001', 'SEN-STO-002']);
    expect(paths.closed).toEqual([]);
    expect(paths.unverified).toHaveLength(1);
  });

  it('sem a política, só o que depende dela fica sem resposta', () => {
    const now = inventory({ buckets: [bucket('fotos', { publicAccessPrevention: 'unknown' })], unread: [unread({ part: 'access-policy' })] });
    const { findings, paths } = compareScans(result(shop), result(now));
    expect(rules(findings.unverified)).toEqual(['SEN-STO-001']);
    expect(rules(findings.fixed)).toEqual(['SEN-STO-002']);
    expect(paths.unverified).toHaveLength(1);
  });

  it('recurso não lido sem nome pode ser qualquer um do mesmo tipo', () => {
    const nameless = (kind?: UnreadResource['kind']) =>
      compareScans(result(shop), result(inventory({ unread: [unread({ id: '', name: 'sem nome', kind })] }))).findings;
    expect(nameless().fixed).toEqual([]);
    expect(nameless('bucket').fixed).toEqual([]);
    expect(nameless('database').unverified).toEqual([]);
  });

  it('arquivo antigo, sem a lista, usa o ID do texto do aviso', () => {
    const old = inventory({ warnings: ['Recurso ignorado (//teste/fotos): formato inesperado.'] });
    expect(compareScans(result(shop), result(old)).findings.fixed).toEqual([]);
    const other = inventory({ warnings: ['Recurso ignorado (//teste/outro): formato inesperado.'] });
    expect(compareScans(result(shop), result(other)).findings.fixed).toHaveLength(2);
  });

  it('o que volta a ser lido não é novidade', () => {
    const { findings, paths } = compareScans(result(inventory({ unread: [unread({})] })), result(shop));
    expect(findings.opened).toEqual([]);
    expect(rules(findings.seenAgain)).toEqual(['SEN-STO-001', 'SEN-STO-002']);
    expect(paths.opened).toEqual([]);
    expect(paths.seenAgain).toHaveLength(1);
  });

  it('o mesmo achado com mais coisa aberta piorou; com menos, não', () => {
    const worse = inventory({ buckets: [photos({ publicGrants: [...PUBLIC, { role: 'roles/storage.admin', member: 'allUsers' }] })], unread: [] });
    const { worsened, opened } = compareScans(result(shop), result(worse)).findings;
    expect(worsened.map(({ after }) => after.ruleId)).toEqual(['SEN-STO-001']);
    expect(opened).toEqual([]);
    expect(compareScans(result(worse), result(shop)).findings.worsened).toEqual([]);

    const ports = (...open: number[]) => result(inventory({ firewallRules: [firewall('fw', { allows: [tcp(...open)] })] }));
    expect(compareScans(ports(22), ports(22, 3389)).findings.worsened).toHaveLength(1);
    expect(compareScans(ports(22, 3389), ports(3389, 22)).findings.worsened).toEqual([]);
  });
});

describe('o que o Red Team achou na comparação', () => {
  const owner = (member: string, role = 'roles/owner') => grant(member, 'user', { role, broadRole: true });
  const owned = (...grants: Inventory['grants']) => result(inventory({ grants, unread: [] }));
  const ANA = owner('user:ana@example.com');
  const EVIL = owner('user:invasor@example.com');

  it('troca da única pessoa dona aparece, mesmo com gravidade baixa', () => {
    const { newOwner, opened } = compareScans(owned(ANA), owned(EVIL)).findings;
    expect(newOwner.map(({ severity, detail }) => [severity, detail.split(' ')[0]])).toEqual([['baixa', 'user:invasor@example.com']]);
    expect(opened).toEqual(newOwner);
  });

  it('segunda pessoa dona também é nova; quem já era dona, não', () => {
    expect(compareScans(owned(ANA), owned(ANA, EVIL)).findings.newOwner).toHaveLength(1);
    expect(compareScans(owned(ANA, EVIL), owned(ANA)).findings.newOwner).toEqual([]);
    expect(compareScans(owned(ANA), owned(owner('user:ana@example.com', 'roles/admin'))).findings.newOwner).toEqual([]);
    expect(compareScans(owned(ANA), owned(ANA, owner('user:bia@example.com', 'roles/editor'))).findings.newOwner).toEqual([]);
  });

  it('acha a troca também na memória do vigia, que não guarda os textos, e com recursos não lidos', () => {
    const before = owned(ANA);
    const memory = { ...before, findings: before.findings.map((finding) => ({ ...finding, title: '', detail: '' })) };
    expect(compareScans(memory, owned(EVIL)).findings.newOwner).toHaveLength(1);
    expect(compareScans(memory, owned(owner('user:ana@example.com', 'roles/admin'))).findings.newOwner).toEqual([]);
    const blind = result(inventory({ grants: [ANA], unread: [{ id: '', name: 'sem nome', part: 'resource' }] }));
    expect(compareScans(blind, owned(EVIL)).findings.newOwner).toHaveLength(1);
  });

  it('dono que aparece onde a política vinha vazia também é novo', () => {
    const missing: UnreadResource = { id: PROJECT.id, name: PROJECT.name, kind: 'project', part: 'access-policy' };
    const empty = result(inventory({ unread: [missing] }));
    const { opened, newOwner, seenAgain } = compareScans(empty, owned(EVIL)).findings;
    expect([newOwner.length, opened.length, seenAgain.length]).toEqual([1, 1, 0]);
    // O sumiço de um acesso, com a política vazia, não é correção.
    expect(rules(compareScans(owned(ANA), empty).findings.unverified)).toEqual(['SEN-IAM-002']);
  });

  const rule = (overrides: Partial<FirewallRule>) => result(inventory({ firewallRules: [firewall('fw', { allows: [tcp(22, 3306)], ...overrides })], unread: [] }));
  const eight = { sourceRanges: ['8.0.0.0/8'] };
  it.each<[string, Partial<FirewallRule>, Partial<FirewallRule>]>([
    ['de um /8 para a internet inteira', eight, {}],
    ['de um /8 para metade da internet e mais um pouco', eight, { sourceRanges: ['0.0.0.0/1', '128.0.0.0/2'] }],
    ['de IPv4 para IPv4 e IPv6', {}, { sourceRanges: ['0.0.0.0/0', '::/0'] }],
    ['de uma etiqueta para a rede toda', { targetTags: ['site'] }, {}],
    ['de uma conta para a rede toda', { targetServiceAccounts: ['app@example.com'] }, {}],
  ])('regra que se abre mais piorou: %s', (_name, before, after) => {
    for (const allows of [[tcp(22, 3306)], [EVERYTHING]]) {
      const [narrow, wide] = [rule({ allows, ...before }), rule({ allows, ...after })];
      expect(compareScans(narrow, wide).findings.worsened).toHaveLength(narrow.findings.length);
      expect(compareScans(wide, narrow).findings.worsened).toEqual([]);
    }
  });

  const STORAGE = 'roles/storage.';
  it.each<[string, readonly [string, string], readonly [string, string], boolean]>([
    ['de escrita para leitura', ['objectAdmin', 'allUsers'], ['objectViewer', 'allUsers'], false],
    ['de leitura para escrita', ['objectViewer', 'allUsers'], ['objectAdmin', 'allUsers'], true],
    ['de administração para escrita', ['admin', 'allUsers'], ['objectUser', 'allUsers'], false],
    ['de escrita para administração', ['objectAdmin', 'allUsers'], ['admin', 'allUsers'], true],
    ['de só envio para leitura', ['objectCreator', 'allUsers'], ['objectViewer', 'allUsers'], true],
    ['de leitura para outro papel de leitura', ['objectViewer', 'allUsers'], ['legacyObjectReader', 'allUsers'], false],
    ['para um papel desconhecido', ['objectAdmin', 'allUsers'], ['novidade', 'allUsers'], true],
    ['de qualquer pessoa para qualquer conta Google', ['objectViewer', 'allUsers'], ['objectViewer', 'allAuthenticatedUsers'], false],
    ['de qualquer conta Google para qualquer pessoa', ['objectViewer', 'allAuthenticatedUsers'], ['objectViewer', 'allUsers'], true],
  ])('bucket público piorou só quando ganha poder: %s', (_name, before, after, isWorse) => {
    const open = ([role, member]: readonly [string, string]) =>
      result(inventory({ buckets: [photos({ publicGrants: [{ role: `${STORAGE}${role}`, member }] })], unread: [] }));
    const { worsened, opened, fixed } = compareScans(open(before), open(after)).findings;
    expect(worsened).toHaveLength(isWorse ? 1 : 0);
    expect([opened, fixed]).toEqual([[], []]);
  });

  it('a marca de dono sai do núcleo, para ninguém copiar o valor', () => {
    expect(owned(ANA).findings[0]?.exposes).toEqual([`${OWNER_MARK}user:ana@example.com`]);
  });

  it('banco que passa de um /8 para a internet inteira piorou', () => {
    const open = (range: string) => result(inventory({ databases: [database('db', { hasPublicIp: true, authorizedRanges: [range] })], unread: [] }));
    expect(rules(compareScans(open('8.0.0.0/8'), open('0.0.0.0/0')).findings.worsened.map(({ after }) => after))).toEqual(['SEN-SQL-001']);
  });

  it('porta que continua aberta pela regra que passou a liberar tudo não foi corrigida', () => {
    const wider = compareScans(rule({}), rule({ allows: [EVERYTHING] })).findings;
    expect([rules(wider.opened), rules(wider.fixed), rules(wider.unverified)]).toEqual([['SEN-NET-001'], [], []]);
    const back = compareScans(rule({ allows: [EVERYTHING] }), rule({})).findings;
    expect([rules(back.opened), rules(back.fixed), rules(back.seenAgain)]).toEqual([[], ['SEN-NET-001'], ['SEN-NET-002', 'SEN-NET-004']]);
    // Em outra regra, é mesmo correção.
    const other = result(inventory({ firewallRules: [firewall('outra', { allows: [EVERYTHING] })], unread: [] }));
    expect(rules(compareScans(rule({}), other).findings.fixed)).toEqual(['SEN-NET-002', 'SEN-NET-004']);
  });

  it('em arquivo sem a lista, aviso de papel não analisado não vira recurso não lido', () => {
    const custom = (input: Inventory) => result({ ...input, warnings: ['Papel não analisado (projects/p/roles/x): confira.'], unread: undefined });
    const { findings } = compareScans(custom(shop), custom(inventory({ databases: [database('db', { requiresTls: false })] })));
    expect(rules(findings.fixed)).toHaveLength(2);
    expect(rules(findings.opened)).toEqual(['SEN-SQL-002']);
  });

  it('achado do projeto não fica sem resposta por causa de recurso não lido: a política dele sempre é lida', () => {
    const blind = result(inventory({ unread: [{ id: '', name: 'sem nome', part: 'resource' }] }));
    expect(rules(compareScans(owned(ANA), blind).findings.fixed)).toEqual(['SEN-IAM-002']);
  });
});

describe('caminhos entre duas varreduras', () => {
  const vm = publicMachine('vm', { identity: { email: DEFAULT_ACCOUNT, isDefault: true, fullScope: true } });
  const editor = grant(`serviceAccount:${DEFAULT_ACCOUNT}`, 'default-service-account', { role: 'roles/editor', broadRole: true });
  const site = (overrides: Partial<Inventory> = {}) =>
    result(inventory({ instances: [vm], firewallRules: [firewall('fw', { allows: [tcp(22)] })], grants: [editor], unread: [], ...overrides }));

  it('corrigir só a identidade encurta o caminho, não abre outro', () => {
    const { paths } = compareScans(site(), site({ grants: [] }));
    expect(paths.shortened.map(({ before, after }) => [before.steps.length, after.steps.length])).toEqual([[5, 3]]);
    expect([paths.opened, paths.closed]).toEqual([[], []]);
  });

  describe('sem ler quem tem acesso ao projeto', () => {
    const missing: UnreadResource = { id: PROJECT.id, name: PROJECT.name, kind: 'project', part: 'access-policy' };
    const empty = site({ grants: [], unread: [missing] });
    const lengths = ({ paths }: ReturnType<typeof compareScans>) =>
      Object.fromEntries(Object.entries(paths).flatMap(([name, list]) => (list.length === 0 ? [] : [[name, list.length]])));

    it('o caminho até ele não encurtou: não foi verificado, e o trecho que sobra não é novo', () => {
      expect(lengths(compareScans(site(), empty))).toEqual({ unverified: 1 });
    });

    it('resposta sem nome não é a política do projeto: encurtar continua sendo melhora', () => {
      const nameless = site({ grants: [], unread: [{ id: '', name: 'sem nome', part: 'resource' }] });
      expect(lengths(compareScans(site(), nameless))).toEqual({ shortened: 1 });
    });

    it('depois, com o caminho lembrado, ele não fecha ao voltar e encurta quando é corrigido', () => {
      const remembered = { ...empty, attackPaths: [...empty.attackPaths, ...site().attackPaths] };
      expect(lengths(compareScans(remembered, empty))).toEqual({ unverified: 1 });
      expect(lengths(compareScans(remembered, site()))).toEqual({});
      expect(lengths(compareScans(remembered, site({ grants: [] })))).toEqual({ shortened: 1 });
    });
  });

  it('caminho que passa a ir mais longe é novo, e o trecho antigo não conta como fechado', () => {
    const { paths } = compareScans(site({ grants: [] }), site());
    expect(paths.opened).toHaveLength(1);
    expect([paths.closed, paths.shortened]).toEqual([[], []]);
  });

  it('reconhece o encurtado também em arquivo sem o ID dos pontos', () => {
    const plain = ({ inventory: read, findings, attackPaths }: ComparableScan): ComparableScan => ({
      inventory: read,
      findings,
      attackPaths: attackPaths.map(({ id, title, severity, impact, steps, brokenBy }) => ({
        id, title, severity, impact, brokenBy, steps: steps.map(({ kind, label, detail }) => ({ kind, label, detail })),
      })),
    });
    expect(compareScans(plain(site()), site({ grants: [] })).paths.shortened).toHaveLength(1);
    const hidden = site({ firewallRules: [], unread: [{ id: '//teste/fw', name: 'fw', kind: 'firewall', part: 'resource' }] });
    expect(compareScans(plain(site()), hidden).paths.unverified).toHaveLength(1);
  });

  it('o mesmo caminho com porta mais perigosa piorou', () => {
    const https = site({ firewallRules: [firewall('fw', { allows: [tcp(443)] })] });
    expect(compareScans(https, site()).paths.worsened).toHaveLength(1);
    expect(compareScans(site(), https).paths.worsened).toEqual([]);
  });
});
