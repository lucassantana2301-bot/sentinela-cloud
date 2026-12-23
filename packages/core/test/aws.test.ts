import { execFileSync, spawnSync } from 'node:child_process';
import type { AwsRuleId, Finding, Inventory, ResourceKind, ResourceRef, TrailGap } from '@sentinela/core';
import {
  AWS_RULE_CATALOG, awsRegionId, awsRemediationFor, awsRemediationForFinding, catalogFor, commandSteps, compareScans, evaluate, findAttackPaths, remediationForFinding, RULE_CATALOG,
} from '@sentinela/core';
import { describe, expect, it } from 'vitest';
import type { AwsRemediation, AwsTarget } from '../src/remediation-aws.js';
import { accountKey, bucket, database, firewall, grant, inventory, publicMachine, tcp } from './builders.js';

const ACCOUNT_ID = '123456789012';
const IAM = `arn:aws:iam::${ACCOUNT_ID}`;
const ADMIN = 'arn:aws:iam::aws:policy/AdministratorAccess';
const RULE_IDS: readonly AwsRuleId[] = AWS_RULE_CATALOG.map(({ id }) => id);

const ref = (kind: ResourceKind, id: string, name: string, location?: string): ResourceRef => ({ provider: 'aws', kind, id, name, ...(location === undefined ? {} : { location }) });
const ACCOUNT = ref('project', `${IAM}:root`, ACCOUNT_ID);
const VM = ref('instance', `arn:aws:ec2:sa-east-1:${ACCOUNT_ID}:instance/i-0a1b2c3d4e5f60001`, 'site', 'sa-east-1');
const RULE = ref('firewall', `arn:aws:ec2:sa-east-1:${ACCOUNT_ID}:security-group/sg-0a1b2c3d4e5f60001/security-group-rule/sgr-0a1b2c3d4e5f60001`, 'site-web: tcp 22', 'sa-east-1');
const DB = ref('database', `arn:aws:rds:sa-east-1:${ACCOUNT_ID}:db:pedidos`, 'pedidos', 'sa-east-1');
const BUCKET = ref('bucket', 'arn:aws:s3:::example-fotos', 'example-fotos', 'sa-east-1');
const KEY = ref('service-account-key', `${IAM}:user/time/ana/access-key/AKIAIOSFODNN7EXAMPLE`, 'ana (final MPLE)');

const aws = (overrides: Partial<Inventory> = {}): Inventory =>
  inventory({ provider: 'aws', scope: `accounts/${ACCOUNT_ID}`, account: { resource: ACCOUNT, rootMfa: true, rootAccessKey: false, trail: 'complete' }, ...overrides });
const role = (policy: string) => grant(`${IAM}:role/app`, 'service-account', { resource: ACCOUNT, role: policy, broadRole: true, power: 'full' });

/** Uma conta com todas as falhas que as regras acusam. */
const EVERYTHING = aws({
  account: { resource: ACCOUNT, rootMfa: false, rootAccessKey: true, trail: 'none' },
  grants: [
    grant(`${IAM}:user/time/ana`, 'user', { resource: ACCOUNT, role: 'embutida/libera-tudo', broadRole: true, power: 'full' }),
    role(ADMIN),
    grant(`${IAM}:group/devs`, 'group', { resource: ACCOUNT, role: `${IAM}:policy/time/entrega`, power: 'attach' }),
    grant('*', 'public', { resource: ACCOUNT, role: 'role/aberto' }),
  ],
  instances: [publicMachine('site', { resource: VM, networks: ['sg-1'], identity: { email: 'role/app', isDefault: false, fullScope: true }, acceptsImdsV1: true })],
  firewallRules: [
    firewall('ssh', { resource: RULE, network: 'sg-1', allows: [tcp(22)] }),
    firewall('banco', { resource: { ...RULE, id: `${RULE.id}2` }, network: 'sg-1', allows: [tcp(5432)] }),
    firewall('tudo', { resource: { ...RULE, id: `${RULE.id}3` }, network: 'sg-1', allows: [{ protocol: 'all', ports: 'all' }] }),
  ],
  buckets: [bucket('b', { resource: BUCKET, publicGrants: [{ role: 'ler', member: 'allUsers' }], publicAccessPrevention: 'not-enforced', uniformAccess: false })],
  databases: [database('db', { resource: DB, hasPublicIp: true, authorizedRanges: ['0.0.0.0/0'], automaticBackups: false })],
  serviceAccountKeys: [{ ...accountKey('2024-01-01T00:00:00Z'), resource: KEY, email: 'user/time/ana' }],
});
const ALL_FINDINGS = evaluate(EVERYTHING);

describe('catálogo', () => {
  it('cada regra tem ID próprio, e a que divide o ID com o Google Cloud é a mesma falha', () => {
    expect(new Set(RULE_IDS).size).toBe(RULE_IDS.length);
    const google = new Map<string, (typeof RULE_CATALOG)[number]>(RULE_CATALOG.map((rule) => [rule.id, rule]));
    const shared = AWS_RULE_CATALOG.filter(({ id }) => google.has(id));
    expect(shared).toHaveLength(9);
    for (const { remediation, ...rule } of shared) {
      const { remediation: ofGoogle, ...original } = google.get(rule.id) ?? { remediation: '' };
      expect(rule).toEqual(original);
      expect(remediation).not.toBe(ofGoogle);
    }
    expect(RULE_CATALOG.filter(({ id }) => id.startsWith('SEN-AWS-'))).toEqual([]);
  });

  it('nenhum texto da AWS fala do Google Cloud, nem o contrário', () => {
    const awsText = JSON.stringify([AWS_RULE_CATALOG, ALL_FINDINGS, findAttackPaths(EVERYTHING, ALL_FINDINGS), RULE_IDS.map((id) => awsRemediationFor(id))]);
    expect(awsText).not.toMatch(/google|gcloud|allAuthenticatedUsers|\bprojeto\b/i);
    expect(JSON.stringify(RULE_CATALOG)).not.toMatch(/\bAWS\b|\baws\b/);
  });

  it('a nuvem do inventário escolhe as regras', () => {
    expect(catalogFor('gcp')).toBe(RULE_CATALOG);
    expect(new Set(ALL_FINDINGS.map(({ ruleId }) => ruleId))).toEqual(new Set(RULE_IDS));
    expect(evaluate(aws())).toEqual([]);
  });
});

describe('regras da AWS', () => {
  it('conta cada falha com os nomes da AWS', () => {
    const detail = (ruleId: AwsRuleId) => ALL_FINDINGS.find((finding) => finding.ruleId === ruleId)?.detail;
    expect(detail('SEN-AWS-003')).toBe('user/time/ana tem a política embutida libera-tudo, que dá controle amplo sobre a conta.');
    expect(detail('SEN-AWS-004')).toBe(`role/app tem a política AdministratorAccess (${ADMIN}), que dá controle amplo sobre a conta.`);
    expect(detail('SEN-AWS-005')).toContain(`group/devs tem a política entrega (${IAM}:policy/time/entrega), que deixa entregar`);
    expect(detail('SEN-AWS-006')).toContain('role/aberto aceita qualquer conta da AWS');
    expect(detail('SEN-AWS-007')).toContain('A chave vale como senha de user/time/ana. Foi criada há 731 dias');
    expect(detail('SEN-AWS-009')).toContain('Não há trilha ligada');
    expect(detail('SEN-STO-001')).toBe('Aberto para qualquer pessoa na internet (ler).');
  });

  it('máquina sem papel não tem credencial a entregar', () => {
    const vm = publicMachine('x', { resource: VM, acceptsImdsV1: true });
    expect(evaluate(aws({ instances: [vm] })).map(({ ruleId }) => ruleId)).toEqual(['SEN-NET-003']);
  });

  it('acesso em dúvida nunca vira achado', () => {
    expect(evaluate(aws({ grants: [{ ...role(ADMIN), undecided: true }] }))).toEqual([]);
  });

  it.each(['complete', 'unknown'] as const)('trilha %s não é acusada', (trail) => {
    expect(evaluate(aws({ account: { resource: ACCOUNT, rootMfa: true, rootAccessKey: false, trail } }))).toEqual([]);
  });

  it('dois consertos diferentes do mesmo papel têm IDs diferentes', () => {
    const findings = evaluate(aws({ grants: [role(ADMIN), role('embutida/tudo')] }));
    expect(new Set(findings.map(({ id }) => id)).size).toBe(2);
  });
});

const steps = ({ aws: commands, undo, verify }: AwsRemediation) => [...commands, ...undo.steps, verify];
const allText = (fix: AwsRemediation): string => [...steps(fix).map(({ command }) => command), fix.terraform.code].join('\n');

/** Roda o texto num bash em que `aws` só devolve, um por linha, os argumentos que recebeu. Sem PATH, nenhum ataque acha programa. */
function argumentsSeenByAws(command: string): string[] {
  const script = `PATH=\naws() { printf '%s\\0' "$@"; }\n${command.replace(/ > \S+$/, '')}`;
  const { stdout, status, stderr } = spawnSync('/bin/bash', ['-c', script], { encoding: 'utf8' });
  expect([status, stderr]).toEqual([0, '']);
  return stdout.split('\0').slice(0, -1);
}

const PAYLOADS = [
  "x'; touch /tmp/invadido; '", 'x"; touch /tmp/invadido; "', '$(touch /tmp/invadido)', '`touch /tmp/invadido`', 'x\ntouch /tmp/invadido', '${file("/etc/passwd")}',
  '%{ if true }x%{ endif }', '"\n}\nresource "null_resource" "x" {', 'file:///etc/passwd', 'x y', 'x\u0000y', 'x\u202ey', 'a'.repeat(5000), '',
];

describe('conserto pronto', () => {
  const TARGET = {
    region: 'sa-east-1', ownerType: 'user', ownerName: 'maria.silva+ti@example.com', instanceId: 'i-0a1b2c3d4e5f60001', groupId: 'sg-0a1b2c3d4e5f60001',
    ruleId: 'sgr-0a1b2c3d4e5f60001', bucket: 'example-fotos', database: 'pedidos', trailName: 'geral', accessKeyId: 'AKIAIOSFODNN7EXAMPLE', policyArn: ADMIN, allowedRange: '203.0.113.0/24', port: 443,
  } satisfies AwsTarget;

  it.each(RULE_IDS)('%s tem passos, risco, desfazer e conferir', (ruleId) => {
    const fix = awsRemediationFor(ruleId, TARGET);
    expect(commandSteps(fix)).toBe(fix.aws);
    expect(fix.aws.length).toBeGreaterThan(0);
    expect([fix.risk, fix.undo.note, fix.verify.expected, fix.terraform.note].every((text) => text.length > 10)).toBe(true);
    expect(fix.undo.steps.length).toBeGreaterThan(0);
    for (const { command } of steps(fix)) expect(command).toMatch(/^(?:aws|jq|diff) /);
  });

  it.each(RULE_IDS)('%s chega inteiro à linha de comando', (ruleId) => {
    for (const { command } of steps(awsRemediationFor(ruleId, { ...TARGET, inlinePolicy: '=ls,x' }))) {
      if (!command.startsWith('aws ')) continue;
      const [service, operation, ...options] = argumentsSeenByAws(command);
      expect([service, operation].every((word) => /^[a-z0-9-]+$/.test(word ?? ''))).toBe(true);
      // Todo valor vai colado à opção: solto, um que comece com "-" ou "=" seria mal lido.
      expect(options.every((option) => /^--[a-z0-9-]+(?:=|$)/.test(option))).toBe(true);
    }
  });

  it.each(PAYLOADS)('valor hostil %# vira marcador, em todo campo e regra', (payload) => {
    const hostile = (wrap: (text: string) => string): AwsTarget =>
      Object.fromEntries(Object.keys({ ...TARGET, inlinePolicy: '' }).filter((key) => key !== 'port').map((key) => [key, wrap(payload)]));
    for (const wrap of [(p: string) => p, (p: string) => `arn:aws:iam::aws:policy/${p}`, (p: string) => `i-0a1b2c3d4e5f60001${p}`, (p: string) => `203.0.113.0/24${p}`]) {
      // Sem ataque, o valor embrulhado é um valor comum.
      if (payload === '') continue;
      for (const ruleId of RULE_IDS) {
        const text = allText(awsRemediationFor(ruleId, hostile(wrap)));
        expect(text).not.toContain(payload);
        expect(text).not.toMatch(/invadido|passwd|null_resource/);
      }
    }
  });

  it('nome que imita uma opção, e que o IAM aceita, continua sendo só o valor', () => {
    const [, , ...options] = argumentsSeenByAws(awsRemediationFor('SEN-AWS-007', { ownerName: '--no-verify-ssl', accessKeyId: 'AKIAIOSFODNN7EXAMPLE' }).aws[1]?.command ?? '');
    expect(options).toEqual(['--user-name=--no-verify-ssl', '--access-key-id=AKIAIOSFODNN7EXAMPLE', '--status=Inactive']);
  });

  it('não aceita liberar a internet, ou quase ela, como origem conhecida', () => {
    for (const allowedRange of ['0.0.0.0/0', '0.0.0.0/1', '8.0.0.0/8', '::/0']) {
      expect(allText(awsRemediationFor('SEN-NET-002', { allowedRange }))).toContain('FAIXA_DE_IP');
    }
  });

  it('todo marcador do texto vem explicado', () => {
    for (const [ruleId, target] of [...RULE_IDS.map((id) => [id, {}] as const), ['SEN-AWS-009', { trailName: '?', trailGaps: ['stopped', 'one-region', 'some-events'] }] as const]) {
      const fix = awsRemediationFor(ruleId, target);
      const used = new Set(allText(fix).match(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g));
      expect(new Set(fix.placeholders.map(({ marker }) => marker as string).filter((marker) => marker.includes('_')))).toEqual(used);
    }
  });

  it('o achado traz tudo o que o conserto precisa, sem nada para trocar além do que só a pessoa sabe', () => {
    const fixOf = (ruleId: AwsRuleId) => {
      const finding = ALL_FINDINGS.find((item) => item.ruleId === ruleId);
      const fix = finding === undefined ? undefined : awsRemediationForFinding(finding);
      return fix === undefined ? '' : allText(fix);
    };
    expect(fixOf('SEN-AWS-003')).toContain('aws iam delete-user-policy \\\n  --user-name=ana \\\n  --policy-name=libera-tudo');
    expect(fixOf('SEN-AWS-004')).toContain(`aws iam detach-role-policy \\\n  --role-name=app \\\n  --policy-arn=${ADMIN}`);
    expect(fixOf('SEN-AWS-005')).toContain(`aws iam detach-group-policy \\\n  --group-name=devs \\\n  --policy-arn=${IAM}:policy/time/entrega`);
    expect(fixOf('SEN-AWS-006')).toContain('--role-name=aberto');
    expect(fixOf('SEN-AWS-007')).toContain('--user-name=ana \\\n  --access-key-id=AKIAIOSFODNN7EXAMPLE');
    expect(fixOf('SEN-AWS-008')).toContain('--region=sa-east-1 \\\n  --instance-id=i-0a1b2c3d4e5f60001');
    expect(fixOf('SEN-NET-002')).toContain('--group-id=sg-0a1b2c3d4e5f60001 \\\n  --security-group-rule-ids=sgr-0a1b2c3d4e5f60001');
    expect(fixOf('SEN-SQL-001')).toContain('--db-instance-identifier=pedidos');
    expect(fixOf('SEN-STO-001')).toContain('--bucket=example-fotos');
  });

  const textFor = (overrides: Partial<Inventory>, ruleId: AwsRuleId): string => {
    const finding = evaluate(aws(overrides)).find((item) => item.ruleId === ruleId);
    const fix = finding === undefined ? undefined : awsRemediationForFinding(finding);
    if (fix === undefined) throw new Error('sem conserto');
    return [allText(fix), fix.risk, fix.terraform.note, ...fix.placeholders.map(({ meaning }) => meaning)].join('\n');
  };

  it('trilha que já existe é completada, sem criar outra, que seria cobrada', () => {
    const withTrail = (gaps: readonly TrailGap[]) => ({
      account: { resource: ACCOUNT, rootMfa: true, rootAccessKey: false, trail: 'partial' as const, nearestTrail: { name: 'geral', region: 'us-east-1', gaps } },
    });
    const writes = textFor(withTrail(['some-events']), 'SEN-AWS-009');
    expect(writes).toContain('aws cloudtrail put-event-selectors \\\n  --region=us-east-1 \\\n  --trail-name=geral \\\n  --event-selectors=ReadWriteType=All,IncludeManagementEvents=true');
    expect(writes).not.toMatch(/create-trail|update-trail|start-logging/);
    const region = textFor(withTrail(['stopped', 'one-region']), 'SEN-AWS-009');
    expect(region).toMatch(/update-trail[^]*start-logging/);
    expect(region).not.toContain('create-trail');
    expect(textFor({ account: { resource: ACCOUNT, rootMfa: true, rootAccessKey: false, trail: 'none' } }, 'SEN-AWS-009')).toContain('create-trail');
  });

  it('tirar o IP pelo Terraform recria a máquina e apaga o disco: isso vem dito', () => {
    const fix = awsRemediationFor('SEN-NET-003');
    expect(fix.risk).toMatch(/Terraform, a máquina é apagada e criada de novo, e o que está no disco raiz se perde/);
    expect(fix.terraform.note).toMatch(/recria a máquina.*disco raiz é apagado.*snapshot/);
  });

  it('regra de IPv6 é trocada e desfeita em IPv6', () => {
    const rule = firewall('ssh', { resource: RULE, sourceRanges: ['::/0'], allows: [tcp(22)] });
    const text = textFor({ firewallRules: [rule] }, 'SEN-NET-002');
    expect(text).toContain('Ipv6Ranges=[{CidrIpv6=FAIXA_DE_IPV6}]');
    expect(text).toContain('cidr_ipv6         = "FAIXA_DE_IPV6"');
    expect(text).toContain('Ipv6Ranges=[{CidrIpv6=::/0}]');
    expect(text).not.toMatch(/ IpRanges|cidr_ipv4|FAIXA_DE_IP\b/);
    expect(textFor({ firewallRules: [{ ...rule, sourceRanges: ['0.0.0.0/0'] }] }, 'SEN-NET-002')).toContain('IpRanges=[{CidrIp=FAIXA_DE_IP}]');
  });

  it('papel do Identity Center não tem comando: o IAM recusaria', () => {
    const name = 'role/aws-reserved/sso.amazonaws.com/AWSReservedSSO_Admin_1';
    const [finding] = evaluate(aws({ grants: [grant(`${IAM}:${name}`, 'group', { resource: ACCOUNT, role: ADMIN, broadRole: true, power: 'full' })] }));
    expect(finding?.ruleId).toBe('SEN-AWS-003');
    expect(awsRemediationForFinding(finding as Finding)).toBeUndefined();
  });

  it('nunca mistura as nuvens: o conserto de uma não aparece no achado da outra', () => {
    const [google] = evaluate(inventory({ firewallRules: [firewall('ssh', { allows: [tcp(22)] })] }));
    const ofAws = ALL_FINDINGS.find(({ ruleId }) => ruleId === 'SEN-NET-002');
    expect(google?.ruleId).toBe('SEN-NET-002');
    expect(awsRemediationForFinding(google as Finding)).toBeUndefined();
    expect(remediationForFinding(ofAws as Finding)).toBeUndefined();
  });
});

describe.skipIf(spawnSync('jq', ['--version']).status !== 0)('SEN-AWS-006, com o jq de verdade', () => {
  const close = (trust: object): unknown => {
    const command = awsRemediationFor('SEN-AWS-006').aws[1]?.command ?? '';
    const script = command.replace(/ confianca-antes\.json > \S+$/, '').replace('ARN_DE_QUEM_PRECISA', 'NOVO');
    return JSON.parse(execFileSync('bash', ['-c', script], { input: JSON.stringify(trust), encoding: 'utf8' }));
  };
  const open = (Principal: unknown) => ({ Effect: 'Allow', Action: 'sts:AssumeRole', Principal });

  it('troca só a permissão aberta', () => {
    const service = open({ Service: 'ec2.amazonaws.com' });
    const denial = { ...open('*'), Effect: 'Deny' };
    expect(close({ Statement: [open('*'), open({ AWS: '*' }), open({ AWS: [`${IAM}:root`, '*'] }), service, denial] })).toEqual({
      Statement: [open({ AWS: 'NOVO' }), open({ AWS: 'NOVO' }), open({ AWS: 'NOVO' }), service, denial],
    });
  });

  it('não mexe na que tem condição, que o achado não acusa', () => {
    const limited = { ...open('*'), Condition: { StringEquals: { 'aws:PrincipalOrgID': 'o-exemplo' } } };
    expect(close({ Statement: [limited, { ...open('*'), Condition: {} }] })).toEqual({ Statement: [limited, { ...open({ AWS: 'NOVO' }), Condition: {} }] });
  });

  it('fecha também a que aceita todos menos alguns', () => {
    expect(close({ Statement: [{ Effect: 'Allow', Action: 'sts:AssumeRole', NotPrincipal: { AWS: 'x' } }] })).toEqual({ Statement: [open({ AWS: 'NOVO' })] });
  });

  it('aceita uma permissão só, fora de lista', () => {
    expect(close({ Statement: open('*') })).toEqual({ Statement: [open({ AWS: 'NOVO' })] });
  });
});

describe('região não verificada', () => {
  const scan = (from: Inventory) => {
    const findings = evaluate(from);
    return { findings, attackPaths: findAttackPaths(from, findings), inventory: { warnings: [], unread: from.unread ?? [] } };
  };
  const before = scan(EVERYTHING);
  const now = (regions: readonly string[]) =>
    scan({ ...EVERYTHING, instances: [], firewallRules: [], databases: [], buckets: [], unread: regions.map((region) => ({ id: awsRegionId(region, ACCOUNT_ID), name: region, part: 'resource' as const })) });

  it('o que sumiu dela não foi corrigido; o que vale para a conta inteira, sim', () => {
    const { findings, paths } = compareScans(before, now(['sa-east-1']));
    expect(new Set(findings.unverified.map(({ resource }) => resource.kind))).toEqual(new Set(['instance', 'firewall', 'database']));
    expect(new Set(findings.fixed.map(({ resource }) => resource.kind))).toEqual(new Set(['bucket']));
    expect(paths.closed.map(({ steps: at }) => at.at(-1)?.kind)).toEqual(['bucket']);
    expect(paths.unverified.length).toBeGreaterThan(0);
  });

  it('outra região, ou outra conta, não esconde nada', () => {
    expect(compareScans(before, now(['us-east-1'])).findings.unverified).toEqual([]);
    const foreign = { ...now([]), inventory: { warnings: [], unread: [{ id: awsRegionId('sa-east-1', '999999999999'), name: 'x', part: 'resource' as const }] } };
    expect(compareScans(before, foreign).findings.unverified).toEqual([]);
  });

  it('voltar a ler a região não transforma o que já estava lá em novidade', () => {
    const { findings } = compareScans(now(['sa-east-1']), before);
    expect(findings.seenAgain.some(({ ruleId }) => ruleId === 'SEN-NET-002')).toBe(true);
    expect(findings.opened.every(({ resource }) => resource.kind === 'bucket')).toBe(true);
  });
});
