import type { AwsClient } from '@sentinela/provider-aws';
import type { AwsOperation } from '../src/operations.js';

export const ACCOUNT = '123456789012';
export const IAM = `arn:aws:iam::${ACCOUNT}`;
export const ADMIN = 'arn:aws:iam::aws:policy/AdministratorAccess';

type Answer = (input: Readonly<Record<string, unknown>>, region: string) => unknown;
export type Answers = Partial<Record<AwsOperation, unknown>>;

/** Conta sem falha nenhuma. O teste troca só a resposta que interessa a ele; uma função recebe o pedido. */
const CLEAN: Record<AwsOperation, unknown> = {
  GetCallerIdentity: { Account: ACCOUNT, Arn: `${IAM}:user/ana` },
  DescribeRegions: { Regions: [{ RegionName: 'sa-east-1' }] },
  DescribeInstances: {},
  DescribeSecurityGroups: {},
  DescribeSecurityGroupRules: {},
  GetManagedPrefixListEntries: {},
  GetAccountSummary: { SummaryMap: { AccountMFAEnabled: 1, AccountAccessKeysPresent: 0 } },
  GetAccountAuthorizationDetails: { IsTruncated: false },
  ListAccessKeys: { AccessKeyMetadata: [] },
  ListBuckets: {},
  GetPublicAccessBlock: publicBlock(true),
  GetBucketPolicyStatus: { PolicyStatus: { IsPublic: false } },
  GetBucketPolicy: { Policy: '{"Statement":[]}' },
  GetBucketAcl: { Grants: [] },
  GetBucketOwnershipControls: { OwnershipControls: { Rules: [{ ObjectOwnership: 'BucketOwnerEnforced' }] } },
  GetAccountPublicAccessBlock: publicBlock(false),
  DescribeDBInstances: {},
  DescribeTrails: { trailList: [{ TrailARN: `arn:aws:cloudtrail:us-east-1:${ACCOUNT}:trail/tudo`, HomeRegion: 'us-east-1', IsMultiRegionTrail: true }] },
  GetTrailStatus: { IsLogging: true },
  GetEventSelectors: { EventSelectors: [{ ReadWriteType: 'All', IncludeManagementEvents: true }] },
};

export interface Call {
  readonly operation: AwsOperation;
  readonly input: Readonly<Record<string, unknown>>;
  readonly region: string;
}

export function fakeAws(answers: Answers = {}): AwsClient & { readonly calls: Call[] } {
  const all = { ...CLEAN, ...answers };
  const calls: Call[] = [];
  return {
    calls,
    read: async (operation, input, { region, signal }) => {
      signal?.throwIfAborted();
      calls.push({ operation, input, region });
      const answer = all[operation];
      const result: unknown = typeof answer === 'function' ? (answer as Answer)(input, region) : answer;
      if (result instanceof Error) throw result;
      return result;
    },
  };
}

export function publicBlock(on: boolean, change: Record<string, boolean> = {}): unknown {
  return { PublicAccessBlockConfiguration: { BlockPublicAcls: on, IgnorePublicAcls: on, BlockPublicPolicy: on, RestrictPublicBuckets: on, ...change } };
}

export const policy = (...statements: readonly object[]): string =>
  encodeURIComponent(JSON.stringify({ Version: '2012-10-17', Statement: statements }));
export const allow = (Action: string | readonly string[], Resource: string | readonly string[] = '*', more: object = {}): object => ({ Effect: 'Allow', Action, Resource, ...more });
export const deny = (Action: string | readonly string[], Resource: string | readonly string[] = '*', more: object = {}): object => ({ Effect: 'Deny', Action, Resource, ...more });

export const managed = (Arn: string, Document: string): object => ({
  Arn,
  // A versão em vigor nem sempre é a primeira.
  PolicyVersionList: [{ VersionId: 'v1', IsDefaultVersion: false, Document: policy() }, { VersionId: 'v2', IsDefaultVersion: true, Document }],
});
export const ADMIN_POLICY = managed(ADMIN, policy(allow('*')));

export const EC2_TRUST = policy({ Effect: 'Allow', Principal: { Service: 'ec2.amazonaws.com' }, Action: 'sts:AssumeRole' });

export const role = (RoleName: string, more: object = {}): object => ({
  Arn: `${IAM}:role/${RoleName}`,
  RoleName,
  Path: '/',
  AssumeRolePolicyDocument: EC2_TRUST,
  InstanceProfileList: [{ Arn: `${IAM}:instance-profile/${RoleName}` }],
  ...more,
});
export const user = (UserName: string, more: object = {}): object => ({ Arn: `${IAM}:user/${UserName}`, UserName, ...more });
export const attached = (...arns: readonly string[]): object => ({ AttachedManagedPolicies: arns.map((PolicyArn) => ({ PolicyArn })) });
export const inline = (list: 'RolePolicyList' | 'UserPolicyList' | 'GroupPolicyList', policies: Readonly<Record<string, string>>): object => ({
  [list]: Object.entries(policies).map(([PolicyName, PolicyDocument]) => ({ PolicyName, PolicyDocument })),
});

export const identities = (details: object, policies: readonly object[] = [ADMIN_POLICY]): object => ({ IsTruncated: false, Policies: policies, ...details });

export const VM_ID = 'i-0a1b2c3d4e5f60001';
export const GROUP = 'sg-0a1b2c3d4e5f60001';

export const vm = (more: object = {}): object => ({
  InstanceId: VM_ID,
  State: { Name: 'running' },
  Tags: [{ Key: 'Name', Value: 'site' }],
  IamInstanceProfile: { Arn: `${IAM}:instance-profile/app` },
  MetadataOptions: { HttpTokens: 'required', HttpEndpoint: 'enabled' },
  NetworkInterfaces: [{ Association: { PublicIp: '203.0.113.20' }, Groups: [{ GroupId: GROUP }] }],
  ...more,
});
export const machines = (...vms: readonly object[]): object => ({ Reservations: vms.map((item) => ({ Instances: [item] })) });

let nextRule = 0;
export const groupRule = (port: number | [number, number] | 'all', source: object = { CidrIpv4: '0.0.0.0/0' }, more: object = {}): object => {
  nextRule += 1;
  const [FromPort, ToPort] = port === 'all' ? [-1, -1] : typeof port === 'number' ? [port, port] : port;
  return {
    SecurityGroupRuleId: `sgr-0a1b2c3d4e5f6${String(nextRule).padStart(4, '0')}`,
    GroupId: GROUP,
    IsEgress: false,
    IpProtocol: port === 'all' ? '-1' : 'tcp',
    FromPort,
    ToPort,
    ...source,
    ...more,
  };
};
export const groupRules = (...rules: readonly object[]): Answers => ({
  DescribeSecurityGroups: { SecurityGroups: [{ GroupId: GROUP, GroupName: 'site-web' }] },
  DescribeSecurityGroupRules: { SecurityGroupRules: rules },
});

export const db = (more: object = {}): object => ({
  DBInstanceIdentifier: 'pedidos',
  DBInstanceArn: `arn:aws:rds:sa-east-1:${ACCOUNT}:db:pedidos`,
  PubliclyAccessible: true,
  BackupRetentionPeriod: 7,
  Endpoint: { Port: 5432 },
  VpcSecurityGroups: [{ VpcSecurityGroupId: GROUP, Status: 'active' }],
  ...more,
});
