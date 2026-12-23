import { describe, expect, it } from 'vitest';
import type { FirewallAllow, FirewallRule, GrantPower, Inventory, MemberType, Severity } from '@sentinela/core';
import { atOrAbove, evaluate, RULE_CATALOG, RULES, summarize, toBigQueryRow, toNdjson } from '@sentinela/core';
import {
  accountKey, bucket, database, DEFAULT_ACCOUNT, EVERYTHING, firewall, grant, inventory, machine, PROJECT, publicMachine, ref, tcp,
} from './builders.js';
import { fix } from './fixes.js';

const ruleIds = (input: Inventory): string[] => evaluate(input).map((f) => f.ruleId);
const opening = (allows: FirewallAllow[], overrides: Partial<FirewallRule> = {}): Inventory =>
  inventory({ firewallRules: [firewall('fw', { allows, ...overrides })] });

it('um ambiente bem configurado não tem achado', () => {
  const tidy = inventory({
    grants: [grant('group:suporte@example.com', 'group')],
    instances: [machine('vm', { identity: { email: 'vm@example.com', isDefault: false, fullScope: true } })],
    firewallRules: [firewall('fw', { allows: [tcp(443)] })],
    buckets: [bucket('b')],
    databases: [database('db')],
    serviceAccountKeys: [accountKey('2025-12-01T00:00:00Z')],
    auditLogging: [{ resource: PROJECT, dataAccessLogged: true }],
  });
  expect(evaluate(tidy)).toEqual([]);
});

describe('regras de IAM', () => {
  const granted = (memberType: MemberType, broadRole: boolean) => inventory({ grants: [grant('m', memberType, { broadRole })] });

  it('separa pessoa, conta de serviço e público', () => {
    expect(ruleIds(granted('user', true))).toEqual(['SEN-IAM-002']);
    expect(ruleIds(granted('default-service-account', true))).toEqual(['SEN-IAM-003']);
    expect(ruleIds(granted('public', false))).toEqual(['SEN-IAM-001']);
  });

  it('ignora papel específico', () => {
    expect(ruleIds(granted('user', false))).toEqual([]);
  });

  it('gera IDs distintos para duas pessoas com o mesmo papel no mesmo projeto', () => {
    const owners = ['user:a@example.com', 'user:b@example.com'].map((member) => grant(member, 'user', { role: 'roles/owner', broadRole: true }));
    expect(new Set(evaluate(inventory({ grants: owners })).map((f) => f.id)).size).toBe(2);
  });

  it.each([
    ['com 90 dias', '2025-10-03T00:00:00Z', []],
    ['com 90 dias e 23 horas', '2025-10-02T01:00:00Z', []],
    ['com 91 dias', '2025-10-02T00:00:00Z', ['SEN-IAM-004']],
    ['criada em outro fuso', '2025-10-01T21:00:00-03:00', ['SEN-IAM-004']],
  ])('mede a idade da chave pela data da varredura: %s', (_name, createdAt, expected) => {
    expect(ruleIds(inventory({ serviceAccountKeys: [accountKey(createdAt)] }))).toEqual(expected);
  });

  it('diz de quem é a chave e há quantos dias existe', () => {
    const [finding] = evaluate(inventory({ serviceAccountKeys: [accountKey('2025-01-01T00:00:00Z')] }));
    expect(finding?.detail).toContain('app@example.com. Foi criada há 365 dias');
  });

  const TOKEN_CREATOR = 'roles/iam.serviceAccountTokenCreator';
  const ACT_AS = 'roles/iam.serviceAccountUser';
  it.each<[string, Parameters<typeof grant>, string[]]>([
    ['pessoa que gera token', ['user:a@example.com', 'user', { role: TOKEN_CREATOR }], ['SEN-IAM-005']],
    ['conta que age como outra', ['serviceAccount:app@example.com', 'service-account', { role: ACT_AS }], ['SEN-IAM-005']],
    ['agente interno do provedor', ['serviceAccount:agente@example.com', 'provider-managed', { role: TOKEN_CREATOR }], []],
    ['público, que já é a SEN-IAM-001', ['allUsers', 'public', { role: ACT_AS }], ['SEN-IAM-001']],
    ['outro papel de IAM', ['user:a@example.com', 'user', { role: 'roles/iam.serviceAccountViewer' }], []],
    ['só numa conta, não no projeto', ['user:a@example.com', 'user', { role: ACT_AS, resource: ref('service-account-key', 'app') }], []],
  ])('agir como qualquer conta de serviço: %s', (_name, args, expected) => {
    expect(ruleIds(inventory({ grants: [grant(...args)] }))).toEqual(expected);
  });
});

describe('papéis que dão mais do que o nome diz', () => {
  const holding = (power: GrantPower, memberType: MemberType = 'user') =>
    evaluate(inventory({ grants: [grant('m', memberType, { role: 'roles/x', power, broadRole: power === 'full' || power === 'policy' })] }));

  it.each<[GrantPower, MemberType, string]>([
    ['full', 'user', 'SEN-IAM-002'],
    ['policy', 'user', 'SEN-IAM-002'],
    ['policy', 'service-account', 'SEN-IAM-003'],
    ['impersonate', 'user', 'SEN-IAM-005'],
    ['attach', 'service-account', 'SEN-IAM-005'],
  ])('%s para %s é %s', (power, memberType, ruleId) => {
    expect(holding(power, memberType).map((f) => f.ruleId)).toEqual([ruleId]);
  });

  it('explica que mudar a política basta para controlar tudo', () => {
    expect(holding('policy')[0]?.detail).toContain('pode dar a si o controle total');
  });
});

describe('dono do projeto', () => {
  const owner = (member: string, memberType: MemberType = 'user', role = 'roles/owner') => grant(member, memberType, { role, broadRole: true });
  const severities = (...grants: ReturnType<typeof grant>[]) => evaluate(inventory({ grants })).map(({ severity }) => severity);
  const ANA = owner('user:ana@example.com');

  it('uma só pessoa dona é o normal, e o texto manda manter', () => {
    const [finding] = evaluate(inventory({ grants: [ANA] }));
    expect(finding?.severity).toBe('baixa');
    expect(finding?.detail).toContain('Mantenha, desde que você a reconheça');
  });

  it.each<[string, ReturnType<typeof grant>[], Severity[]]>([
    ['duas pessoas', [ANA, owner('user:bia@example.com')], ['alta', 'alta']],
    ['uma pessoa e um grupo', [ANA, owner('group:ti@example.com', 'group')], ['alta', 'alta']],
    ['só um grupo, que pode ter muita gente', [owner('group:ti@example.com', 'group')], ['alta']],
    ['a mesma pessoa pelo papel novo e pelo antigo', [ANA, owner('user:ana@example.com', 'user', 'roles/admin')], ['baixa', 'baixa']],
    ['outra pessoa com Editor', [ANA, owner('user:bia@example.com', 'user', 'roles/editor')], ['alta', 'baixa']],
    ['a única dona, que também tem Editor', [ANA, owner('user:ana@example.com', 'user', 'roles/editor')], ['baixa', 'baixa']],
    ['a única dona, que também age por outras contas', [ANA, grant('user:ana@example.com', 'user', { role: 'roles/iam.serviceAccountTokenCreator' })], ['baixa', 'baixa']],
    ['a única dona e outra pessoa que age por outras contas', [ANA, grant('user:bia@example.com', 'user', { role: 'roles/iam.serviceAccountTokenCreator' })], ['alta', 'baixa']],
    ['uma só pessoa, mas Editor', [owner('user:ana@example.com', 'user', 'roles/editor')], ['alta']],
  ])('%s', (_name, grants, expected) => {
    expect(severities(...grants)).toEqual(expected);
  });
});

describe('regras de firewall', () => {
  it.each<[string, FirewallAllow[], string[]]>([
    ['todos os protocolos', [EVERYTHING], ['SEN-NET-001']],
    ['TCP sem porta definida', [{ protocol: 'tcp', ports: 'all' }], ['SEN-NET-001']],
    ['TCP 0-65535', [{ protocol: 'tcp', ports: [{ from: 0, to: 65535 }] }], ['SEN-NET-001']],
    ['TCP 1-65535, a forma mais comum de escrever tudo', [{ protocol: 'tcp', ports: [{ from: 1, to: 65535 }] }], ['SEN-NET-001']],
    ['TCP em duas metades', [{ protocol: 'tcp', ports: [{ from: 0, to: 32767 }] }, { protocol: 'tcp', ports: [{ from: 32768, to: 65535 }] }], ['SEN-NET-001']],
    ['TCP 2-65535', [{ protocol: 'tcp', ports: [{ from: 2, to: 65535 }] }], ['SEN-NET-001']],
    ['todas menos SSH', [{ protocol: 'tcp', ports: [{ from: 0, to: 21 }, { from: 23, to: 65535 }] }], ['SEN-NET-001']],
    ['metade das portas, escrita duas vezes', [{ protocol: 'tcp', ports: [{ from: 30000, to: 65535 }, { from: 30000, to: 65535 }] }], []],
    ['Docker', [tcp(2375)], ['SEN-NET-002']],
    ['NFS', [tcp(2049)], ['SEN-NET-002']],
    ['etcd e Memcached', [tcp(2379, 11211)], ['SEN-NET-004']],
    ['Telnet, SMB, VNC, WinRM e Kubernetes', [tcp(23, 445, 5900, 5985, 5986, 10250)], ['SEN-NET-002']],
    ['tudo e mais SSH e MySQL', [EVERYTHING, tcp(22, 3306)], ['SEN-NET-001']],
    ['SSH dentro de uma faixa', [{ protocol: 'tcp', ports: [{ from: 20, to: 25 }] }], ['SEN-NET-002']],
    ['RDP', [tcp(3389)], ['SEN-NET-002']],
    ['PostgreSQL', [tcp(5432)], ['SEN-NET-004']],
    ['SSH e Redis', [tcp(22), tcp(6379)], ['SEN-NET-002', 'SEN-NET-004']],
    ['só HTTPS', [tcp(443)], []],
    ['UDP na porta 22', [{ protocol: 'udp', ports: [{ from: 22, to: 22 }] }], []],
    ['UDP na porta 3306', [{ protocol: 'udp', ports: [{ from: 3306, to: 3306 }] }], []],
    ['ICMP', [{ protocol: 'icmp', ports: 'all' }], []],
  ])('%s', (_name, allows, expected) => {
    expect(ruleIds(opening(allows))).toEqual(expected);
  });

  it.each<[string, Partial<FirewallRule>, number]>([
    ['regra desativada', { disabled: true }, 0],
    ['regra de saída', { direction: 'egress' }, 0],
    ['origem restrita', { sourceRanges: ['35.235.240.0/20'] }, 0],
    ['metade da internet', { sourceRanges: ['128.0.0.0/1'] }, 1],
    ['internet em quatro pedaços', { sourceRanges: ['0.0.0.0/2', '64.0.0.0/2', '128.0.0.0/2', '192.0.0.0/2'] }, 1],
    ['uma faixa pública /8', { sourceRanges: ['8.0.0.0/8'] }, 1],
    ['um /8 com um pedaço reservado', { sourceRanges: ['192.0.0.0/8'] }, 1],
    ['outro /8 com pedaço reservado', { sourceRanges: ['203.0.0.0/8'] }, 1],
    ['um /8 com um quarto reservado', { sourceRanges: ['100.0.0.0/8'] }, 1],
    ['o mesmo /8 escrito em dois pedaços', { sourceRanges: ['192.0.0.0/9', '192.128.0.0/9'] }, 1],
    ['três quartos de um /8', { sourceRanges: ['192.0.0.0/9', '192.128.0.0/10'] }, 0],
    ['um /8 que não é público', { sourceRanges: ['10.0.0.0/8', '127.0.0.0/8', '0.0.0.0/8'] }, 0],
    ['o mesmo total em duas faixas separadas', { sourceRanges: ['8.0.0.0/9', '20.0.0.0/9'] }, 1],
    ['metade de um /8', { sourceRanges: ['8.0.0.0/9'] }, 0],
    ['a mesma faixa pequena repetida', { sourceRanges: ['8.0.0.0/9', '8.0.0.0/9', '8.0.0.0/10'] }, 0],
    ['todas as redes privadas', { sourceRanges: ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10'] }, 0],
    ['um /16 do IPv6', { sourceRanges: ['2600::/16'] }, 1],
    ['menos que um /16 do IPv6', { sourceRanges: ['2600::/17'] }, 0],
    ['IPv6 público em duas metades', { sourceRanges: ['2000::/4', '3000::/4'] }, 1],
    ['IPv6 que não é da internet', { sourceRanges: ['fc00::/7', 'fe80::/10'] }, 0],
    ['internet via IPv6', { sourceRanges: ['::/0'] }, 1],
    ['internet em duas metades', { sourceRanges: ['0.0.0.0/1', '128.0.0.0/1'] }, 1],
    ['todo endereço público do IPv6', { sourceRanges: ['2000::/3'] }, 1],
    ['metade do IPv6 que contém os públicos', { sourceRanges: ['::/1'] }, 1],
    ['faixa com espaço sobrando', { sourceRanges: [' 0.0.0.0/0 '] }, 1],
  ])('%s', (_name, overrides, count) => {
    expect(evaluate(opening([EVERYTHING], overrides))).toHaveLength(count);
  });

  it('nomeia todas as portas de banco abertas pela regra', () => {
    const [finding] = evaluate(opening([tcp(27017, 3306, 443, 9200)]));
    expect(finding?.detail).toBe('Computadores da internet podem tentar entrar por: MySQL (3306), MongoDB (27017) e Elasticsearch (9200).');
  });

  it('cobra registro só do que está aberto para a internet e pode ser registrado', () => {
    expect(ruleIds(opening([tcp(443)], { logged: false }))).toEqual(['SEN-NET-005']);
    expect(ruleIds(opening([{ protocol: 'UDP', ports: 'all' }], { logged: false }))).toEqual(['SEN-NET-005']);
    expect(ruleIds(opening([{ protocol: 'icmp', ports: 'all' }], { logged: false }))).toEqual([]);
    expect(ruleIds(opening([tcp(443)], { logged: false, sourceRanges: ['198.51.100.0/24'] }))).toEqual([]);
    expect(ruleIds(opening([], { logged: false, denies: [EVERYTHING] }))).toEqual([]);
  });
});

describe('regras de máquina', () => {
  it('acusa IP efêmero mesmo com a máquina desligada', () => {
    const [finding] = evaluate(inventory({ instances: [publicMachine('vm', { publicIps: [] })] }));
    expect(finding?.ruleId).toBe('SEN-NET-003');
    expect(finding?.detail).toContain('quando a máquina liga');
  });

  it.each([
    ['conta padrão com escopo total', true, true, ['SEN-VM-001']],
    ['conta padrão com escopo limitado', true, false, []],
    ['conta própria com escopo total', false, true, []],
  ])('identidade: %s', (_name, isDefault, fullScope, expected) => {
    const identity = { email: DEFAULT_ACCOUNT, isDefault, fullScope };
    expect(ruleIds(inventory({ instances: [machine('vm', { identity })] }))).toEqual(expected);
  });

  it('acusa porta serial ligada e inicialização segura desligada', () => {
    expect(ruleIds(inventory({ instances: [machine('vm', { serialPortEnabled: true })] }))).toEqual(['SEN-VM-002']);
    expect(ruleIds(inventory({ instances: [machine('vm', { secureBoot: false })] }))).toEqual(['SEN-VM-003']);
  });
});

describe('regras de dados e registro', () => {
  it('acusa bucket público e a falta de prevenção', () => {
    const publicGrants = [{ role: 'roles/storage.objectViewer', member: 'allUsers' }];
    expect(ruleIds(inventory({ buckets: [bucket('b', { publicGrants, publicAccessPrevention: 'not-enforced' })] }))).toEqual([
      'SEN-STO-001', 'SEN-STO-002',
    ]);
    expect(ruleIds(inventory({ buckets: [bucket('b', { publicAccessPrevention: 'unknown' })] }))).toEqual([]);
  });

  it('diz quem é o público de verdade e não depende da ordem da resposta', () => {
    const detail = (...members: string[]) =>
      evaluate(inventory({ buckets: [bucket('b', { publicGrants: members.map((member) => ({ role: 'roles/storage.objectViewer', member })) })] }))[0]?.detail;
    expect(detail('allAuthenticatedUsers')).toBe(
      'Aberto para qualquer pessoa com uma conta Google (allAuthenticatedUsers, com o papel roles/storage.objectViewer).',
    );
    expect(detail('allUsers', 'allAuthenticatedUsers')).toBe(detail('allAuthenticatedUsers', 'allUsers'));
    const [onProject] = evaluate(inventory({ grants: [grant('allAuthenticatedUsers', 'public')] }));
    expect(onProject?.detail).toContain('qualquer pessoa com uma conta Google');
  });

  it('acusa bucket com permissão por objeto', () => {
    expect(ruleIds(inventory({ buckets: [bucket('b', { uniformAccess: false })] }))).toEqual(['SEN-STO-003']);
  });

  it.each([
    ['aberto para todos com IP público', { hasPublicIp: true, authorizedRanges: ['0.0.0.0/0'] }, ['SEN-SQL-001']],
    ['aberto para todos em duas metades', { hasPublicIp: true, authorizedRanges: ['0.0.0.0/1', '128.0.0.0/1'] }, ['SEN-SQL-001']],
    ['aberto em quatro pedaços que somam a internet', { hasPublicIp: true, authorizedRanges: ['0.0.0.0/2', '64.0.0.0/2', '128.0.0.0/2', '192.0.0.0/2'] }, ['SEN-SQL-001']],
    ['aberto para um /8 com um pedaço reservado', { hasPublicIp: true, authorizedRanges: ['203.0.0.0/8'] }, ['SEN-SQL-001']],
    ['aberto para todos, mas sem IP público', { authorizedRanges: ['0.0.0.0/0'] }, []],
    ['IP público só para o escritório', { hasPublicIp: true, authorizedRanges: ['203.0.113.0/24'] }, []],
    ['sem exigir TLS', { requiresTls: false }, ['SEN-SQL-002']],
    ['sem backup', { automaticBackups: false }, ['SEN-SQL-003']],
  ])('banco de dados: %s', (_name, overrides, expected) => {
    expect(ruleIds(inventory({ databases: [database('db', overrides)] }))).toEqual(expected);
  });

  it('acusa registro de acesso a dados desligado', () => {
    const logging = (dataAccessLogged: boolean) => inventory({ auditLogging: [{ resource: PROJECT, dataAccessLogged }] });
    expect(ruleIds(logging(false))).toEqual(['SEN-LOG-001']);
    expect(ruleIds(logging(true))).toEqual([]);
  });
});

it('acusa conta isenta do registro de auditoria e diz quem é', () => {
  const [finding, ...others] = evaluate(
    inventory({ auditLogging: [{ resource: PROJECT, dataAccessLogged: true, exemptMembers: ['user:a@example.com', 'user:b@example.com', 'user:c@example.com', 'user:d@example.com'] }] }),
  );
  expect(others).toEqual([]);
  expect(finding?.ruleId).toBe('SEN-LOG-001');
  expect(finding?.detail).toBe(
    'Contas isentas: o que elas fazem com os dados não fica registrado. São elas: user:a@example.com, user:b@example.com, user:c@example.com e mais 1.',
  );
  expect(finding?.exposes).toHaveLength(4);
});

/** Uma peça com cada falha do catálogo. */
const BROKEN = inventory({
  grants: [
    grant('allUsers', 'public'),
    grant('user:a@example.com', 'user', { role: 'roles/owner', broadRole: true }),
    grant(`serviceAccount:${DEFAULT_ACCOUNT}`, 'default-service-account', { role: 'roles/editor', broadRole: true }),
    grant('user:b@example.com', 'user', { role: 'roles/iam.serviceAccountUser' }),
  ],
  instances: [
    publicMachine('vm', {
      identity: { email: DEFAULT_ACCOUNT, isDefault: true, fullScope: true },
      serialPortEnabled: true,
      secureBoot: false,
    }),
  ],
  firewallRules: [
    firewall('tudo', { allows: [EVERYTHING] }),
    firewall('portas', { allows: [tcp(22, 3306)], logged: false }),
  ],
  buckets: [
    bucket('b', {
      publicGrants: [{ role: 'roles/storage.objectViewer', member: 'allUsers' }],
      publicAccessPrevention: 'not-enforced',
      uniformAccess: false,
    }),
  ],
  databases: [database('db', { hasPublicIp: true, authorizedRanges: ['0.0.0.0/0'], requiresTls: false, automaticBackups: false })],
  serviceAccountKeys: [accountKey('2024-01-01T00:00:00Z')],
  auditLogging: [{ resource: PROJECT, dataAccessLogged: false }],
});

describe('catálogo', () => {
  it('não repete ID de regra', () => {
    expect(new Set(RULES.map((r) => r.id)).size).toBe(RULES.length);
  });

  it('toda regra publicada acusa alguma coisa', () => {
    expect([...new Set(ruleIds(BROKEN))].sort()).toEqual(RULE_CATALOG.map(({ id }) => id).sort());
  });

  it.each(evaluate(BROKEN).map((finding) => [finding.ruleId, finding] as const))('corrigir %s apaga o achado', (_ruleId, finding) => {
    expect(evaluate(fix(BROKEN, finding)).map(({ id }) => id)).not.toContain(finding.id);
  });
});

describe('resultado', () => {
  const sample = opening([EVERYTHING]);

  it('mantém o mesmo ID entre varreduras', () => {
    expect(evaluate(sample)[0]?.id).toBe(evaluate({ ...sample, collectedAt: '2026-02-01T00:00:00.000Z' })[0]?.id);
  });

  it('não muda o ID que já está no histórico do BigQuery', () => {
    // Valores calculados com a versão 1. Se este teste falhar, o painel trataria todo achado antigo como corrigido.
    expect(evaluate(sample)[0]?.id).toBe('dfd42d1e5696b60511c95a42');
    const owner = grant('user:a@example.com', 'user', { resource: ref('project', 'p'), role: 'roles/owner', broadRole: true });
    expect(evaluate(inventory({ grants: [owner] }))[0]?.id).toBe('420caad292e28006eec57ec8');
  });

  it('resume e filtra por gravidade', () => {
    const findings = evaluate(sample);
    expect(summarize(findings)).toEqual({ total: 1, bySeverity: { critica: 1, alta: 0, media: 0, baixa: 0 } });
    expect(atOrAbove(findings, 'critica')).toHaveLength(1);
  });

  it('gera linha no BigQuery mesmo sem achados', () => {
    const { provider, scope, collectedAt, warnings } = inventory();
    const result = { scanId: 'x', inventory: { provider, scope, collectedAt, warnings }, findings: [], attackPaths: [] };
    expect(toBigQueryRow(result)).toMatchObject({ scan_id: 'x', findings: [] });
    expect(toNdjson(result).trimEnd().split('\n')).toHaveLength(1);
  });
});
