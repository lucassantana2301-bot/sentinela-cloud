import { describe, expect, it } from 'vitest';
import { compareScans, evaluate, findAttackPaths } from '@sentinela/core';
import { AwsAccessError, collectAwsInventory } from '@sentinela/provider-aws';
import type { Answers } from './account.js';
import { ACCOUNT, ADMIN, ADMIN_POLICY, allow, attached, db, deny, fakeAws, groupRule, groupRules, IAM, identities, inline, machines, managed, policy, publicBlock, role, user, vm } from './account.js';

async function scan(answers: Answers, regions?: readonly string[]) {
  const inventory = await collectAwsInventory(fakeAws(answers), { now: () => new Date('2026-12-22T12:00:00Z'), ...(regions === undefined ? {} : { regions }) });
  const findings = evaluate(inventory);
  return { inventory, findings, attackPaths: findAttackPaths(inventory, findings), rules: findings.map(({ ruleId }) => ruleId) };
}

const failure = (code: string, byResource = false) => new AwsAccessError(code, { code, status: 403, kind: 'denied' }, byResource);
const SOMETIMES = { Condition: { IpAddress: { 'aws:SourceIp': '198.51.100.0/24' } } };
const LIMIT = `${IAM}:policy/limite`;
const OPEN = groupRules(groupRule(22, undefined, { SecurityGroupRuleId: 'sgr-1' }));

/** Uma conta com de tudo aberto: cada caso esconde uma parte com algo que a varredura não calcula ou não lê. */
const appRole = (more: object = {}) => role('app', { ...attached(ADMIN), ...more });
const people = (more: object = {}) => user('ana', { ...attached(ADMIN), ...more });
const iam = (roles: readonly object[], users: readonly object[] = [people()], policies: readonly object[] = [ADMIN_POLICY]) => identities({ RoleDetailList: roles, UserDetailList: users }, policies);
const anyone = (more: object = {}) => role('aberto', { AssumeRolePolicyDocument: policy({ Effect: 'Allow', Principal: '*', Action: 'sts:AssumeRole', ...more }) });
const EVERYTHING: Answers = {
  ...OPEN,
  DescribeRegions: { Regions: [{ RegionName: 'sa-east-1' }, { RegionName: 'us-east-1' }] },
  DescribeInstances: (_input: unknown, region: string) => (region === 'sa-east-1' ? machines(vm()) : {}),
  DescribeSecurityGroupRules: (_input: unknown, region: string) => (region === 'sa-east-1' ? { SecurityGroupRules: [groupRule(22, undefined, { SecurityGroupRuleId: 'sgr-1' }), groupRule(5432, undefined, { SecurityGroupRuleId: 'sgr-2' })] } : {}),
  DescribeDBInstances: (_input: unknown, region: string) => (region === 'sa-east-1' ? { DBInstances: [db()] } : {}),
  GetAccountAuthorizationDetails: iam([appRole(), anyone()]),
  ListAccessKeys: { AccessKeyMetadata: [{ AccessKeyId: 'AKIAIOSFODNN7EXAMPLE', Status: 'Active', CreateDate: '2024-01-01T00:00:00Z' }] },
  ListBuckets: { Buckets: [{ Name: 'fotos' }] },
  GetPublicAccessBlock: publicBlock(false),
  GetBucketPolicyStatus: { PolicyStatus: { IsPublic: true } },
  DescribeTrails: { trailList: [] },
};
const brokenRule = { DescribeSecurityGroupRules: (_input: unknown, region: string) => (region === 'sa-east-1' ? { SecurityGroupRules: [groupRule(22, { CidrIpv4: 'x' }, { SecurityGroupRuleId: 'sgr-1' }), groupRule(5432, { PrefixListId: 'pl-1' }, { SecurityGroupRuleId: 'sgr-2' })] } : {}) };

const DOUBTS: readonly [string, Answers][] = [
  ['condição na política da pessoa e do papel', { GetAccountAuthorizationDetails: iam([appRole(), anyone()], [people()], [managed(ADMIN, policy(allow('*', '*', SOMETIMES)))]) }],
  ['negação com condição', { GetAccountAuthorizationDetails: iam([appRole(inline('RolePolicyList', { n: policy(deny('*', '*', SOMETIMES)) })), anyone()], [people(inline('UserPolicyList', { n: policy(deny('*', '*', SOMETIMES)) }))]) }],
  ['limite com condição', { GetAccountAuthorizationDetails: iam([appRole({ PermissionsBoundary: { PermissionsBoundaryArn: LIMIT } }), anyone()], [people({ PermissionsBoundary: { PermissionsBoundaryArn: LIMIT } })], [ADMIN_POLICY, managed(LIMIT, policy(allow('*', '*', SOMETIMES)))]) }],
  ['limite que não veio', { GetAccountAuthorizationDetails: iam([appRole({ PermissionsBoundary: { PermissionsBoundaryArn: LIMIT } }), anyone()]) }],
  ['política que não veio', { GetAccountAuthorizationDetails: iam([appRole(), anyone()], [people()], []) }],
  ['confiança com condição', { GetAccountAuthorizationDetails: iam([appRole(), anyone(SOMETIMES)]) }],
  ['usuário fora do formato', { GetAccountAuthorizationDetails: iam([appRole(), anyone()], [{ Arn: `${IAM}:user/ana` }]) }],
  ['papel fora do formato', { GetAccountAuthorizationDetails: iam([{ Arn: `${IAM}:role/app` }, anyone()]) }],
  ['trilha da organização ilegível', { DescribeTrails: { trailList: [{ TrailARN: 'arn:aws:cloudtrail:us-east-1:999999999999:trail/org', HomeRegion: 'us-east-1', IsMultiRegionTrail: true }] }, GetTrailStatus: failure('AccessDeniedException') }],
  ['máquina desligada que perdeu o IP sorteado', { DescribeInstances: (_input: unknown, region: string) => (region === 'sa-east-1' ? machines(vm({ State: { Name: 'stopped' }, NetworkInterfaces: [{ Groups: [{ GroupId: 'sg-0a1b2c3d4e5f60001' }] }] })) : {}) }],
  ['regras que não se entendem, inclusive para o banco', { ...brokenRule, GetManagedPrefixListEntries: failure('InvalidPrefixListID.NotFound') }],
  ['grupo que não veio, para a máquina e para o banco', { DescribeSecurityGroups: {}, DescribeSecurityGroupRules: {} }],
  ['bucket que nega a leitura', { GetPublicAccessBlock: failure('AccessDenied', true) }],
];

describe('o que não foi avaliado nunca parece corrigido', () => {
  it('a conta de partida tem o que esconder', async () => {
    const { rules, attackPaths, inventory } = await scan(EVERYTHING);
    expect(new Set(rules)).toEqual(new Set(['SEN-AWS-003', 'SEN-AWS-004', 'SEN-AWS-006', 'SEN-AWS-007', 'SEN-AWS-009', 'SEN-NET-002', 'SEN-NET-003', 'SEN-NET-004', 'SEN-SQL-001', 'SEN-STO-001', 'SEN-STO-002']));
    expect(attackPaths.map(({ steps }) => steps.at(-1)?.kind).sort()).toEqual(['bucket', 'database', 'project', 'project']);
    expect(inventory.warnings).toEqual([]);
  });

  it.each([...DOUBTS, ['região que ficou de fora', {}] as [string, Answers]])('%s', async (name, change) => {
    const before = await scan(EVERYTHING);
    const after = await scan({ ...EVERYTHING, ...change }, name.startsWith('região') ? ['us-east-1'] : undefined);
    const { findings, paths } = compareScans(before, after);
    expect(after.inventory.warnings.length).toBeGreaterThan(0);
    expect(after.inventory.unread?.length).toBeGreaterThan(0);
    expect(findings.unverified.length).toBeGreaterThan(0);
    expect(findings.fixed.map(({ ruleId, detail }) => `${ruleId} ${detail}`)).toEqual([]);
    expect([...paths.closed, ...paths.shortened.map(({ before: path }) => path)].map(({ title }) => title)).toEqual([]);
    // E, na volta, o que já existia não é novidade.
    const back = compareScans(after, before);
    expect(back.findings.opened.map(({ ruleId }) => ruleId)).toEqual([]);
    expect(back.paths.opened.map(({ title }) => title)).toEqual([]);
  });

  it('dúvida na trilha não esconde o conserto do usuário raiz', async () => {
    const noMfa = { GetAccountSummary: { SummaryMap: { AccountMFAEnabled: 0, AccountAccessKeysPresent: 0 } } };
    const org = DOUBTS.find(([name]) => name.startsWith('trilha'))?.[1];
    const { fixed } = compareScans(await scan({ ...EVERYTHING, ...noMfa }), await scan({ ...EVERYTHING, ...org })).findings;
    expect(fixed.map(({ ruleId }) => ruleId)).toEqual(['SEN-AWS-001']);
  });
});

describe('exigir a segunda etapa (MFA)', () => {
  const NOT_ACTION = ['iam:ChangePassword', 'iam:CreateVirtualMFADevice', 'iam:EnableMFADevice', 'sts:GetSessionToken'];
  const force = (condition: object) => policy({ Effect: 'Deny', NotAction: NOT_ACTION, Resource: '*', Condition: condition });
  const IF_EXISTS = { BoolIfExists: { 'aws:MultiFactorAuthPresent': 'false' } };
  const asUser = (document: string) => scan({ GetAccountAuthorizationDetails: identities({ UserDetailList: [people(inline('UserPolicyList', { mfa: document }))] }) });
  const asMachine = (document: string, more: object = {}) =>
    scan({ ...OPEN, DescribeInstances: machines(vm()), GetAccountAuthorizationDetails: identities({ RoleDetailList: [appRole({ ...inline('RolePolicyList', { mfa: document }), ...more })] }) });

  it.each([IF_EXISTS, { Bool: { 'aws:multifactorauthpresent': false } }, { Null: { 'aws:MultiFactorAuthPresent': ['true'] } }])('para uma pessoa, não tira o poder: %j', async (condition) => {
    const { rules, inventory } = await asUser(force(condition));
    expect(rules).toEqual(['SEN-AWS-003', 'SEN-AWS-007'].filter((id) => rules.includes(id)));
    expect(rules).toContain('SEN-AWS-003');
    expect([inventory.warnings, inventory.unread]).toEqual([[], []]);
  });

  it('para uma pessoa, a permissão que só vale com MFA também conta', async () => {
    const { rules } = await scan({ GetAccountAuthorizationDetails: identities({ UserDetailList: [user('ana', inline('UserPolicyList', { p: policy(allow('*', '*', { Condition: { Bool: { 'aws:MultiFactorAuthPresent': 'true' } } })) }))] }) });
    expect(rules).toEqual(['SEN-AWS-003']);
  });

  it('a máquina nunca passa pela segunda etapa: a negação barra o papel dela', async () => {
    const { rules, attackPaths, inventory } = await asMachine(force(IF_EXISTS));
    expect(rules).not.toContain('SEN-AWS-004');
    expect(attackPaths.map(({ steps }) => steps.at(-1)?.kind)).toEqual(['instance']);
    expect(inventory.warnings).toEqual([]);
  });

  it('sem o "IfExists", a negação não alcança a máquina, que nem traz a informação', async () => {
    expect((await asMachine(force({ Bool: { 'aws:MultiFactorAuthPresent': 'false' } }))).rules).toContain('SEN-AWS-004');
  });

  it('papel que gente também assume fica em dúvida, e nunca some calado', async () => {
    const trust = policy({ Effect: 'Allow', Principal: { AWS: `${IAM}:root`, Service: 'ec2.amazonaws.com' }, Action: 'sts:AssumeRole' });
    const { rules, inventory } = await asMachine(force(IF_EXISTS), { AssumeRolePolicyDocument: trust });
    expect(rules).not.toContain('SEN-AWS-004');
    expect(inventory.unread).toEqual([expect.objectContaining({ id: `${IAM}:role/app|${ADMIN}`, part: 'access-policy' })]);
  });

  it('MFA junto de outra condição: a negação que uma delas já desarma não tira o poder', async () => {
    const both = { ...IF_EXISTS, IpAddress: { 'aws:SourceIp': '198.51.100.0/24' } };
    expect((await asUser(force(both))).rules).toContain('SEN-AWS-003');
    expect((await asMachine(force(both))).inventory.unread).toHaveLength(1);
  });
});

describe('usuário raiz de conta-membro', () => {
  const summary = (more: object) => ({ GetAccountSummary: { SummaryMap: { AccountMFAEnabled: 0, AccountAccessKeysPresent: 0, ...more } } });
  it('sem senha, não há o que proteger com a segunda etapa', async () => {
    expect((await scan(summary({ AccountPasswordPresent: 0 }))).rules).toEqual([]);
  });
  it.each([{ AccountPasswordPresent: 1 }, {}])('com senha, ou sem a resposta, acusa: %j', async (more) => {
    expect((await scan(summary(more))).rules).toEqual(['SEN-AWS-001']);
  });
});

describe('a trilha que já existe é a que se conserta', () => {
  const trail = (more: object = {}) => ({ trailList: [{ Name: 'geral', TrailARN: `arn:aws:cloudtrail:us-east-1:${ACCOUNT}:trail/geral`, HomeRegion: 'us-east-1', IsMultiRegionTrail: true, ...more }] });
  const detail = async (answers: Answers) => (await scan(answers)).findings.map((finding) => finding.detail)[0];
  const WRITES = { GetEventSelectors: { EventSelectors: [{ ReadWriteType: 'WriteOnly', IncludeManagementEvents: true }] } };
  it('diz qual é e o que falta nela', async () => {
    expect(await detail({ DescribeTrails: trail(), ...WRITES })).toContain('A trilha geral, de us-east-1, não grava todas as leituras e mudanças.');
    expect(await detail({ DescribeTrails: trail({ IsMultiRegionTrail: false }) })).toContain('A trilha geral, de us-east-1, só vale para uma região.');
    expect(await detail({ DescribeTrails: trail(), GetTrailStatus: { IsLogging: false } })).toContain('A trilha geral, de us-east-1, está desligada.');
  });
  it('a de outra conta não é indicada: esta não consegue mudá-la', async () => {
    expect(await detail({ DescribeTrails: trail({ TrailARN: 'arn:aws:cloudtrail:us-east-1:999999999999:trail/geral' }), ...WRITES })).not.toContain('A trilha geral');
  });
});

describe('o poder que mudou de lugar para onde não se avalia', () => {
  const conditional = policy(allow('*', '*', SOMETIMES));
  const team = (policies: Readonly<Record<string, string>>) => ({ Arn: `${IAM}:group/adm`, GroupName: 'adm', ...inline('GroupPolicyList', policies) });
  const only = (details: object) => ({ GetAccountAuthorizationDetails: identities(details) });
  const change = async (before: object, after: object) => compareScans(await scan(only(before)), await scan(only(after))).findings;
  const ids = (list: readonly { readonly ruleId: string }[]) => list.map(({ ruleId }) => ruleId);

  it.each<[string, object, object]>([
    ['outra política da mesma pessoa', { UserDetailList: [people()] }, { UserDetailList: [user('ana', inline('UserPolicyList', { nova: conditional }))] }],
    ['um grupo da pessoa', { UserDetailList: [people()] }, { UserDetailList: [user('ana', { GroupList: ['adm'] })], GroupDetailList: [team({ g: conditional })] }],
    ['do grupo para uma pessoa que saiu dele', { UserDetailList: [user('ana', { GroupList: ['adm'] })], GroupDetailList: [team({ g: policy(allow('*')) })] }, { UserDetailList: [user('ana', inline('UserPolicyList', { nova: conditional }))], GroupDetailList: [team({})] }],
  ])('%s: não é conserto', async (_name, before, after) => {
    const { fixed, unverified } = await change(before, after);
    expect([ids(fixed), ids(unverified)]).toEqual([[], ['SEN-AWS-003']]);
  });

  it('a dúvida de um não esconde o conserto de outro, nem a da confiança esconde o da política', async () => {
    const other = user('bia', inline('UserPolicyList', { nova: conditional }));
    expect(ids((await change({ UserDetailList: [people(), other] }, { UserDetailList: [user('ana'), other] })).fixed)).toEqual(['SEN-AWS-003']);
    const doubtful = { AssumeRolePolicyDocument: policy({ Effect: 'Allow', Principal: '*', Action: 'sts:AssumeRole', ...SOMETIMES }) };
    expect(ids((await change({ RoleDetailList: [appRole(doubtful)] }, { RoleDetailList: [role('app', doubtful)] })).fixed)).toEqual(['SEN-AWS-004']);
  });

  it('dúvida antiga não cala um poder novo: a política e o caminho aparecem como novos', async () => {
    const held = inline('RolePolicyList', { duvida: conditional });
    const base = { ...OPEN, DescribeInstances: machines(vm()) };
    const before = await scan({ ...base, ...only({ RoleDetailList: [role('app', held)] }) });
    const after = await scan({ ...base, ...only({ RoleDetailList: [appRole(held)] }) });
    const { findings, paths } = compareScans(before, after);
    expect(ids(findings.opened)).toEqual(['SEN-AWS-004']);
    expect(paths.opened.map(({ steps }) => steps.at(-1)?.kind)).toEqual(['project']);
  });

  it('os membros de um grupo em dúvida não aumentam a conta do que falta ler', async () => {
    const { inventory } = await scan(only({ UserDetailList: ['a', 'b', 'c'].map((name) => user(name, { GroupList: ['adm'] })), GroupDetailList: [team({ g: conditional })] }));
    expect(inventory.unread?.filter(({ doubt }) => doubt !== true).map(({ id }) => id)).toEqual([`${IAM}:group/adm|embutida/g`]);
  });
});

describe('condições que se sabe ler', () => {
  const held = async (statement: object) => {
    const { rules, inventory } = await scan({ GetAccountAuthorizationDetails: identities({ RoleDetailList: [role('app', inline('RolePolicyList', { p: policy(statement) }))] }) });
    return { rules, unread: inventory.unread?.length };
  };
  const passed = (operator: string, services: unknown) => ({ Condition: { [operator]: { 'iam:PassedToService': services } } });

  it.each<[string, object, string[]]>([
    ['entrega papel só a um serviço', allow('iam:PassRole', '*', passed('StringEquals', 'lambda.amazonaws.com')), []],
    ['só a uma lista deles', allow('iam:PassRole', '*', passed('StringLike', ['ec2.amazonaws.com', 'ecs*.amazonaws.com'])), []],
    ['a qualquer um, escrito como restrição', allow('iam:PassRole', '*', passed('StringLike', '*')), ['SEN-AWS-005']],
    ['a todos menos um', allow('iam:PassRole', '*', passed('StringNotEquals', 'lambda.amazonaws.com')), ['SEN-AWS-005']],
    ['tudo, com a restrição que só vale para entregar papel', allow('*', '*', passed('StringEquals', 'lambda.amazonaws.com')), []],
    ['tudo, com ela opcional', allow('*', '*', passed('StringEqualsIfExists', 'lambda.amazonaws.com')), ['SEN-AWS-004']],
  ])('%s', async (_name, statement, expected) => {
    expect(await held(statement)).toEqual({ rules: expected, unread: 0 });
  });

  it('junto de outra condição, a restrição ao serviço continua valendo; sem ela, fica em dúvida', async () => {
    const both = { Condition: { ...passed('StringEquals', 'lambda.amazonaws.com').Condition, ...SOMETIMES.Condition } };
    expect(await held(allow('iam:PassRole', '*', both))).toEqual({ rules: [], unread: 0 });
    expect(await held(allow('iam:PassRole', '*', SOMETIMES))).toEqual({ rules: [], unread: 1 });
  });

  it.each([{ Null: { 'aws:MultiFactorAuthPresent': 'true' } }, { BoolIfExists: { 'aws:MultiFactorAuthPresent': 'false' } }, { Bool: { 'aws:MultiFactorAuthPresent': 'false' } }])(
    'permissão que só vale sem a segunda etapa também dá poder à pessoa: %j',
    async (Condition) => {
      const { rules } = await scan({ GetAccountAuthorizationDetails: identities({ UserDetailList: [user('ana', inline('UserPolicyList', { p: policy(allow('*', '*', { Condition })) }))] }) });
      expect(rules).toEqual(['SEN-AWS-003']);
    },
  );
});
