import { describe, expect, it } from 'vitest';
import { evaluate, findAttackPaths } from '@sentinela/core';
import { collectAwsInventory } from '@sentinela/provider-aws';
import { matches, parsePolicy } from '../src/policy.js';
import { ADMIN, ADMIN_POLICY, allow, attached, deny, EC2_TRUST, fakeAws, groupRule, groupRules, IAM, identities, inline, machines, managed, policy, role, user, vm } from './account.js';

const POWER_USER = 'arn:aws:iam::aws:policy/PowerUserAccess';
const READ_ONLY = 'arn:aws:iam::aws:policy/ReadOnlyAccess';
const ESCAPE = policy(allow(['iam:PutRolePolicy'], '*'));
const CONDITION = { Condition: { IpAddress: { 'aws:SourceIp': '198.51.100.0/24' } } };

interface Reading {
  readonly rules: string[];
  readonly details: string[];
  readonly warnings: readonly string[];
  /** Os caminhos que chegam à conta. */
  readonly toAccount: number;
  readonly unread: number;
}

/** Uma máquina exposta por SSH usa o papel "app": dele depende se o caminho chega à conta. */
async function read(details: object, policies: readonly object[] = [ADMIN_POLICY]): Promise<Reading> {
  const inventory = await collectAwsInventory(
    fakeAws({ ...groupRules(groupRule(22)), DescribeInstances: machines(vm()), GetAccountAuthorizationDetails: identities({ RoleDetailList: [role('app')], ...details }, policies) }),
  );
  const findings = evaluate(inventory).filter(({ ruleId }) => /SEN-AWS-00[3-6]/.test(ruleId));
  return {
    rules: findings.map(({ ruleId }) => ruleId),
    details: findings.map(({ detail }) => detail),
    warnings: inventory.warnings,
    toAccount: findAttackPaths(inventory, evaluate(inventory)).filter(({ steps }) => steps.at(-1)?.kind === 'project').length,
    unread: inventory.unread?.length ?? 0,
  };
}
const asRole = (policies: Readonly<Record<string, string>>, more: object = {}) => read({ RoleDetailList: [role('app', { ...inline('RolePolicyList', policies), ...more })] });
const asUser = (policies: Readonly<Record<string, string>>, more: object = {}) => read({ UserDetailList: [user('ana', { ...inline('UserPolicyList', policies), ...more })] });

describe('o poder de uma política', () => {
  it.each<[string, string, string | undefined]>([
    ['tudo', policy(allow('*')), 'SEN-AWS-004'],
    ['tudo, em permissão única e sem lista', encodeURIComponent('{"Statement":{"Effect":"Allow","Action":"*:*","Resource":"*"}}'), 'SEN-AWS-004'],
    ['tudo menos o IAM', policy({ Effect: 'Allow', NotAction: ['iam:*', 'organizations:*'], Resource: '*' }), 'SEN-AWS-004'],
    ['quase todos os serviços, um a um', policy(allow(['ec2:*', 's3:*', 'rds:*', 'lambda:*', 'dynamodb:*', 'secretsmanager:*', 'kms:*'])), 'SEN-AWS-004'],
    ['só o IAM', policy(allow('iam:*')), 'SEN-AWS-004'],
    ['maiúsculas diferentes', policy(allow('IAM:putrolepolicy')), 'SEN-AWS-004'],
    ['muda o próprio papel', policy(allow('iam:AttachRolePolicy', `${IAM}:role/app`)), 'SEN-AWS-004'],
    ['muda só outro papel', policy(allow('iam:AttachRolePolicy', `${IAM}:role/outro`)), undefined],
    ['assume qualquer papel', policy(allow('sts:AssumeRole')), 'SEN-AWS-005'],
    ['assume qualquer papel da conta', policy(allow('sts:AssumeRole', `${IAM}:role/*`)), 'SEN-AWS-005'],
    ['assume um papel', policy(allow('sts:AssumeRole', `${IAM}:role/relatorio`)), undefined],
    ['cria chave de qualquer usuário', policy(allow('iam:CreateAccessKey')), 'SEN-AWS-005'],
    ['reescreve quem assume qualquer papel', policy(allow('iam:UpdateAssumeRolePolicy')), 'SEN-AWS-005'],
    ['entrega qualquer papel', policy(allow(['iam:PassRole', 'ec2:RunInstances'])), 'SEN-AWS-005'],
    ['entrega um papel', policy(allow('iam:PassRole', `${IAM}:role/app`)), undefined],
    ['um serviço inteiro', policy(allow('s3:*')), undefined],
    ['só leitura', policy(allow(['ec2:Describe*', 's3:Get*', 's3:List*', 'iam:Get*', 'iam:List*'])), undefined],
    ['tudo, mas só num recurso', policy(allow('*', 'arn:aws:s3:::fotos/*')), undefined],
  ])('%s', async (_name, document, rule) => {
    const { rules, warnings } = await asRole({ p: document });
    expect(rules).toEqual(rule === undefined ? [] : [rule]);
    expect(warnings).toEqual([]);
  });

  it('políticas prontas da AWS, pela versão em vigor', async () => {
    const policies = [
      ADMIN_POLICY,
      managed(POWER_USER, policy({ Effect: 'Allow', NotAction: ['iam:*', 'organizations:*', 'account:*'], Resource: '*' }, allow(['iam:ListRoles']))),
      managed(READ_ONLY, policy(allow(['s3:Get*', 'ec2:Describe*']))),
    ];
    const { details } = await read({ RoleDetailList: [role('app', attached(ADMIN, POWER_USER, READ_ONLY))] }, policies);
    expect(details).toEqual([expect.stringContaining('AdministratorAccess'), expect.stringContaining('PowerUserAccess')]);
  });

  it('diz de quem é a política e se ela é embutida', async () => {
    expect((await asUser({ 'libera-tudo': policy(allow('*')) })).details).toEqual(['user/ana tem a política embutida libera-tudo, que dá controle amplo sobre a conta.']);
    expect((await asRole({ p: ESCAPE })).details).toEqual(['role/app tem a política embutida p, que deixa mudar permissões: pode dar a si o controle total.']);
  });
});

describe('quem tem a política', () => {
  const group = (more: object = {}): object => ({ Arn: `${IAM}:group/time`, GroupName: 'time', ...attached(ADMIN), ...more });

  it('grupo com gente é acusado uma vez, e não pessoa por pessoa', async () => {
    const { rules, details } = await read({ GroupDetailList: [group()], UserDetailList: [user('ana', { GroupList: ['time'] }), user('bia', { GroupList: ['time'] })] });
    expect(rules).toEqual(['SEN-AWS-003']);
    expect(details[0]).toContain('group/time');
  });

  it('grupo vazio não dá poder a ninguém', async () => {
    expect((await read({ GroupDetailList: [group()], UserDetailList: [user('ana')] })).rules).toEqual([]);
  });

  it('usuário que muda a política do próprio grupo pode tudo', async () => {
    const change = policy(allow('iam:PutGroupPolicy', `${IAM}:group/time`));
    const details = { GroupDetailList: [group({ AttachedManagedPolicies: [] })], UserDetailList: [user('ana', { GroupList: ['time'], ...inline('UserPolicyList', { p: change }) })] };
    expect((await read(details)).rules).toEqual(['SEN-AWS-003']);
  });

  it('quem troca o texto de uma política que tem pode tudo', async () => {
    const own = `${IAM}:policy/do-app`;
    const swap = managed(own, policy(allow('iam:CreatePolicyVersion', own)));
    expect((await read({ RoleDetailList: [role('app', attached(own))] }, [swap])).rules).toEqual(['SEN-AWS-004']);
  });

  it('papel do próprio serviço da AWS não é acusado; o do Identity Center conta como de pessoas', async () => {
    const service = role('AWSServiceRoleForX', { Path: '/aws-service-role/x.amazonaws.com/', ...attached(ADMIN) });
    const people = role('AWSReservedSSO_Admin_1', { Path: '/aws-reserved/sso.amazonaws.com/', ...attached(ADMIN) });
    expect((await read({ RoleDetailList: [role('app'), service, people] })).rules).toEqual(['SEN-AWS-003']);
  });
});

it('entrar em qualquer grupo é agir por outros, para quem é usuário', async () => {
  const join = policy(allow('iam:AddUserToGroup'));
  expect((await asUser({ p: join })).rules).toEqual(['SEN-AWS-005']);
  expect((await asRole({ p: join })).rules).toEqual([]);
});

describe('variáveis no recurso', () => {
  const OWN = `${IAM}:user/\${aws:username}`;
  const inGroup = (document: string) =>
    read({ GroupDetailList: [{ Arn: `${IAM}:group/time`, GroupName: 'time', ...inline('GroupPolicyList', { p: document }) }], UserDetailList: [user('ana', { GroupList: ['time'] })] });

  it('cuidar da própria chave e da própria senha não é agir por outro', async () => {
    const own = policy(allow(['iam:CreateAccessKey', 'iam:UpdateLoginProfile'], OWN));
    expect(await asUser({ p: own })).toMatchObject({ rules: [], warnings: [] });
    expect(await inGroup(own)).toMatchObject({ rules: [], warnings: [] });
  });

  it('mudar as próprias permissões é controle total', async () => {
    const own = policy(allow('iam:PutUserPolicy', OWN));
    expect((await asUser({ p: own })).rules).toEqual(['SEN-AWS-003']);
    expect((await inGroup(own)).rules).toEqual(['SEN-AWS-003']);
  });

  it('variável desconhecida deixa em dúvida', async () => {
    const { rules, warnings } = await asRole({ p: policy(allow('iam:PutRolePolicy', `${IAM}:role/\${aws:PrincipalTag/time}`)) });
    expect(rules).toEqual([]);
    expect(warnings).toEqual([expect.stringContaining('Política não avaliada')]);
  });
});

describe('o que não dá para decidir vira aviso, nunca achado nem caminho', () => {
  const FULL = policy(allow('*'));
  it.each<[string, Readonly<Record<string, string>>, object]>([
    ['condição na permissão', { p: policy(allow('*', '*', CONDITION)) }, {}],
    ['negação com condição', { p: FULL, n: policy(deny('*', '*', CONDITION)) }, {}],
    ['negação que usa variável', { p: policy(allow('iam:PutRolePolicy', `${IAM}:role/app`), deny('iam:PutRolePolicy', `${IAM}:role/\${aws:PrincipalTag/time}`)) }, {}],
    ['limite com condição', { p: FULL }, { PermissionsBoundary: { PermissionsBoundaryArn: `${IAM}:policy/limite-condicional` } }],
    ['limite que não veio na resposta', { p: FULL }, { PermissionsBoundary: { PermissionsBoundaryArn: `${IAM}:policy/sumiu` } }],
    ['limite que deixa mudar permissões, mas não tudo', { p: policy(allow('iam:PutRolePolicy')) }, { PermissionsBoundary: { PermissionsBoundaryArn: `${IAM}:policy/so-iam` } }],
  ])('%s', async (_name, policies, more) => {
    const limits = [managed(`${IAM}:policy/limite-condicional`, policy(allow('*', '*', CONDITION))), managed(`${IAM}:policy/so-iam`, policy(allow('iam:*')))];
    const { rules, warnings, toAccount } = await read({ RoleDetailList: [role('app', { ...inline('RolePolicyList', policies), ...more })] }, limits);
    expect(rules.filter((rule) => rule === 'SEN-AWS-004')).toEqual([]);
    expect(toAccount).toBe(0);
    expect(warnings.join('\n')).toMatch(/Política não (?:avaliada|lida)/);
  });

  it('o aviso junta quem tem a mesma política', async () => {
    const conditional = managed(ADMIN, policy(allow('*', '*', CONDITION)));
    const { warnings } = await read({ RoleDetailList: ['a', 'b', 'c', 'd', 'app'].map((name) => role(name, attached(ADMIN))) }, [conditional]);
    expect(warnings).toEqual([expect.stringMatching(/^Política não avaliada \(arn:aws:iam::aws:policy\/AdministratorAccess\), de role\/a, role\/app, role\/b e mais 2:/)]);
  });

  it('política que não veio ou não se entende fica como não lida', async () => {
    for (const reading of [await read({ RoleDetailList: [role('app', attached(`${IAM}:policy/sumiu`))] }), await asRole({ p: 'isto não é JSON' }), await asRole({ p: '%E0%A4%A' }), await asRole({ p: policy({ Effect: 'Allow', Resource: '*' }) })]) {
      expect(reading).toMatchObject({ rules: [], toAccount: 0, unread: 1 });
      expect(reading.warnings).toEqual([expect.stringContaining('Política não lida')]);
    }
  });

  it('um poder menor certo não esconde o maior que ficou em dúvida', async () => {
    const { rules, warnings } = await asRole({ p: policy(allow('*', '*', CONDITION), allow('iam:PassRole')) });
    expect(rules).toEqual(['SEN-AWS-005']);
    expect(warnings).toEqual([expect.stringContaining('Política não avaliada (embutida/p)')]);
  });
});

describe('o que tira o poder de verdade', () => {
  it.each<[string, Readonly<Record<string, string>>, object, string[]]>([
    ['negação de tudo', { p: policy(allow('*')), n: policy(deny('*')) }, {}, []],
    ['limite que só deixa o S3', { p: policy(allow('*')) }, { PermissionsBoundary: { PermissionsBoundaryArn: `${IAM}:policy/so-s3` } }, []],
    ['limite que deixa tudo não tira nada', { p: policy(allow('*')) }, { PermissionsBoundary: { PermissionsBoundaryArn: ADMIN } }, ['SEN-AWS-004']],
    ['negar uma coisa só não tira o controle', { p: policy(allow('*')), n: policy(deny('s3:DeleteBucket')) }, {}, ['SEN-AWS-004']],
    ['negar o IAM ainda deixa quase tudo', { p: policy(allow('*')), n: policy(deny('iam:*')) }, {}, ['SEN-AWS-004']],
    ['trava de região não alcança o IAM, que dá o controle', { p: policy(allow('*')), n: policy({ Effect: 'Deny', NotAction: ['iam:*', 'sts:*'], Resource: '*', Condition: { StringNotEquals: { 'aws:RequestedRegion': 'sa-east-1' } } }) }, {}, ['SEN-AWS-004']],
    ['negar entregar papel', { p: policy(allow('iam:PassRole')), n: policy(deny('iam:PassRole')) }, {}, []],
  ])('%s', async (_name, policies, more, expected) => {
    const limits = [ADMIN_POLICY, managed(`${IAM}:policy/so-s3`, policy(allow('s3:*')))];
    const { rules, toAccount } = await read({ RoleDetailList: [role('app', { ...inline('RolePolicyList', policies), ...more })] }, limits);
    expect(rules).toEqual(expected);
    expect(toAccount).toBe(expected.length);
  });
});

describe('quem pode assumir o papel', () => {
  const trusting = (...statements: readonly object[]) => read({ RoleDetailList: [role('app'), role('aberto', { AssumeRolePolicyDocument: policy(...statements) })] });
  const open = (more: object = {}) => ({ Effect: 'Allow', Action: 'sts:AssumeRole', Principal: { AWS: '*' }, ...more });

  it.each<[string, object]>([
    ['Principal "*"', open({ Principal: '*' })],
    ['conta "*"', open()],
    ['"*" no meio de uma lista', open({ Principal: { AWS: [`${IAM}:root`, '*'] } })],
    ['todos menos um', open({ Principal: undefined, NotPrincipal: { AWS: `${IAM}:user/x` } })],
  ])('qualquer conta: %s', async (_name, statement) => {
    const { rules, details } = await trusting(statement);
    expect(rules).toEqual(['SEN-AWS-006']);
    expect(details[0]).toContain('role/aberto aceita qualquer conta da AWS');
  });

  it.each<[string, object]>([
    ['um serviço', { Effect: 'Allow', Action: 'sts:AssumeRole', Principal: { Service: 'ec2.amazonaws.com' } }],
    ['a própria conta', open({ Principal: { AWS: `${IAM}:root` } })],
    ['negação', { ...open(), Effect: 'Deny' }],
  ])('não acusa %s', async (_name, statement) => {
    expect(await trusting(statement)).toMatchObject({ rules: [], warnings: [] });
  });

  it('com condição, não dá para saber', async () => {
    const { rules, warnings } = await trusting(open({ Condition: { StringEquals: { 'aws:PrincipalOrgID': 'o-exemplo' } } }));
    expect(rules).toEqual([]);
    expect(warnings).toEqual([expect.stringContaining('Papel não avaliado (role/aberto)')]);
  });
});

describe('leitura do texto', () => {
  it('aceita escapado, como vem do IAM, e puro, como vem do S3', () => {
    const text = '{"Statement":{"Effect":"Allow","Action":"s3:*","Resource":"*"}}';
    expect(parsePolicy(encodeURIComponent(text))).toEqual(parsePolicy(text));
    expect(parsePolicy(EC2_TRUST)).toHaveLength(1);
  });

  it.each<[string, string, boolean]>([
    ['*', 'qualquer', true],
    ['*', '', true],
    ['iam:*Policy', 'iam:PutRolePolicy', true],
    ['iam:*Policy', 'iam:PutRolePolicyX', false],
    ['a?c', 'abc', true],
    ['a?c', 'ac', false],
    ['a*b*c', 'a-b-b-c', true],
    ['a.c', 'abc', false],
    ['', 'a', false],
  ])('curinga %s com %s: %s', (pattern, text, expected) => {
    expect(matches(pattern, text)).toBe(expected);
  });

  it('padrão feito para travar responde na hora', () => {
    const started = performance.now();
    expect(matches('*a'.repeat(400) + 'b', 'a'.repeat(4000))).toBe(false);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
