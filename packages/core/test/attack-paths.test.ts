import { describe, expect, it } from 'vitest';
import type { AccessGrant, AttackPath, ComputeInstance, Finding, FirewallAllow, FirewallRule, GrantPower, Inventory } from '@sentinela/core';
import { findAttackPaths, pathAfterFixes, pathsAfterFixes } from '@sentinela/core';
import {
  bucket, database, DEFAULT_ACCOUNT, EVERYTHING, firewall, grant, inventory, machine, NETWORK, PROJECT, publicMachine, tcp,
} from './builders.js';
import { fix, scan } from './fixes.js';

const EDITOR = grant(`serviceAccount:${DEFAULT_ACCOUNT}`, 'default-service-account', { role: 'roles/editor', broadRole: true });
const SITE = publicMachine('vm-site', { identity: { email: DEFAULT_ACCOUNT, isDefault: true, fullScope: true } });
const PLAIN = publicMachine('vm-simples');
const HIGH_PORTS: FirewallAllow = { protocol: 'tcp', ports: [{ from: 1024, to: 65535 }] };

const shop = (vm: ComputeInstance, rules: FirewallRule[], overrides: Partial<Inventory> = {}): Inventory =>
  inventory({ instances: [vm], firewallRules: rules, grants: [EDITOR], ...overrides });

/** "REGRA recurso" de cada achado que fecha o caminho. */
const closers = ({ brokenBy }: AttackPath, findings: readonly Finding[]): string[] =>
  brokenBy.map((id) => {
    const finding = findings.find((f) => f.id === id);
    return finding === undefined ? 'achado inexistente' : `${finding.ruleId} ${finding.resource.name}`;
  });

function only(input: Inventory): AttackPath & { readonly closers: string[] } {
  const { findings, paths } = scan(input);
  const [path] = paths;
  if (path === undefined || paths.length !== 1) throw new Error(`esperava um caminho, vieram ${paths.length}`);
  return { ...path, closers: closers(path, findings) };
}

describe('da internet ao projeto', () => {
  it('encadeia firewall, máquina, identidade e projeto', () => {
    const path = only(shop(SITE, [firewall('libera-tudo', { allows: [EVERYTHING] })]));
    expect(path.steps.map(({ kind, label }) => [kind, label])).toEqual([
      ['internet', 'Internet'],
      ['firewall', 'libera-tudo'],
      ['instance', 'vm-site'],
      ['identity', DEFAULT_ACCOUNT],
      ['project', 'loja'],
    ]);
    expect(path.title).toBe('Da internet ao controle do projeto, por qualquer porta de vm-site');
  });

  const IDENTITY = ['SEN-VM-001 vm-site', 'SEN-IAM-003 loja'];
  it.each<[string, FirewallAllow[], string, string[]]>([
    // Reduzir a regra ao site corrige a SEN-NET-001 e deixa o site como entrada.
    ['tudo aberto', [EVERYTHING], 'critica', IDENTITY],
    ['SSH', [tcp(22)], 'critica', ['SEN-NET-002 fw', 'SEN-NET-003 vm-site', ...IDENTITY]],
    ['MySQL', [tcp(3306)], 'critica', ['SEN-NET-004 fw', 'SEN-NET-003 vm-site', ...IDENTITY]],
    // Fechar só o SSH deixaria o MySQL, e o contrário também.
    ['SSH e MySQL', [tcp(22, 3306)], 'critica', ['SEN-NET-003 vm-site', ...IDENTITY]],
    // O site continua publicado com o SSH fechado ou atrás de um balanceador.
    ['SSH e site', [tcp(22, 443)], 'critica', IDENTITY],
    ['só o site', [tcp(443)], 'alta', IDENTITY],
  ])('gravidade e correções com %s', (_name, allows, severity, expected) => {
    const path = only(shop(SITE, [firewall('fw', { allows })]));
    expect(path.severity).toBe(severity);
    expect(path.closers).toEqual(expected);
  });

  it('com conta própria, quem fecha é o papel amplo dela', () => {
    const vm = publicMachine('vm', { identity: { email: 'app@example.com', isDefault: false, fullScope: true } });
    const editor = grant('serviceAccount:app@example.com', 'service-account', { role: 'roles/editor', broadRole: true });
    expect(only(shop(vm, [firewall('fw', { allows: [tcp(443)] })], { grants: [editor] })).closers).toEqual(['SEN-IAM-003 loja']);
  });

  it('com dois papéis amplos na mesma conta, não promete que tirar um resolve', () => {
    const owner = { ...EDITOR, role: 'roles/owner' };
    expect(only(shop(SITE, [firewall('fw', { allows: [tcp(443)] })], { grants: [EDITOR, owner] })).closers).toEqual(['SEN-VM-001 vm-site']);
  });

  it('somar um papel amplo não esconde o caminho: ele aparece sem conserto único e diz que é preciso tirar todos', () => {
    const app = { email: 'app@example.com', isDefault: false, fullScope: true };
    const roles = ['roles/editor', 'roles/owner'].map((role) => grant(`serviceAccount:${app.email}`, 'service-account', { role, broadRole: true }));
    const vm = publicMachine('vm', { identity: app });
    const rule = [firewall('fw', { allows: [tcp(443)] })];
    const [one, two] = [only(shop(vm, rule, { grants: roles.slice(0, 1) })), only(shop(vm, rule, { grants: roles }))];
    expect([two.id, two.severity]).toEqual([one.id, one.severity]);
    expect(two.brokenBy).toEqual([]);
    expect(two.brokenByTogether?.map((group) => group.length)).toEqual([2]);
    expect(two.impact).toContain('é preciso tirar todos');
    expect(pathAfterFixes(two, new Set(two.brokenByTogether?.[0]))).toBeUndefined();
  });

  describe('conta que age por outra', () => {
    const app = { email: 'app@example.com', isDefault: false, fullScope: true };
    const vm = publicMachine('vm', { identity: app });
    const site = [firewall('fw', { allows: [tcp(443)] })];
    const key = grant(`serviceAccount:${app.email}`, 'service-account', { role: 'roles/x.key', power: 'impersonate' });
    const target = { ...EDITOR, memberProject: 'same' as const };
    const reach = (...grants: Inventory['grants']) => scan(shop(vm, site, { grants })).paths;

    it('chega ao projeto pela conta que tem o papel amplo', () => {
      const path = only(shop(vm, site, { grants: [key, target] }));
      expect(path.steps.map(({ label }) => label)).toEqual(['Internet', 'fw', 'vm', app.email, DEFAULT_ACCOUNT, 'loja']);
      expect(path.closers).toEqual(['SEN-IAM-005 loja', 'SEN-IAM-003 loja']);
    });

    it('criar máquina e pôr outra conta nela também chega ao projeto', () => {
      const attach = { ...key, power: 'attach' as const };
      const creator = grant(`serviceAccount:${app.email}`, 'service-account', { role: 'roles/x.maquinas', createsMachines: true });
      const [path] = reach(attach, creator, target);
      expect(path?.steps.map(({ label }) => label)).toEqual(['Internet', 'fw', 'vm', app.email, DEFAULT_ACCOUNT, 'loja']);
      expect(path?.steps[4]?.detail).toContain('máquina nova');
      expect(path?.brokenBy).toHaveLength(2);
      expect(reach(creator, target)).toEqual([]);
      // O escopo que só cria máquinas basta para isto, mas não para gerar credencial direto.
      const limited = { ...vm, identity: { ...app, fullScope: false, canCreateMachines: true } };
      const from = (...grants: Inventory['grants']) => scan(shop(limited, site, { grants })).paths;
      expect(from(attach, creator, target)).toHaveLength(1);
      expect(from(key, target)).toEqual([]);
      expect(from(attach, target)).toEqual([]);
    });

    const everyoneHasKey = grant('principalSet://x/type/ServiceAccount', 'service-account', { role: 'roles/x.key', power: 'impersonate', everyServiceAccount: true });

    it('se qualquer conta do projeto pode agir pela conta com Editor, trocar a da máquina não resolve', () => {
      const path = only(shop(SITE, site, { grants: [target, everyoneHasKey] }));
      expect(path.closers).toEqual(['SEN-IAM-003 loja']);
      const renewed = { ...SITE, identity: { email: 'nova@example.com', isDefault: false, fullScope: true } };
      expect(scan(shop(renewed, site, { grants: [target, everyoneHasKey] })).paths.map(({ steps }) => steps.length)).toEqual([6]);
    });

    it('com escopo só de máquinas, a conta recria a máquina com ela mesma e sem limite', () => {
      const limited = { ...vm, identity: { ...app, fullScope: false, canCreateMachines: true } };
      const own = (role: string, overrides: Partial<AccessGrant>) => grant(`serviceAccount:${app.email}`, 'service-account', { role, ...overrides });
      const policy = own('roles/x.politica', { power: 'policy', broadRole: true });
      const attach = own('roles/x.usa', { power: 'attach' });
      const creator = own('roles/x.maquinas', { createsMachines: true });
      const ssh = [firewall('fw', { allows: [tcp(22)] })];
      const path = only(shop(limited, ssh, { grants: [policy, attach, creator] }));
      expect(path.severity).toBe('critica');
      expect(path.steps.map(({ label }) => label)).toEqual(['Internet', 'fw', 'vm', app.email, 'loja']);
      expect(path.closers).toEqual(['SEN-NET-002 fw', 'SEN-NET-003 vm', 'SEN-IAM-005 loja', 'SEN-IAM-003 loja']);
      for (const grants of [[policy, attach], [policy, creator], [attach, creator]]) {
        expect(only(shop(limited, ssh, { grants })).steps.at(-1)?.kind).toBe('instance');
      }
    });

    it('papel das contas deste projeto não vale para conta de fora, e o das contas de fora não vale para as deste', () => {
      const everyone = (overrides: Partial<AccessGrant>) => grant('principalSet://x/type/ServiceAccount', 'service-account', { role: 'roles/editor', broadRole: true, ...overrides });
      const members = ['@loja.iam.gserviceaccount.com', '1-compute@developer.gserviceaccount.com'];
      const from = (email: string) => {
        const foreign = { ...vm, identity: { email, isDefault: false, fullScope: true } };
        return scan(shop(foreign, site, { grants: [everyone({ everyServiceAccount: true, accountsOfProject: members })] })).paths.length;
      };
      expect(from('robo@loja.iam.gserviceaccount.com')).toBe(1);
      expect(from('1-compute@developer.gserviceaccount.com')).toBe(1);
      expect(from('robo@outro.iam.gserviceaccount.com')).toBe(0);
      expect(from('11-compute@developer.gserviceaccount.com')).toBe(0);
      expect(reach(key, everyone({ memberProject: 'other' }))).toEqual([]);
    });

    it('no conjunto de contas da organização, a conta de fora segue contando mesmo com um papel próprio', () => {
      // Sem a lista de contas não dá para saber quem está no conjunto: um papel de leitura não pode apagar o caminho.
      const organization = grant('principalSet://x/type/ServiceAccount', 'service-account', { role: 'roles/editor', broadRole: true, everyServiceAccount: true });
      const reader = grant(`serviceAccount:${app.email}`, 'service-account', { role: 'roles/viewer', memberProject: 'other' });
      const project = { ...organization, accountsOfProject: ['@loja.iam.gserviceaccount.com'] };
      expect(reach(organization).map(({ steps }) => steps.at(-1)?.kind)).toEqual(['project']);
      expect(reach(reader, organization).map(({ steps }) => steps.at(-1)?.kind)).toEqual(['project']);
      expect(reach(reader, project)).toEqual([]);
      // Com Editor próprio também, tirar só ele não fecha o caminho.
      const editor = { ...reader, role: 'roles/editor', broadRole: true };
      expect(reach(editor, organization)[0]?.brokenBy).toEqual([]);
    });

    it('conta de fora que age pelas deste projeto chega ao papel dado a todas elas', () => {
      const guestKey = { ...key, memberProject: 'other' as const };
      const accountsOfProject = ['@loja.iam.gserviceaccount.com'];
      const everyone = grant('principalSet://x/type/ServiceAccount', 'service-account', { role: 'roles/editor', broadRole: true, everyServiceAccount: true, accountsOfProject });
      const [path] = reach(guestKey, everyone);
      expect(path?.steps[4]?.label).toBe('qualquer conta de serviço do projeto');
    });

    it('não inventa caminho quando a permissão não alcança', () => {
      expect(reach(key)).toEqual([]);
      expect(reach(key, { ...target, memberProject: 'other' })).toEqual([]);
      expect(reach(key, grant('user:ana@example.com', 'user', { role: 'roles/owner', broadRole: true }))).toEqual([]);
      expect(reach({ ...key, power: 'attach' }, target)).toEqual([]);
    });

    it('com papel amplo próprio também, tirar um dos dois não basta', () => {
      const own = grant(`serviceAccount:${app.email}`, 'service-account', { role: 'roles/editor', broadRole: true });
      const [path] = reach(key, target, own);
      expect(path?.steps).toHaveLength(5);
      expect(path?.brokenBy).toEqual([]);
      expect(path?.brokenByTogether).toHaveLength(2);
    });
  });

  it('papel dado a todas as contas do projeto vale para a da máquina, e trocar a conta não resolve', () => {
    const everyone = grant('principalSet://x/type/ServiceAccount', 'service-account', { role: 'roles/editor', broadRole: true, everyServiceAccount: true });
    expect(only(shop(SITE, [firewall('fw', { allows: [tcp(443)] })], { grants: [everyone] })).closers).toEqual(['SEN-IAM-003 loja']);
  });

  it('escopo que só cria máquinas chega ao projeto se o papel também deixar criar', () => {
    const vm = { ...SITE, identity: { email: DEFAULT_ACCOUNT, isDefault: true, fullScope: false, canCreateMachines: true } };
    const end = (power: GrantPower) => only(shop(vm, [firewall('fw', { allows: [tcp(22)] })], { grants: [{ ...EDITOR, power }] })).steps.at(-1)?.kind;
    expect(end('full')).toBe('project');
    expect(end('policy')).toBe('instance');
  });

  it.each<[string, Partial<Inventory>]>([
    ['a conta não tem papel amplo', { grants: [{ ...EDITOR, broadRole: false }] }],
    ['o papel amplo é de outra conta com final igual', { grants: [{ ...EDITOR, member: `serviceAccount:1${DEFAULT_ACCOUNT}` }] }],
    ['o escopo da máquina limita a conta', { instances: [{ ...SITE, identity: { email: DEFAULT_ACCOUNT, isDefault: true, fullScope: false } }] }],
    ['a máquina não tem identidade', { instances: [{ ...SITE, identity: undefined }] }],
  ])('para na máquina quando %s', (_name, overrides) => {
    const path = only(shop(SITE, [firewall('fw', { allows: [tcp(22)] })], overrides));
    expect(path.steps.at(-1)?.kind).toBe('instance');
    expect(scan(shop(SITE, [firewall('fw', { allows: [tcp(443)] })], overrides)).paths).toEqual([]);
  });
});

describe('da internet à máquina', () => {
  it('é menos grave que chegar ao projeto e não depende da identidade', () => {
    const path = only(shop(PLAIN, [firewall('libera-ssh', { allows: [tcp(22, 443)] })]));
    expect(path).toMatchObject({ severity: 'alta', title: 'Da internet ao controle da máquina, pela administração remota de vm-simples' });
    expect(path.closers).toEqual(['SEN-NET-002 libera-ssh', 'SEN-NET-003 vm-simples']);
  });

  it('aparece quando só a identidade é corrigida: a máquina segue exposta', () => {
    const before = shop(SITE, [firewall('fw', { allows: [tcp(22)] })]);
    const [identity] = scan(before).findings.filter(({ ruleId }) => ruleId === 'SEN-IAM-003');
    if (identity === undefined) throw new Error('faltou o achado da identidade');
    expect(only(before).steps).toHaveLength(5);
    expect(only(fix(before, identity)).steps.map(({ kind }) => kind)).toEqual(['internet', 'firewall', 'instance']);
  });

  it('reduzir a regra que libera tudo ao site não fecha o caminho até o projeto, e ninguém promete que fecha', () => {
    const before = scan(shop(SITE, [firewall('fw', { allows: [EVERYTHING] })]));
    const after = scan(shop(SITE, [firewall('fw', { allows: [tcp(443)] })]));
    const everything = before.findings.find(({ ruleId }) => ruleId === 'SEN-NET-001');
    if (everything === undefined) throw new Error('faltou a SEN-NET-001');
    expect(after.findings.map(({ id }) => id)).not.toContain(everything.id);
    expect(after.paths.map(({ id }) => id)).toEqual(before.paths.map(({ id }) => id));
    expect(pathsAfterFixes(before.paths, new Set([everything.id]))).toHaveLength(1);
  });

  it('conta um caminho por regra e máquina', () => {
    const rules = [firewall('a', { allows: [tcp(22)] }), firewall('b', { allows: [tcp(3389)] })];
    const { paths } = scan(inventory({ instances: [PLAIN, publicMachine('vm-2')], firewallRules: rules }));
    expect(new Set(paths.map(({ id }) => id)).size).toBe(4);
  });

  it('SSH e banco na mesma regra só fecham juntos', () => {
    const path = only(shop(PLAIN, [firewall('fw', { allows: [tcp(22, 3306)] })]));
    expect(path.closers).toEqual(['SEN-NET-003 vm-simples']);
    const [group = []] = path.brokenByTogether ?? [];
    expect(pathAfterFixes(path, new Set(group.slice(0, 1)))).toBe(path);
    expect(pathAfterFixes(path, new Set(group))).toBeUndefined();
  });

  it('avisa também quando a máquina desligada guarda o endereço', () => {
    const path = only(shop({ ...PLAIN, stopped: true }, [firewall('fw', { allows: [tcp(22)] })]));
    expect(path.steps.at(-1)?.detail).toContain('quando a máquina estiver ligada');
  });

  it('avisa que a máquina desligada só fica exposta quando ligar', () => {
    const path = only(shop({ ...PLAIN, publicIps: [] }, [firewall('fw', { allows: [tcp(22)] })]));
    expect(path.steps.at(-1)?.detail).toContain('quando a máquina estiver ligada');
  });
});

describe('alcance pelo firewall', () => {
  const ssh = (overrides: Partial<FirewallRule> = {}) => firewall('libera-ssh', { allows: [tcp(22)], ...overrides });
  const deny = (overrides: Partial<FirewallRule> = {}) => firewall('bloqueia', { denies: [tcp(22)], priority: 900, ...overrides });
  const reaches = (vm: ComputeInstance, ...rules: FirewallRule[]) => scan(shop(vm, rules)).paths.length > 0;
  const tagged = { ...PLAIN, tags: ['site'] };
  const ownAccount = { ...PLAIN, identity: { email: 'app@example.com', isDefault: false, fullScope: true } };
  const ipv6 = { ...PLAIN, publicIps: ['2001:db8::10'] };
  const both = { ...PLAIN, publicIps: ['203.0.113.10', '2001:db8::10'] };
  const OTHER_NETWORK = 'projects/teste-123/global/networks/interna';

  const twoNics: ComputeInstance = {
    ...both,
    networks: [NETWORK, OTHER_NETWORK],
    publicInterfaces: [{ network: NETWORK, versions: ['ipv4'] }, { network: OTHER_NETWORK, versions: ['ipv6'] }],
  };
  const sleeping: ComputeInstance = { ...ipv6, stopped: true, publicInterfaces: [{ network: NETWORK, versions: ['ipv4', 'ipv6'] }] };

  it.each<[string, boolean, ComputeInstance, FirewallRule[]]>([
    ['regra para a rede toda', true, PLAIN, [ssh()]],
    ['máquina sem IP público', false, machine('vm'), [ssh()]],
    ['regra de outra rede', false, PLAIN, [ssh({ network: OTHER_NETWORK })]],
    ['regra desativada', false, PLAIN, [ssh({ disabled: true })]],
    ['regra de saída', false, PLAIN, [ssh({ direction: 'egress' })]],
    ['origem conhecida', false, PLAIN, [ssh({ sourceRanges: ['198.51.100.0/24'] })]],
    ['só UDP', false, PLAIN, [ssh({ allows: [{ protocol: 'udp', ports: 'all' }] })]],
    ['etiqueta igual', true, tagged, [ssh({ targetTags: ['banco', 'site'] })]],
    ['etiqueta diferente', false, tagged, [ssh({ targetTags: ['banco'] })]],
    ['máquina sem a etiqueta', false, PLAIN, [ssh({ targetTags: ['site'] })]],
    ['conta de serviço igual', true, ownAccount, [ssh({ targetServiceAccounts: ['app@example.com'] })]],
    ['conta de serviço diferente', false, ownAccount, [ssh({ targetServiceAccounts: ['outra@example.com'] })]],

    ['origem em quatro pedaços que somam a internet', true, PLAIN, [ssh({ sourceRanges: ['0.0.0.0/2', '64.0.0.0/2', '128.0.0.0/2', '192.0.0.0/2'] })]],
    ['bloqueio que deixa menos que um /8', false, PLAIN, [ssh({ sourceRanges: ['8.0.0.0/8'] }), deny({ sourceRanges: ['8.0.0.0/16'] })]],
    ['origem num /8 com pedaço reservado', true, PLAIN, [ssh({ sourceRanges: ['192.0.0.0/8'] })]],
    ['origem num /8 com pedaço reservado, com um bloqueio só na parte reservada', true, PLAIN, [ssh({ sourceRanges: ['192.0.0.0/8'] }), deny({ sourceRanges: ['192.168.0.0/16'] })]],
    ['origem num /8 com pedaço reservado, com parte da internet dele bloqueada', false, PLAIN, [ssh({ sourceRanges: ['192.0.0.0/8'] }), deny({ sourceRanges: ['192.10.0.0/16'] })]],
    ['bloqueio de exatamente a origem aberta', false, PLAIN, [ssh({ sourceRanges: ['8.0.0.0/7'] }), deny({ sourceRanges: ['8.0.0.0/8', '9.0.0.0/8'] })]],
    ['bloqueio só para o destino de outra máquina', true, PLAIN, [ssh(), deny({ limitedDestination: true })]],
    ['bloqueio na rede de outra placa', true, twoNics, [ssh(), deny({ network: OTHER_NETWORK, denies: [EVERYTHING] })]],
    ['liberação de IPv6 na placa que só tem IPv4', false, twoNics, [ssh({ sourceRanges: ['::/0'] })]],
    ['liberação de IPv6 na placa que tem IPv6', true, twoNics, [ssh({ sourceRanges: ['::/0'], network: OTHER_NETWORK })]],
    ['IPv4 temporário de máquina desligada que guarda o IPv6', true, sleeping, [ssh()]],

    ['bloqueio mais forte', false, PLAIN, [ssh(), deny()]],
    ['bloqueio empatado vence', false, PLAIN, [ssh(), deny({ priority: 1000 })]],
    ['bloqueio mais fraco', true, PLAIN, [ssh(), deny({ priority: 1001 })]],
    ['bloqueio de todos os protocolos', false, PLAIN, [ssh(), deny({ denies: [EVERYTHING] })]],
    ['bloqueio de todo o TCP', false, PLAIN, [ssh(), deny({ denies: [{ protocol: 'tcp', ports: 'all' }] })]],
    ['bloqueio da internet em duas metades', false, PLAIN, [ssh(), deny({ sourceRanges: ['0.0.0.0/1', '128.0.0.0/1'] })]],
    ['duas regras que bloqueiam metade cada', false, PLAIN, [ssh(), deny({ sourceRanges: ['0.0.0.0/1'] }), firewall('b2', { denies: [tcp(22)], priority: 1, sourceRanges: ['128.0.0.0/1'] })]],
    ['bloqueio de só metade da internet', true, PLAIN, [ssh(), deny({ sourceRanges: ['0.0.0.0/1'] })]],
    ['bloqueio de outra porta', true, PLAIN, [ssh(), deny({ denies: [tcp(3389)] })]],
    ['bloqueio só de UDP', true, PLAIN, [ssh(), deny({ denies: [{ protocol: 'udp', ports: 'all' }] })]],
    ['bloqueio de parte da internet', true, PLAIN, [ssh(), deny({ sourceRanges: ['198.51.100.0/24'] })]],
    ['bloqueio desativado', true, PLAIN, [ssh(), deny({ disabled: true })]],
    ['bloqueio de saída', true, PLAIN, [ssh(), deny({ direction: 'egress' })]],
    ['bloqueio em outra rede', true, PLAIN, [ssh(), deny({ network: OTHER_NETWORK })]],
    ['bloqueio para outra etiqueta', true, tagged, [ssh(), deny({ targetTags: ['banco'] })]],
    ['bloqueio para esta etiqueta', false, tagged, [ssh(), deny({ targetTags: ['site'] })]],
    ['bloqueio de uma das portas perigosas', true, PLAIN, [ssh({ allows: [tcp(22, 3389)] }), deny()]],
    ['bloqueios que se somam', false, PLAIN, [ssh({ allows: [tcp(22, 3389)] }), deny(), firewall('b2', { denies: [tcp(3389)], priority: 1 })]],

    ['liberação de IPv6 para máquina só com IPv4', false, PLAIN, [ssh({ sourceRanges: ['::/0'] })]],
    ['liberação de IPv6 para máquina com IPv6', true, ipv6, [ssh({ sourceRanges: ['::/0'] })]],
    ['liberação de IPv4 para máquina só com IPv6', false, ipv6, [ssh()]],
    ['bloqueio de IPv4 com IPv6 aberto', true, both, [ssh({ sourceRanges: ['0.0.0.0/0', '::/0'] }), deny()]],
    ['bloqueio das duas versões', false, both, [ssh({ sourceRanges: ['0.0.0.0/0', '::/0'] }), deny({ sourceRanges: ['0.0.0.0/0', '::/0'] })]],
  ])('%s: alcança = %s', (_name, expected, vm, rules) => {
    expect(reaches(vm, ...rules)).toBe(expected);
  });

  it('a regra que sobra depois do bloqueio é a única que vira caminho', () => {
    const strong = ssh({ priority: 100 });
    const weak = firewall('ssh-antiga', { allows: [tcp(22)] });
    expect(only(shop(PLAIN, [strong, deny(), weak])).steps[1]?.label).toBe('libera-ssh');
  });

  it('descreve só as portas que continuam abertas', () => {
    const door = (rules: FirewallRule[]) => only(shop(PLAIN, rules)).steps[1]?.detail;
    expect(door([firewall('tudo', { allows: [EVERYTHING] })])).toBe('Deixa entrar, vindo da internet, por todas as portas.');
    expect(door([firewall('tudo', { allows: [EVERYTHING] }), deny()])).toBe('Deixa entrar, vindo da internet, por portas 0 a 21 e portas 23 a 65535.');
    const nested = { protocol: 'tcp', ports: [{ from: 20, to: 100 }, { from: 30, to: 40 }] };
    expect(door([ssh({ allows: [nested] })])).toBe('Deixa entrar, vindo da internet, por portas 20 a 100.');
    expect(door([ssh({ allows: [tcp(443, 22), tcp(22, 8080)] })])).toBe('Deixa entrar, vindo da internet, por SSH (22), HTTPS (443) e porta 8080.');
    expect(door([ssh({ allows: [tcp(22, 80, 443, 3000, 5000, 8080)] })])).toBe('Deixa entrar, vindo da internet, por SSH (22), HTTP (80), HTTPS (443), porta 3000 e mais 2.');
  });
});

describe('direto aos dados', () => {
  const PUBLIC_READ = [{ role: 'roles/storage.objectViewer', member: 'allUsers' }];

  it('bucket público', () => {
    const path = only(inventory({ buckets: [bucket('fotos', { publicGrants: PUBLIC_READ, publicAccessPrevention: 'not-enforced' })] }));
    expect(path).toMatchObject({ severity: 'critica', title: 'Da internet aos arquivos de fotos' });
    expect(path.steps.map(({ kind }) => kind)).toEqual(['internet', 'bucket']);
    expect(path.closers).toEqual(['SEN-STO-001 fotos', 'SEN-STO-002 fotos']);
  });

  it.each<[string, string[], string, string]>([
    ['só leitura', ['roles/storage.objectViewer', 'roles/storage.legacyBucketReader'], 'pode vazar sem', 'vê o que está guardado'],
    ['só envio, que não deixa ver nem trocar', ['roles/storage.objectCreator'], 'encher o bucket', 'envia arquivos'],
    ['leitura e envio', ['roles/storage.objectViewer', 'roles/storage.objectCreator'], 'vazar ou ser alterado', 'pode incluir gravar'],
    ['controle dos arquivos', ['roles/storage.objectAdmin'], 'vazar ou ser alterado', 'pode incluir gravar'],
    ['papel personalizado, seja qual for o nome', ['projects/loja/roles/fotosViewer'], 'vazar ou ser alterado', 'pode incluir gravar'],
  ])('diz só o que o papel público permite: %s', (_name, roles, impact, arrival) => {
    const publicGrants = roles.map((role) => ({ role, member: 'allUsers' }));
    const path = only(inventory({ buckets: [bucket('b', { publicGrants })] }));
    expect(path.impact).toContain(impact);
    expect(path.steps.at(-1)?.detail).toContain(arrival);
  });

  it('banco de dados aberto para o mundo', () => {
    const path = only(inventory({ databases: [database('pedidos', { hasPublicIp: true, authorizedRanges: ['0.0.0.0/0'] })] }));
    expect(path).toMatchObject({ severity: 'critica', title: 'Da internet aos dados de pedidos' });
    expect(path.steps.map(({ kind }) => kind)).toEqual(['internet', 'database']);
    expect(path.closers).toEqual(['SEN-SQL-001 pedidos']);
  });

  it('recurso fechado não vira caminho', () => {
    const closed = inventory({
      buckets: [bucket('b', { publicAccessPrevention: 'not-enforced' })],
      databases: [database('sem-ip', { authorizedRanges: ['0.0.0.0/0'] }), database('escritorio', { hasPublicIp: true, authorizedRanges: ['198.51.100.0/24'] })],
    });
    expect(scan(closed).paths).toEqual([]);
  });
});

/** Todo tipo de porta contra todo tipo de identidade, para as correções se atrapalharem de verdade. */
const MESSY = inventory({
  grants: [
    EDITOR,
    grant('serviceAccount:app@example.com', 'service-account', { role: 'roles/editor', broadRole: true }),
    grant('serviceAccount:app@example.com', 'service-account', { role: 'roles/owner', broadRole: true }),
    grant('user:dona@example.com', 'user', { role: 'roles/owner', broadRole: true }),
  ],
  instances: [
    SITE,
    PLAIN,
    publicMachine('vm-app', { identity: { email: 'app@example.com', isDefault: false, fullScope: true }, tags: ['app'], secureBoot: false }),
    publicMachine('vm-desligada', { identity: SITE.identity, publicIps: [], serialPortEnabled: true }),
  ],
  firewallRules: [
    firewall('tudo', { allows: [EVERYTHING], priority: 2000 }),
    firewall('ssh', { allows: [tcp(22)], logged: false }),
    firewall('mysql', { allows: [tcp(3306)] }),
    firewall('ssh-mysql', { allows: [tcp(22, 3306)] }),
    firewall('site', { allows: [tcp(443)] }),
    firewall('ssh-site', { allows: [tcp(22), tcp(443)] }),
    firewall('portas-altas', { allows: [HIGH_PORTS] }),
    firewall('bloqueia-rdp', { denies: [tcp(3389)], priority: 500, targetTags: ['app'] }),
  ],
  buckets: [
    bucket('fotos', { publicGrants: [{ role: 'roles/storage.objectViewer', member: 'allUsers' }], publicAccessPrevention: 'not-enforced', uniformAccess: false }),
    bucket('envios', { publicGrants: [{ role: 'roles/storage.objectCreator', member: 'allUsers' }] }),
  ],
  databases: [database('pedidos', { hasPublicIp: true, authorizedRanges: ['0.0.0.0/0'], requiresTls: false })],
  auditLogging: [{ resource: PROJECT, dataAccessLogged: false }],
});

/** O trajeto segue aberto se algum caminho ainda passa por todos os pontos dele, mesmo que agora vá mais longe. */
const isOpen = ({ steps }: AttackPath, now: readonly AttackPath[]): boolean =>
  now.some((other) => steps.every(({ kind, label }, i) => other.steps[i]?.kind === kind && other.steps[i]?.label === label));

describe('promessa de brokenBy', () => {
  const { findings, paths } = scan(MESSY);
  const afterFixing = findings.map((finding) => ({ finding, now: scan(fix(MESSY, finding)).paths }));
  const closersOf = (path: AttackPath) => afterFixing.filter(({ now }) => !isOpen(path, now)).map(({ finding }) => finding);

  it('o cenário tem os quatro tipos de caminho', () => {
    expect(new Set(paths.map(({ steps }) => steps.at(-1)?.kind))).toEqual(new Set(['project', 'instance', 'bucket', 'database']));
    expect(paths.length).toBeGreaterThan(20);
  });

  it.each(paths.map((path) => [`${path.title}, por ${path.steps[1]?.label}`, path] as const))('%s: qualquer correção listada fecha', (_name, path) => {
    expect(closersOf(path).map(({ id }) => id)).toEqual(expect.arrayContaining([...path.brokenBy]));
  });

  it('nenhuma outra correção fecharia sozinha', () => {
    for (const path of paths) {
      const omitted = closersOf(path).filter(({ id }) => !path.brokenBy.includes(id));
      // Dois ficam de fora de propósito. O IP público: a orientação manda publicar o mesmo serviço por um
      // balanceador, que o inventário não mostra. E a regra que libera tudo: aqui o conserto troca a origem, mas
      // quem só reduz as portas segue a orientação e continua com o site aberto. Dizer que fechou seria falso.
      expect(omitted.map(({ ruleId }) => ruleId).filter((ruleId) => !['SEN-NET-001', 'SEN-NET-003'].includes(ruleId))).toEqual([]);
      if (omitted.length > 0) expect(['site', 'ssh-site', 'portas-altas', 'tudo']).toContain(path.steps[1]?.label);
    }
  });

  it('todo caminho sem conserto único diz quais corrigir juntos', () => {
    for (const path of paths.filter(({ brokenBy }) => brokenBy.length === 0)) {
      const groups = path.brokenByTogether ?? [];
      expect(groups.length).toBeGreaterThan(0);
      for (const group of groups) {
        const fixed = findings.filter(({ id }) => group.includes(id)).reduce(fix, MESSY);
        expect(isOpen(path, scan(fixed).paths)).toBe(false);
      }
    }
  });

  it('sem achado para corrigir, o caminho continua à vista', () => {
    const blind = findAttackPaths(MESSY, []);
    expect(blind.map(({ id }) => id).toSorted()).toEqual(paths.map(({ id }) => id).toSorted());
    expect(blind.flatMap(({ brokenBy }) => brokenBy)).toEqual([]);
  });

  it.each(findings.map((finding) => [`${finding.ruleId} ${finding.resource.name}`, finding] as const))(
    'simular o conserto de %s não promete mais do que varrer de novo',
    (_name, finding) => {
      const simulated = new Set(pathsAfterFixes(paths, new Set([finding.id])).map(({ id }) => id));
      const real = scan(fix(MESSY, finding)).paths.map(({ id }) => id);
      expect(real.filter((id) => !simulated.has(id))).toEqual([]);
    },
  );
});

describe('identificação e ordem', () => {
  const ids = (input: Inventory) => scan(input).paths.map(({ id }) => id);

  it('o ID não muda com a data, com a ordem dos recursos nem com as portas da regra', () => {
    const shuffled = {
      ...MESSY,
      collectedAt: '2026-06-01T00:00:00.000Z',
      grants: MESSY.grants.toReversed(),
      instances: MESSY.instances.toReversed(),
      firewallRules: MESSY.firewallRules.toReversed(),
      buckets: MESSY.buckets.toReversed(),
    };
    expect(ids(shuffled).toSorted()).toEqual(ids(MESSY).toSorted());
    const site = (allows: FirewallAllow[]) => ids(shop(SITE, [firewall('fw', { allows })]));
    expect(site([tcp(443)])).toEqual(site([EVERYTHING]));
  });

  it('cada caminho tem um ID só dele', () => {
    expect(new Set(ids(MESSY)).size).toBe(ids(MESSY).length);
  });

  it('começa pelo mais grave e, em empate, pelo que vai mais longe', () => {
    const { paths } = scan(MESSY);
    const rank = { critica: 0, alta: 1, media: 2, baixa: 3 };
    const expected = paths.toSorted((a, b) => rank[a.severity] - rank[b.severity] || b.steps.length - a.steps.length);
    expect(paths).toEqual(expected);
    expect(paths[0]).toMatchObject({ severity: 'critica', steps: { length: 5 } });
  });
});
