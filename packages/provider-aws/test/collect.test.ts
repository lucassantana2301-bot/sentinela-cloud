import { describe, expect, it } from 'vitest';
import { evaluate, findAttackPaths } from '@sentinela/core';
import { AwsAccessError, collectAwsInventory } from '@sentinela/provider-aws';
import type { AwsOperation } from '../src/operations.js';
import { OPERATIONS } from '../src/operations.js';
import type { Answers } from './account.js';
import {
  ACCOUNT, ADMIN, ADMIN_POLICY, allow, attached, db, fakeAws, GROUP, groupRule, groupRules, IAM, identities, machines, policy, publicBlock, role, user, vm, VM_ID,
} from './account.js';

const NOW = new Date('2026-12-22T12:00:00.000Z');
const collect = (answers: Answers = {}, regions?: readonly string[]) =>
  collectAwsInventory(fakeAws(answers), { now: () => NOW, ...(regions === undefined ? {} : { regions }) });
const rulesIn = async (answers: Answers) => evaluate(await collect(answers)).map(({ ruleId }) => ruleId);

const failure = (code: string, more: { kind?: 'credential' | 'denied' | 'other'; status?: number; byResource?: boolean } = {}): AwsAccessError =>
  new AwsAccessError(`falhou: ${code}`, { code, status: more.status ?? 400, kind: more.kind ?? 'other' }, more.byResource ?? false);
const denied = failure('AccessDenied', { kind: 'denied', status: 403 });

const ONE_BUCKET = { Buckets: [{ Name: 'fotos', BucketRegion: 'sa-east-1' }] };
const PREFIX_RULES = groupRules(groupRule(22, { PrefixListId: 'pl-1' }));
/** Faz a coleta usar todas as consultas. */
const EVERYTHING_USED: Answers = {
  ...PREFIX_RULES,
  ListBuckets: ONE_BUCKET,
  GetPublicAccessBlock: publicBlock(false),
  GetBucketPolicyStatus: { PolicyStatus: { IsPublic: true } },
  GetBucketOwnershipControls: { OwnershipControls: { Rules: [{ ObjectOwnership: 'ObjectWriter' }] } },
  GetAccountAuthorizationDetails: identities({ UserDetailList: [user('ana')] }),
};

describe('acesso', () => {
  it('a conta de teste usa todas as leituras da lista, e só elas', async () => {
    const client = fakeAws(EVERYTHING_USED);
    await collectAwsInventory(client);
    expect(new Set(client.calls.map(({ operation }) => operation))).toEqual(new Set(Object.keys(OPERATIONS)));
  });

  it.each(Object.keys(OPERATIONS) as AwsOperation[])('sem permissão em %s, a varredura para', async (operation) => {
    await expect(collect({ ...EVERYTHING_USED, [operation]: denied })).rejects.toBe(denied);
  });

  it('uma falha para as outras consultas', async () => {
    const client = fakeAws({ GetAccountSummary: denied, ListBuckets: { Buckets: Array.from({ length: 500 }, (_, i) => ({ Name: `b${i}` })) } });
    await expect(collectAwsInventory(client)).rejects.toBe(denied);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(client.calls.length).toBeLessThan(100);
  });

  it('o cancelamento de fora chega às consultas', async () => {
    await expect(collectAwsInventory(fakeAws(), { signal: AbortSignal.abort(new Error('prazo')) })).rejects.toThrow('prazo');
  });

  it('conta da China ou do governo dos Estados Unidos é recusada', async () => {
    await expect(collect({ GetCallerIdentity: { Account: ACCOUNT, Arn: `arn:aws-cn:iam::${ACCOUNT}:user/a` } })).rejects.toThrow('China');
  });
});

describe('conta limpa', () => {
  it('não tem achado nem aviso, e o escopo é o número da conta', async () => {
    const inventory = await collect();
    expect(inventory).toMatchObject({ provider: 'aws', scope: `accounts/${ACCOUNT}`, collectedAt: NOW.toISOString(), warnings: [], unread: [] });
    expect(evaluate(inventory)).toEqual([]);
  });
});

describe('regiões', () => {
  const REGIONS = { DescribeRegions: { Regions: ['us-east-1', 'sa-east-1', 'eu-west-1'].map((RegionName) => ({ RegionName })) } };

  it('sem --regiao, lê todas as ligadas', async () => {
    const client = fakeAws(REGIONS);
    const { unread } = await collectAwsInventory(client);
    const read = (operation: AwsOperation) => client.calls.filter((call) => call.operation === operation).map(({ region }) => region).sort();
    for (const operation of ['DescribeInstances', 'DescribeSecurityGroups', 'DescribeSecurityGroupRules', 'DescribeDBInstances'] as const) {
      expect(read(operation)).toEqual(['eu-west-1', 'sa-east-1', 'us-east-1']);
    }
    expect(unread).toEqual([]);
  });

  it('a que fica de fora aparece como não verificada', async () => {
    const client = fakeAws(REGIONS);
    const { unread, warnings } = await collectAwsInventory(client, { regions: ['sa-east-1'] });
    expect(client.calls.filter(({ operation }) => operation === 'DescribeInstances').map(({ region }) => region)).toEqual(['sa-east-1']);
    expect(unread).toEqual(
      ['eu-west-1', 'us-east-1'].map((region) => ({ id: `arn:aws:*:${region}:${ACCOUNT}:*`, name: region, part: 'resource' })),
    );
    expect(warnings).toEqual([expect.stringContaining('(eu-west-1)'), expect.stringContaining('(us-east-1)')]);
  });

  it('a que não está ligada é erro, e a mensagem mostra as que estão', async () => {
    await expect(collect(REGIONS, ['ap-south-1'])).rejects.toThrow('Ligadas: eu-west-1, sa-east-1, us-east-1');
    await expect(collect(REGIONS, ['sa-east-1; rm -rf /'])).rejects.toThrow('Região inválida');
  });

  it('lista vazia de regiões não passa por conta sem máquinas', async () => {
    await expect(collect({ DescribeRegions: { Regions: [] } })).rejects.toThrow();
  });
});

describe('paginação', () => {
  /** A segunda página só vem com a marca da primeira. */
  const paged = (items: string, token: string, first: object, second: object, asked = token) => (input: Readonly<Record<string, unknown>>) =>
    input[asked] === 'p2' ? { [items]: [second] } : { [items]: [first], [token]: 'p2' };

  it('segue todas as páginas de cada serviço', async () => {
    const keys = [1, 2].map((n) => ({ AccessKeyId: `AKIAIOSFODNN7EXAMPL${n}`, Status: 'Active', CreateDate: '2024-01-01T00:00:00Z' }));
    const inventory = await collect({
      DescribeInstances: paged('Reservations', 'NextToken', { Instances: [vm()] }, { Instances: [vm({ InstanceId: 'i-0a1b2c3d4e5f60009' })] }),
      DescribeSecurityGroups: paged('SecurityGroups', 'NextToken', { GroupId: GROUP, GroupName: 'site-web' }, { GroupId: 'sg-2', GroupName: 'outro' }),
      DescribeSecurityGroupRules: paged('SecurityGroupRules', 'NextToken', groupRule(22), groupRule(443)),
      DescribeDBInstances: paged('DBInstances', 'Marker', db(), db({ DBInstanceIdentifier: 'outro' })),
      ListAccessKeys: paged('AccessKeyMetadata', 'Marker', keys[0] ?? {}, keys[1] ?? {}),
      ListBuckets: paged('Buckets', 'ContinuationToken', { Name: 'b1' }, { Name: 'b2' }),
      GetAccountAuthorizationDetails: ({ Marker }: Readonly<Record<string, unknown>>) =>
        Marker === 'p2' ? identities({ RoleDetailList: [role('app', attached(ADMIN))] }) : { IsTruncated: true, Marker: 'p2', UserDetailList: [user('ana')] },
    });
    expect(inventory.instances).toHaveLength(2);
    expect(inventory.firewallRules).toHaveLength(2);
    expect(inventory.databases).toHaveLength(2);
    expect(inventory.buckets.map(({ resource }) => resource.name)).toEqual(['b1', 'b2']);
    expect(inventory.serviceAccountKeys).toHaveLength(2);
    expect(inventory.grants).toHaveLength(1);
    expect(inventory.instances[0]?.identity?.email).toBe('role/app');
  });

  it('lista que não acaba nunca é erro, não relatório parcial', async () => {
    await expect(collect({ DescribeInstances: { Reservations: [], NextToken: 'de-novo' } })).rejects.toThrow('Conta grande demais');
    await expect(collect({ GetAccountAuthorizationDetails: { IsTruncated: true, Marker: 'de-novo' } })).rejects.toThrow('Conta grande demais');
  });

  it('lista de identidades cortada sem a marca da próxima página é erro', async () => {
    await expect(collect({ GetAccountAuthorizationDetails: { IsTruncated: true } })).rejects.toThrow('pela metade');
  });
});

describe('recurso fora do formato vira aviso, sem perder os demais', () => {
  it.each<[string, Answers, string, string]>([
    ['máquina', { DescribeInstances: machines(vm({ NetworkInterfaces: 'texto' })) }, `arn:aws:ec2:sa-east-1:${ACCOUNT}:instance/${VM_ID}`, 'instance'],
    ['regra sem origem', groupRules(groupRule(22, {}, { SecurityGroupRuleId: 'sgr-9' })), `arn:aws:ec2:sa-east-1:${ACCOUNT}:security-group/${GROUP}/security-group-rule/sgr-9`, 'firewall'],
    ['regra com faixa estranha', groupRules(groupRule(22, { CidrIpv4: 'qualquer' }, { SecurityGroupRuleId: 'sgr-9' })), `arn:aws:ec2:sa-east-1:${ACCOUNT}:security-group/${GROUP}/security-group-rule/sgr-9`, 'firewall'],
    ['banco', { DescribeDBInstances: { DBInstances: [db({ PubliclyAccessible: 'sim' })] } }, `arn:aws:rds:sa-east-1:${ACCOUNT}:db:pedidos`, 'database'],
    ['bucket', { ListBuckets: ONE_BUCKET, GetPublicAccessBlock: { PublicAccessBlockConfiguration: 7 } }, 'arn:aws:s3:::fotos', 'bucket'],
    ['usuário', { GetAccountAuthorizationDetails: identities({ UserDetailList: [{ Arn: `${IAM}:user/x` }] }) }, `${IAM}:root`, 'project'],
    ['chave', { GetAccountAuthorizationDetails: identities({ UserDetailList: [user('ana')] }), ListAccessKeys: { AccessKeyMetadata: [{ AccessKeyId: 'AKIA1', Status: 'Active', CreateDate: 'ontem' }] } }, `${IAM}:user/ana/access-key/AKIA1`, 'service-account-key'],
  ])('%s', async (_name, answers, id, kind) => {
    const { unread, warnings } = await collect(answers);
    expect(unread).toContainEqual(expect.objectContaining({ id, kind }));
    expect(warnings.length).toBeGreaterThan(0);
  });
});

describe('grupos de segurança', () => {
  it('cada regra é um recurso, com a origem dela', async () => {
    const { firewallRules } = await collect(groupRules(groupRule(22), groupRule(443, { CidrIpv6: '::/0' }), groupRule([8000, 8100], { CidrIpv4: '10.0.0.0/8' }), groupRule('all', { ReferencedGroupInfo: { GroupId: 'sg-2' } })));
    expect(firewallRules.map(({ resource, sourceRanges }) => [resource.name, sourceRanges])).toEqual([
      ['site-web: tcp 22', ['0.0.0.0/0']],
      ['site-web: tcp 443 (IPv6)', ['::/0']],
      ['site-web: tcp 8000 a 8100', ['10.0.0.0/8']],
      ['site-web: todo o tráfego', []],
    ]);
  });

  it('regra de saída não conta', async () => {
    expect((await collect(groupRules(groupRule('all', { CidrIpv4: '0.0.0.0/0' }, { IsEgress: true })))).firewallRules).toEqual([]);
  });

  it('protocolo por número é o mesmo que pelo nome', async () => {
    expect(await rulesIn(groupRules(groupRule(22, { CidrIpv4: '0.0.0.0/0' }, { IpProtocol: '6' })))).toEqual(['SEN-NET-002']);
  });

  it('abre a lista de prefixos: a internet pode estar dentro dela', async () => {
    expect(await rulesIn({ ...PREFIX_RULES, GetManagedPrefixListEntries: { Entries: [{ Cidr: '0.0.0.0/0' }] } })).toEqual(['SEN-NET-002']);
    expect(await rulesIn({ ...PREFIX_RULES, GetManagedPrefixListEntries: { Entries: [{ Cidr: '198.51.100.0/24' }] } })).toEqual([]);
  });

  it.each(['InvalidPrefixListID.NotFound', 'UnsupportedOperation'])('lista de prefixos que não dá para abrir (%s) deixa a regra como não lida', async (code) => {
    const { unread, firewallRules } = await collect({ ...PREFIX_RULES, GetManagedPrefixListEntries: failure(code) });
    expect(firewallRules).toEqual([]);
    expect(unread).toEqual([expect.objectContaining({ kind: 'firewall', part: 'resource' })]);
  });

  it('grupo em uso que não veio na lista é avisado uma vez só, e deixa em aberto o banco que depende dele', async () => {
    const { unread, warnings } = await collect({ DescribeInstances: machines(vm({ IamInstanceProfile: undefined })), DescribeDBInstances: { DBInstances: [db()] } });
    expect(unread).toEqual([{ id: `arn:aws:ec2:sa-east-1:${ACCOUNT}:security-group/${GROUP}`, name: GROUP, kind: 'firewall', part: 'resource' }, expect.objectContaining({ kind: 'database', part: 'access-policy' })]);
    expect(warnings).toHaveLength(1);
  });
});

describe('máquinas', () => {
  const APP = { GetAccountAuthorizationDetails: identities({ RoleDetailList: [role('app', attached(ADMIN))] }) };
  const machine = async (more: object) => {
    const inventory = await collect({ ...groupRules(), ...APP, DescribeInstances: machines(vm(more)) });
    return { inventory, vm: inventory.instances[0] };
  };

  it('segue o papel pelo perfil da máquina, mesmo com nomes diferentes', async () => {
    const other = role('outro-nome', { InstanceProfileList: [{ Arn: `${IAM}:instance-profile/app` }], Arn: `${IAM}:role/time/outro-nome`, Path: '/time/' });
    const { instances } = await collect({ ...groupRules(), DescribeInstances: machines(vm()), GetAccountAuthorizationDetails: identities({ RoleDetailList: [other] }) });
    expect(instances[0]?.identity).toEqual({ email: 'role/time/outro-nome', isDefault: false, fullScope: true });
  });

  it('papel que não aparece na conta vira aviso', async () => {
    const { unread } = await collect({ ...groupRules(), DescribeInstances: machines(vm()) });
    expect(unread).toEqual([{ id: `arn:aws:ec2:sa-east-1:${ACCOUNT}:instance/${VM_ID}`, name: VM_ID, kind: 'instance', part: 'access-policy' }]);
  });

  it('máquina apagada não conta', async () => {
    expect((await machine({ State: { Name: 'terminated' } })).inventory.instances).toEqual([]);
  });

  it('desligada e sem IP: avisa que não dá para saber', async () => {
    const { inventory } = await machine({ State: { Name: 'stopped' }, NetworkInterfaces: [{ Groups: [{ GroupId: GROUP }] }] });
    expect(inventory.warnings).toEqual([expect.stringContaining('Uma máquina desligada em sa-east-1')]);
  });

  it('desligada com Elastic IP continua exposta', async () => {
    const found = await machine({ State: { Name: 'stopped' } });
    expect(found.vm).toMatchObject({ hasPublicIp: true, stopped: true });
    expect(found.inventory.warnings).toEqual([]);
  });

  it.each<[string, object | undefined, boolean]>([
    ['optional', { HttpTokens: 'optional', HttpEndpoint: 'enabled' }, true],
    ['required', { HttpTokens: 'required', HttpEndpoint: 'enabled' }, false],
    ['sem resposta', undefined, true],
    ['serviço desligado', { HttpTokens: 'optional', HttpEndpoint: 'disabled' }, false],
  ])('IMDSv1 com %s', async (_name, MetadataOptions, accepts) => {
    const { inventory } = await machine({ MetadataOptions });
    expect(evaluate(inventory).some(({ ruleId }) => ruleId === 'SEN-AWS-008')).toBe(accepts);
  });

  it('sem o serviço de metadados, a máquina não entrega o papel, e não há caminho até a conta', async () => {
    const answers = { ...groupRules(groupRule(22)), ...APP, DescribeInstances: machines(vm({ MetadataOptions: { HttpEndpoint: 'disabled' } })) };
    const inventory = await collect(answers);
    expect(findAttackPaths(inventory, evaluate(inventory)).map(({ steps }) => steps.at(-1)?.kind)).toEqual(['instance']);
  });

  it('o grupo de uma placa não abre a outra', async () => {
    const inventory = await collect({
      ...groupRules(groupRule(22)),
      DescribeSecurityGroups: { SecurityGroups: [{ GroupId: GROUP, GroupName: 'aberto' }, { GroupId: 'sg-2', GroupName: 'fechado' }] },
      DescribeInstances: machines(vm({ IamInstanceProfile: undefined, NetworkInterfaces: [{ Association: { PublicIp: '203.0.113.20' }, Groups: [{ GroupId: 'sg-2' }] }, { Groups: [{ GroupId: GROUP }] }] })),
    });
    expect(findAttackPaths(inventory, evaluate(inventory))).toEqual([]);
  });

  it('regra só de IPv6 não abre máquina que só tem IPv4', async () => {
    const paths = async (nic: object) => {
      const inventory = await collect({ ...groupRules(groupRule(22, { CidrIpv6: '::/0' })), DescribeInstances: machines(vm({ IamInstanceProfile: undefined, NetworkInterfaces: [{ ...nic, Groups: [{ GroupId: GROUP }] }] })) });
      return findAttackPaths(inventory, evaluate(inventory)).length;
    };
    expect(await paths({ Association: { PublicIp: '203.0.113.20' } })).toBe(0);
    expect(await paths({ Ipv6Addresses: [{ Ipv6Address: '2001:db8::1' }] })).toBe(1);
  });

  it('IP público num endereço secundário também conta', async () => {
    const found = await machine({ NetworkInterfaces: [{ PrivateIpAddresses: [{}, { Association: { PublicIp: '203.0.113.21' } }], Groups: [{ GroupId: GROUP }] }] });
    expect(found.vm?.publicIps).toEqual(['203.0.113.21']);
  });
});

describe('bancos', () => {
  const found = (rule: object, more: object = {}) => rulesIn({ ...groupRules(rule), DescribeDBInstances: { DBInstances: [db(more)] } });

  it('só é aberto quando é público e o grupo deixa a internet chegar à porta dele', async () => {
    expect(await found(groupRule(5432))).toContain('SEN-SQL-001');
    expect(await found(groupRule('all'))).toContain('SEN-SQL-001');
    expect(await found(groupRule(5432), { PubliclyAccessible: false })).not.toContain('SEN-SQL-001');
    expect(await found(groupRule(443))).not.toContain('SEN-SQL-001');
    expect(await found(groupRule(5432, { CidrIpv4: '198.51.100.0/24' }))).not.toContain('SEN-SQL-001');
  });

  it('porta trocada também conta, e porta desconhecida vale por qualquer uma', async () => {
    expect(await found(groupRule(6000), { Endpoint: { Port: 6000 } })).toContain('SEN-SQL-001');
    expect(await found(groupRule(6000), { Endpoint: undefined })).toContain('SEN-SQL-001');
  });

  it('soma as origens de várias regras: a internet em pedaços é a internet', async () => {
    const halves = ['0.0.0.0/9', '8.0.0.0/9', '8.128.0.0/9'].map((CidrIpv4) => groupRule(5432, { CidrIpv4 }));
    expect(await rulesIn({ ...groupRules(...halves), DescribeDBInstances: { DBInstances: [db()] } })).toContain('SEN-SQL-001');
  });

  it('acusa falta de backup, menos em réplica', async () => {
    const closed = groupRule(5432, { CidrIpv4: '10.0.0.0/8' });
    expect(await found(closed, { BackupRetentionPeriod: 0 })).toEqual(['SEN-SQL-003']);
    expect(await found(closed, { BackupRetentionPeriod: 0, ReadReplicaSourceDBInstanceIdentifier: 'pedidos' })).toEqual([]);
  });
});

describe('buckets', () => {
  const OPEN_POLICY = { Policy: JSON.stringify({ Statement: [{ Effect: 'Allow', Principal: '*', Action: ['s3:GetObject', 's3:PutObject'], Resource: '*' }] }) };
  const EVERYONE = 'http://acs.amazonaws.com/groups/global/AllUsers';
  const OPEN: Answers = {
    ListBuckets: ONE_BUCKET,
    GetPublicAccessBlock: publicBlock(false),
    GetBucketPolicyStatus: { PolicyStatus: { IsPublic: true } },
    GetBucketPolicy: OPEN_POLICY,
  };
  const ACLS = { OwnershipControls: { Rules: [{ ObjectOwnership: 'BucketOwnerPreferred' }] } };
  const OPEN_ACL: Answers = {
    ListBuckets: ONE_BUCKET,
    GetPublicAccessBlock: publicBlock(false),
    GetBucketOwnershipControls: ACLS,
    GetBucketAcl: { Grants: [{ Grantee: { URI: EVERYONE }, Permission: 'READ' }, { Grantee: { ID: 'dono' }, Permission: 'FULL_CONTROL' }] },
  };
  const grants = async (answers: Answers) => (await collect(answers)).buckets[0]?.publicGrants;

  it('público pela política, com o que ela deixa fazer', async () => {
    expect(await grants(OPEN)).toEqual([{ role: 'ler', member: 'allUsers' }, { role: 'gravar', member: 'allUsers' }]);
    expect(await rulesIn(OPEN)).toEqual(['SEN-STO-001', 'SEN-STO-002']);
  });

  it('quem diz se a política é pública é a AWS: com condição que ela aceita como fechada, não é', async () => {
    expect(await grants({ ...OPEN, GetBucketPolicyStatus: { PolicyStatus: { IsPublic: false } } })).toEqual([]);
  });

  it('pública sem permissão que explique conta como legível, não como fechada', async () => {
    expect(await grants({ ...OPEN, GetBucketPolicy: { Policy: '{"Statement":[]}' } })).toEqual([{ role: 'ler', member: 'allUsers' }]);
  });

  it('público pela ACL', async () => {
    expect(await grants(OPEN_ACL)).toEqual([{ role: 'ler', member: 'allUsers' }]);
    expect(await rulesIn(OPEN_ACL)).toEqual(['SEN-STO-001', 'SEN-STO-003', 'SEN-STO-002']);
  });

  it('com as ACLs desligadas, a ACL antiga não vale', async () => {
    expect(await grants({ ...OPEN_ACL, GetBucketOwnershipControls: { OwnershipControls: { Rules: [{ ObjectOwnership: 'BucketOwnerEnforced' }] } } })).toEqual([]);
  });

  it('sem configuração de propriedade, vale o jeito antigo, com ACL', async () => {
    expect(await rulesIn({ ...OPEN_ACL, GetBucketOwnershipControls: failure('OwnershipControlsNotFoundError', { status: 404 }) })).toContain('SEN-STO-001');
  });

  it.each<[string, Answers, Record<string, boolean>, number]>([
    ['RestrictPublicBuckets fecha a política', OPEN, { RestrictPublicBuckets: true }, 0],
    ['BlockPublicPolicy só impede abrir de novo', OPEN, { BlockPublicPolicy: true }, 2],
    ['IgnorePublicAcls fecha a ACL', OPEN_ACL, { IgnorePublicAcls: true }, 0],
    ['BlockPublicAcls só impede abrir de novo', OPEN_ACL, { BlockPublicAcls: true }, 1],
  ])('%s, no bucket ou na conta', async (_name, answers, change, count) => {
    expect(await grants({ ...answers, GetPublicAccessBlock: publicBlock(false, change) })).toHaveLength(count);
    expect(await grants({ ...answers, GetAccountPublicAccessBlock: publicBlock(false, change) })).toHaveLength(count);
  });

  it('bloqueio inteiro na conta vale para todos os buckets', async () => {
    expect(await rulesIn({ ...OPEN, GetAccountPublicAccessBlock: publicBlock(true) })).toEqual([]);
  });

  it('sem bloqueio nenhum, a AWS responde com erro, e isso quer dizer desligado', async () => {
    const absent = failure('NoSuchPublicAccessBlockConfiguration', { status: 404 });
    expect(await rulesIn({ ...OPEN, GetPublicAccessBlock: absent, GetAccountPublicAccessBlock: absent })).toEqual(['SEN-STO-001', 'SEN-STO-002']);
  });

  it('bucket sem política não é erro', async () => {
    expect(await rulesIn({ ...OPEN, GetBucketPolicyStatus: failure('NoSuchBucketPolicy', { status: 404 }) })).toEqual(['SEN-STO-002']);
  });

  it('bucket cuja própria política nega a leitura fica como não verificado, e os outros seguem', async () => {
    const barred = failure('AccessDenied', { kind: 'denied', status: 403, byResource: true });
    const inventory = await collect({
      ...OPEN,
      ListBuckets: { Buckets: [{ Name: 'cofre' }, { Name: 'fotos' }] },
      GetPublicAccessBlock: ({ Bucket }: Readonly<Record<string, unknown>>) => (Bucket === 'cofre' ? barred : publicBlock(false)),
    });
    expect(inventory.buckets.map(({ resource }) => resource.name)).toEqual(['fotos']);
    expect(inventory.unread).toEqual([{ id: 'arn:aws:s3:::cofre', name: 'cofre', kind: 'bucket', part: 'resource' }]);
  });

  it('bucket apagado no meio da varredura não é erro nem aviso', async () => {
    const { buckets, warnings } = await collect({ ...OPEN, GetPublicAccessBlock: failure('NoSuchBucket', { status: 404 }) });
    expect([buckets, warnings]).toEqual([[], []]);
  });
});

describe('conta', () => {
  it.each<[string, Answers, string[]]>([
    ['raiz sem segunda etapa', { GetAccountSummary: { SummaryMap: { AccountMFAEnabled: 0, AccountAccessKeysPresent: 0 } } }, ['SEN-AWS-001']],
    ['raiz com chave', { GetAccountSummary: { SummaryMap: { AccountMFAEnabled: 1, AccountAccessKeysPresent: 1 } } }, ['SEN-AWS-002']],
  ])('%s', async (_name, answers, rules) => {
    expect(await rulesIn(answers)).toEqual(rules);
  });

  it('resumo da conta sem os campos do usuário raiz é erro, não conta limpa', async () => {
    await expect(collect({ GetAccountSummary: { SummaryMap: {} } })).rejects.toThrow();
  });

  it('acusa só a chave ativa com mais de 90 dias', async () => {
    const keys = [
      { AccessKeyId: 'AKIAIOSFODNN7EXAMPLE', Status: 'Active', CreateDate: new Date('2026-09-22T12:00:00Z') },
      { AccessKeyId: 'AKIAI44QH8DHBEXAMPLE', Status: 'Active', CreateDate: new Date('2026-09-23T12:00:01Z') },
      { AccessKeyId: 'AKIAINATIVAEXAMPLE00', Status: 'Inactive', CreateDate: new Date('2020-01-01T00:00:00Z') },
    ];
    const findings = evaluate(await collect({ GetAccountAuthorizationDetails: identities({ UserDetailList: [user('ana')] }), ListAccessKeys: { AccessKeyMetadata: keys } }));
    expect(findings.map(({ ruleId, resource, detail }) => [ruleId, resource.name, detail])).toEqual([
      ['SEN-AWS-007', 'ana (final MPLE)', expect.stringContaining('user/ana. Foi criada há 91 dias')],
    ]);
  });

  it('usuário apagado no meio da varredura não é erro', async () => {
    const answers = { GetAccountAuthorizationDetails: identities({ UserDetailList: [user('ana')] }), ListAccessKeys: failure('NoSuchEntityException', { status: 404 }) };
    expect((await collect(answers)).serviceAccountKeys).toEqual([]);
  });
});

describe('CloudTrail', () => {
  const trail = (more: object = {}) => ({ trailList: [{ TrailARN: `arn:aws:cloudtrail:us-east-1:${ACCOUNT}:trail/t`, HomeRegion: 'us-east-1', IsMultiRegionTrail: true, ...more }] });
  const advanced = (...fields: readonly object[]) => ({ AdvancedEventSelectors: [{ FieldSelectors: [{ Field: 'eventCategory', Equals: ['Management'] }, ...fields] }] });

  it.each<[string, Answers, string]>([
    ['completa', {}, 'complete'],
    ['nenhuma', { DescribeTrails: { trailList: [] } }, 'none'],
    ['parada', { GetTrailStatus: { IsLogging: false } }, 'none'],
    ['de uma região só', { DescribeTrails: trail({ IsMultiRegionTrail: false }) }, 'partial'],
    ['só de mudanças', { GetEventSelectors: { EventSelectors: [{ ReadWriteType: 'WriteOnly', IncludeManagementEvents: true }] } }, 'partial'],
    ['só de dados', { GetEventSelectors: { EventSelectors: [{ ReadWriteType: 'All', IncludeManagementEvents: false }] } }, 'partial'],
    ['avançada completa', { GetEventSelectors: advanced() }, 'complete'],
    ['avançada sem o KMS, como a AWS sugere', { GetEventSelectors: advanced({ Field: 'eventSource', NotEquals: ['kms.amazonaws.com'] }) }, 'complete'],
    ['avançada só de mudanças', { GetEventSelectors: advanced({ Field: 'readOnly', Equals: ['false'] }) }, 'partial'],
  ])('trilha %s', async (_name, answers, expected) => {
    const inventory = await collect(answers);
    expect(inventory.account?.trail).toBe(expected);
    expect(evaluate(inventory).map(({ ruleId }) => ruleId)).toEqual(expected === 'complete' ? [] : ['SEN-AWS-009']);
  });

  it('pergunta na região de origem da trilha', async () => {
    const client = fakeAws({ DescribeTrails: trail({ HomeRegion: 'eu-west-1' }) });
    await collectAwsInventory(client);
    expect(client.calls.filter(({ operation }) => operation === 'GetTrailStatus').map(({ region }) => region)).toEqual(['eu-west-1']);
  });

  it('trilha da organização que não se deixa ver é dúvida: não acusa e avisa', async () => {
    const answers = { DescribeTrails: trail({ TrailARN: 'arn:aws:cloudtrail:us-east-1:999999999999:trail/org' }), GetEventSelectors: denied };
    const inventory = await collect(answers);
    expect(evaluate(inventory)).toEqual([]);
    expect(inventory.warnings).toEqual([expect.stringContaining('Trilha do CloudTrail não avaliada')]);
  });
});

it('nomes repetidos levam o ID junto: o mapa une pontos de mesmo nome', async () => {
  const { instances, firewallRules, databases } = await collect({
    ...groupRules(groupRule(22, { CidrIpv4: '0.0.0.0/1' }, { SecurityGroupRuleId: 'sgr-1' }), groupRule(22, { CidrIpv4: '128.0.0.0/1' }, { SecurityGroupRuleId: 'sgr-2' }), groupRule(443)),
    DescribeInstances: machines(vm({ InstanceId: 'i-1' }), vm({ InstanceId: 'i-2' }), vm({ InstanceId: 'i-3', Tags: [] })),
    DescribeDBInstances: { DBInstances: [db()] },
  });
  expect(instances.map(({ resource }) => resource.name)).toEqual(['site (i-1)', 'site (i-2)', 'i-3']);
  expect(firewallRules.map(({ resource }) => resource.name)).toEqual(['site-web: tcp 22 (sgr-1)', 'site-web: tcp 22 (sgr-2)', 'site-web: tcp 443']);
  expect(databases.map(({ resource }) => resource.name)).toEqual(['pedidos']);
});

it('a mesma conta dá sempre o mesmo resultado, na mesma ordem', async () => {
  const answers = { ...groupRules(groupRule(22), groupRule(443)), DescribeInstances: machines(vm()), GetAccountAuthorizationDetails: identities({ RoleDetailList: [role('app', attached(ADMIN))] }, [ADMIN_POLICY]) };
  const [first, second] = [await collect(answers), await collect(answers)];
  expect(second).toEqual(first);
  expect(evaluate(second).map(({ id }) => id)).toEqual(evaluate(first).map(({ id }) => id));
  expect(policy(allow('*'))).toContain('%22');
});
