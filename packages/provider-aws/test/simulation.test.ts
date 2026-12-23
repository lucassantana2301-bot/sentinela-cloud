import { describe, expect, it } from 'vitest';
import type { Finding, Inventory } from '@sentinela/core';
import { evaluate, findAttackPaths, pathsAfterFixes, securityScore } from '@sentinela/core';
import { collectAwsInventory, createDemoAwsClient, DEMO_ACCOUNT_ID } from '@sentinela/provider-aws';
import { parsePolicy } from '../src/policy.js';
import type { Answers } from './account.js';
import { ADMIN, ADMIN_POLICY, allow, attached, db, deny, fakeAws, GROUP, groupRule, IAM, identities, inline, machines, managed, policy, publicBlock, role, vm } from './account.js';

type Json = Record<string, unknown>;

/**
 * O conserto de cada regra, feito nas respostas da AWS, e não no inventário: assim a varredura seguinte passa de novo
 * por toda a leitura das políticas. O conserto manda levar as negações para a política nova; `keepsDenies` falso é
 * quem esquece e as perde junto.
 */
function applyFix(answers: Answers, { ruleId, resource, detail }: Finding, keepsDenies: boolean): Answers {
  const next = structuredClone(answers) as Record<string, Json>;
  const lastPart = resource.id.split('/').at(-1);
  switch (ruleId) {
    case 'SEN-AWS-003':
    case 'SEN-AWS-004':
    case 'SEN-AWS-005': {
      const [, owner, inlineName, arn] = /^(\S+) tem a política (?:embutida (\S+)|\S+ \((\S+)\)), que /.exec(detail) ?? [];
      const roles = (next['GetAccountAuthorizationDetails']?.['RoleDetailList'] ?? []) as Json[];
      for (const item of roles.filter(({ Arn }) => String(Arn).endsWith(`:${owner ?? ''}`))) {
        item['RolePolicyList'] = ((item['RolePolicyList'] ?? []) as Json[]).flatMap((held) => {
          if (held['PolicyName'] !== inlineName) return [held];
          const denies = parsePolicy(String(held['PolicyDocument'])).filter(({ Effect }) => Effect === 'Deny');
          return keepsDenies && denies.length > 0 ? [{ ...held, PolicyDocument: policy(...denies) }] : [];
        });
        item['AttachedManagedPolicies'] = ((item['AttachedManagedPolicies'] ?? []) as Json[]).filter(({ PolicyArn }) => PolicyArn !== arn);
      }
      break;
    }
    case 'SEN-NET-001':
    case 'SEN-NET-002':
    case 'SEN-NET-004': {
      const rules = next['DescribeSecurityGroupRules']?.['SecurityGroupRules'] as Json[];
      next['DescribeSecurityGroupRules'] = { SecurityGroupRules: rules.filter(({ SecurityGroupRuleId }) => SecurityGroupRuleId !== lastPart) };
      break;
    }
    case 'SEN-NET-003':
      for (const { Instances } of next['DescribeInstances']?.['Reservations'] as { Instances: Json[] }[]) {
        for (const item of Instances.filter(({ InstanceId }) => InstanceId === lastPart)) {
          item['NetworkInterfaces'] = (item['NetworkInterfaces'] as Json[]).map(({ Groups }) => ({ Groups }));
        }
      }
      break;
    case 'SEN-SQL-001':
      for (const item of next['DescribeDBInstances']?.['DBInstances'] as Json[]) item['PubliclyAccessible'] = false;
      break;
  }
  const isBucket = ruleId === 'SEN-STO-001' || ruleId === 'SEN-STO-002';
  return { ...next, GetPublicAccessBlock: isBucket ? publicBlock(true) : answers.GetPublicAccessBlock } as Answers;
}

async function scan(answers: Answers) {
  const inventory = await collectAwsInventory(fakeAws(answers), { now: () => new Date('2026-12-22T12:00:00Z') });
  const findings = evaluate(inventory);
  return { findings, paths: findAttackPaths(inventory, findings) };
}

/** Sorteio que se repete: o mesmo número dá sempre a mesma conta. */
function dice(seed: number) {
  let state = seed;
  const next = (): number => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return state / 0x80000000;
  };
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
  return { next, pick, some: <T>(items: readonly T[], chance: number): T[] => items.filter(() => next() < chance) };
}

const CONDITION = { Condition: { IpAddress: { 'aws:SourceIp': '198.51.100.0/24' } } };
const LIMIT = `${IAM}:policy/limite`;
const POLICIES: Readonly<Record<string, string>> = {
  tudo: policy(allow('*')),
  'tudo-menos-iam': policy({ Effect: 'Allow', NotAction: 'iam:*', Resource: '*' }),
  'tudo-com-condicao': policy(allow('*', '*', CONDITION)),
  'muda-iam': policy(allow('iam:PutRolePolicy')),
  'muda-iam-e-nega-o-resto': policy(allow('iam:PutRolePolicy'), { Effect: 'Deny', NotAction: 'iam:*', Resource: '*' }),
  'entrega-papel': policy(allow('iam:PassRole')),
  'assume-papel-e-nega-iam': policy(allow('sts:AssumeRole'), deny('iam:*')),
  'nega-com-condicao': policy(deny('ec2:*', '*', CONDITION), allow('sts:AssumeRole')),
  'exige-mfa': policy({ Effect: 'Deny', NotAction: 'iam:ListUsers', Resource: '*', Condition: { BoolIfExists: { 'aws:MultiFactorAuthPresent': 'false' } } }, allow('sts:AssumeRole')),
  'so-le': policy(allow('s3:Get*')),
};

function randomAccount(seed: number): Answers {
  const { next, pick, some } = dice(seed);
  const roles = ['app', 'app2'].map((name) =>
    role(name, {
      ...inline('RolePolicyList', Object.fromEntries(some(Object.entries(POLICIES), 0.3))),
      ...(next() < 0.3 ? attached(ADMIN) : {}),
      ...(next() < 0.2 ? { PermissionsBoundary: { PermissionsBoundaryArn: LIMIT } } : {}),
    }),
  );
  const groups = [GROUP, 'sg-0a1b2c3d4e5f60002'];
  const rules = Array.from({ length: 1 + Math.floor(next() * 5) }, () =>
    groupRule(pick([22, 443, 5432, 'all', [20, 6000]] as const) as never, pick([{ CidrIpv4: '0.0.0.0/0' }, { CidrIpv6: '::/0' }, { CidrIpv4: '10.0.0.0/8' }]), { GroupId: pick(groups) }),
  );
  const machine = (id: number): object =>
    vm({
      InstanceId: `i-0a1b2c3d4e5f6000${id}`,
      ...(next() < 0.8 ? { IamInstanceProfile: { Arn: `${IAM}:instance-profile/${pick(['app', 'app2'])}` } } : { IamInstanceProfile: undefined }),
      MetadataOptions: { HttpTokens: pick(['optional', 'required']), HttpEndpoint: next() < 0.9 ? 'enabled' : 'disabled' },
      NetworkInterfaces: [
        {
          ...(next() < 0.8 ? { Association: { PublicIp: `203.0.113.${id}` } } : {}),
          ...(next() < 0.3 ? { Ipv6Addresses: [{ Ipv6Address: `2001:db8::${id}` }] } : {}),
          Groups: some(groups, 0.7).map((GroupId) => ({ GroupId })),
        },
      ],
    });
  return {
    DescribeSecurityGroups: { SecurityGroups: groups.map((GroupId, i) => ({ GroupId, GroupName: `grupo-${i}` })) },
    DescribeSecurityGroupRules: { SecurityGroupRules: rules },
    DescribeInstances: machines(machine(1), machine(2)),
    DescribeDBInstances: { DBInstances: [db({ PubliclyAccessible: next() < 0.5, VpcSecurityGroups: [{ VpcSecurityGroupId: pick(groups) }] })] },
    ListBuckets: { Buckets: [{ Name: 'fotos' }] },
    GetPublicAccessBlock: publicBlock(false, { RestrictPublicBuckets: next() < 0.3 }),
    GetBucketPolicyStatus: { PolicyStatus: { IsPublic: next() < 0.5 } },
    GetAccountAuthorizationDetails: identities({ RoleDetailList: roles }, [ADMIN_POLICY, managed(LIMIT, policy(allow(['iam:*', 's3:*'])))]),
  };
}

const MATTERS = /^SEN-(?:AWS-00[45]|NET-00[1-4]|STO-00[12]|SQL-001)$/;

describe('a simulação nunca promete menos caminhos do que a varredura seguinte mostra', () => {
  it.each([
    ['levando as negações para a política nova', true],
    ['mesmo perdendo as negações, para os caminhos que já se conheciam', false],
  ])('em contas sorteadas, com qualquer conjunto de consertos, %s', async (_name, keepsDenies) => {
    let compared = 0;
    let closed = 0;
    for (let seed = 1; seed <= 200; seed += 1) {
      const answers = randomAccount(seed);
      const today = await scan(answers);
      if (today.paths.length === 0) continue;
      const known = new Set(today.paths.map(({ id }) => id));
      const { some } = dice(seed * 7919);
      const candidates = today.findings.filter(({ ruleId }) => MATTERS.test(ruleId));
      for (const chosen of [...candidates.map((finding) => [finding]), some(candidates, 0.5), candidates]) {
        const left = pathsAfterFixes(today.paths, new Set(chosen.map(({ id }) => id)));
        // Um caminho que segue até a conta já inclui a tomada da máquina: promete mais, não menos.
        const promised = new Set(left.flatMap(({ id, shorter }) => [id, ...(shorter === undefined ? [] : [shorter.id])]));
        const real = await scan(chosen.reduce((account, finding) => applyFix(account, finding, keepsDenies), answers));
        const missing = real.paths.filter(({ id }) => !promised.has(id) && (keepsDenies || known.has(id))).map(({ title }) => title);
        expect({ seed, chosen: chosen.map(({ ruleId, detail }) => `${ruleId} ${detail}`), missing }).toMatchObject({ missing: [] });
        compared += 1;
        if (left.length < today.paths.length) closed += 1;
      }
    }
    // Sem isto, um sorteio que não abre caminho nenhum passaria sem provar nada.
    expect(compared).toBeGreaterThan(300);
    expect(closed).toBeGreaterThan(50);
  });

  it('duas políticas amplas no mesmo papel: tirar uma não basta', async () => {
    const answers = { ...randomAccount(1), DescribeSecurityGroupRules: { SecurityGroupRules: [groupRule(22)] }, DescribeInstances: machines(vm()), GetAccountAuthorizationDetails: identities({ RoleDetailList: [role('app', { ...inline('RolePolicyList', { tudo: POLICIES['tudo'] ?? '' }), ...attached(ADMIN) })] }) };
    const { paths } = await scan(answers);
    const toAccount = paths.find(({ steps }) => steps.at(-1)?.kind === 'project');
    expect(toAccount?.brokenByTogether).toHaveLength(1);
    expect(toAccount?.brokenByTogether?.[0]).toHaveLength(2);
    expect(toAccount?.impact).toContain('mais de uma política');
  });

  it('com outra política em dúvida, corrigir a identidade não aparece como solução', async () => {
    const both = role('app', inline('RolePolicyList', { tudo: POLICIES['tudo'] ?? '', duvida: POLICIES['tudo-com-condicao'] ?? '' }));
    const { findings, paths } = await scan({ ...randomAccount(1), DescribeSecurityGroupRules: { SecurityGroupRules: [groupRule(22)] }, DescribeInstances: machines(vm()), GetAccountAuthorizationDetails: identities({ RoleDetailList: [both] }) });
    const broad = findings.find(({ ruleId }) => ruleId === 'SEN-AWS-004');
    const toAccount = paths.find(({ steps }) => steps.at(-1)?.kind === 'project');
    expect(broad).toBeDefined();
    expect(toAccount?.brokenBy).not.toContain(broad?.id);
    expect(toAccount?.impact).toContain('não deu para avaliar');
  });
});

const shop: Inventory = await collectAwsInventory(createDemoAwsClient(), { now: () => new Date('2026-11-23T12:00:00.000Z') });
const demo = { findings: evaluate(shop), paths: findAttackPaths(shop, evaluate(shop)) };

describe('loja de demonstração', () => {
  it('começa mal, sem zerar a pontuação, e não deixa nada sem leitura', () => {
    expect(demo.findings.map(({ ruleId }) => ruleId)).toEqual([
      'SEN-AWS-001', 'SEN-STO-001',
      'SEN-AWS-003', 'SEN-AWS-004', 'SEN-NET-002',
      'SEN-AWS-007', 'SEN-AWS-008', 'SEN-AWS-009', 'SEN-NET-003', 'SEN-SQL-003',
      'SEN-STO-002',
    ]);
    expect(securityScore(demo.findings)).toBeGreaterThan(0);
    expect([shop.warnings, shop.unread]).toEqual([[], []]);
  });

  it('leva da internet à conta pelo papel da máquina e, direto, às fotos', () => {
    expect(demo.paths.map(({ severity, steps }) => [severity, ...steps.slice(1).map(({ label }) => label)])).toEqual([
      ['critica', 'site-web: tcp 22', 'site', 'app-site', DEMO_ACCOUNT_ID],
      ['critica', 'example-loja-fotos'],
      ['alta', 'site-web: tcp 443', 'site', 'app-site', DEMO_ACCOUNT_ID],
    ]);
  });

  it('só usa conta, IP e chave reservados para exemplo', async () => {
    const client = createDemoAwsClient();
    const everything = JSON.stringify([shop, await client.read('ListAccessKeys', { UserName: 'relatorio' }, { region: 'us-east-1' })]);
    const ips = everything.match(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g) ?? [];
    expect(ips.filter((ip) => ip !== '0.0.0.0' && !ip.startsWith('203.0.113.'))).toEqual([]);
    expect(new Set(everything.match(/(?<=:)\d{12}(?=:)/g))).toEqual(new Set(['123456789012']));
    expect(new Set(everything.match(/A[KS]IA[A-Z0-9]{16}/g))).toEqual(new Set(['AKIAIOSFODNN7EXAMPLE']));
  });
});
