import type { AwsClient } from './client.js';
import type { AwsOperation } from './operations.js';

/** A conta que a própria AWS usa nos exemplos dela. */
export const DEMO_ACCOUNT_ID = '123456789012';

const HOME = 'sa-east-1';
const IAM = `arn:aws:iam::${DEMO_ACCOUNT_ID}`;
const ADMIN_POLICY = 'arn:aws:iam::aws:policy/AdministratorAccess';
const SSM_POLICY = 'arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore';

type Data = Readonly<Record<string, unknown>>;

const allow = (Action: string | readonly string[], Resource: string, more: Data = {}): string =>
  // Como o IAM devolve: escapado para caber num endereço.
  encodeURIComponent(JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action, Resource, ...more }] }));

const trust = (service: string): string =>
  encodeURIComponent(JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: service }, Action: 'sts:AssumeRole' }] }));

const managed = (Arn: string, Document: string): Data => ({ Arn, PolicyVersionList: [{ VersionId: 'v1', IsDefaultVersion: true, Document }] });

const role = (RoleName: string, service: string, policies: readonly string[], more: Data = {}): Data => ({
  Arn: `${IAM}:role/${RoleName}`,
  RoleName,
  Path: '/',
  AssumeRolePolicyDocument: trust(service),
  AttachedManagedPolicies: policies.map((PolicyArn) => ({ PolicyArn, PolicyName: PolicyArn.split('/').at(-1) })),
  InstanceProfileList: [{ Arn: `${IAM}:instance-profile/${RoleName}` }],
  ...more,
});

const instance = (InstanceId: string, name: string, group: string, more: Data): Data => ({
  InstanceId,
  State: { Name: 'running' },
  Tags: [{ Key: 'Name', Value: name }],
  NetworkInterfaces: [{ PrivateIpAddresses: [{}], Groups: [{ GroupId: group }] }],
  ...more,
});

const SITE_GROUP = 'sg-0a1b2c3d4e5f60001';
const STOCK_GROUP = 'sg-0a1b2c3d4e5f60002';

const openPort = (number: number, port: number): Data => ({
  SecurityGroupRuleId: `sgr-0a1b2c3d4e5f6000${number}`,
  GroupId: SITE_GROUP,
  IsEgress: false,
  IpProtocol: 'tcp',
  FromPort: port,
  ToPort: port,
  CidrIpv4: '0.0.0.0/0',
});

/** O que cada região responde. Uma região sem nada também é lida. */
const REGIONAL: Readonly<Partial<Record<AwsOperation, Data>>> = {
  DescribeInstances: {
    Reservations: [
      {
        Instances: [
          instance('i-0a1b2c3d4e5f60001', 'site', SITE_GROUP, {
            IamInstanceProfile: { Arn: `${IAM}:instance-profile/app-site` },
            MetadataOptions: { HttpTokens: 'optional', HttpEndpoint: 'enabled' },
            // IP da faixa reservada para documentação (RFC 5737).
            NetworkInterfaces: [{ Association: { PublicIp: '203.0.113.20' }, PrivateIpAddresses: [{}], Groups: [{ GroupId: SITE_GROUP }] }],
          }),
          instance('i-0a1b2c3d4e5f60002', 'estoque', STOCK_GROUP, { MetadataOptions: { HttpTokens: 'required', HttpEndpoint: 'enabled' } }),
        ],
      },
    ],
  },
  DescribeSecurityGroups: {
    SecurityGroups: [
      { GroupId: SITE_GROUP, GroupName: 'site-web' },
      { GroupId: STOCK_GROUP, GroupName: 'estoque' },
    ],
  },
  DescribeSecurityGroupRules: {
    SecurityGroupRules: [
      openPort(1, 22),
      openPort(2, 443),
      {
        SecurityGroupRuleId: 'sgr-0a1b2c3d4e5f60003',
        GroupId: STOCK_GROUP,
        IsEgress: false,
        IpProtocol: 'tcp',
        FromPort: 5432,
        ToPort: 5432,
        ReferencedGroupInfo: { GroupId: SITE_GROUP },
      },
    ],
  },
  DescribeDBInstances: {
    DBInstances: [
      {
        DBInstanceIdentifier: 'loja-pedidos',
        DBInstanceArn: `arn:aws:rds:${HOME}:${DEMO_ACCOUNT_ID}:db:loja-pedidos`,
        PubliclyAccessible: false,
        BackupRetentionPeriod: 0,
        Endpoint: { Port: 5432 },
        VpcSecurityGroups: [{ VpcSecurityGroupId: STOCK_GROUP, Status: 'active' }],
      },
    ],
  },
};

const PUBLIC_BUCKET = 'example-loja-fotos';
const block = (on: boolean): Data => ({
  PublicAccessBlockConfiguration: { BlockPublicAcls: on, IgnorePublicAcls: on, BlockPublicPolicy: on, RestrictPublicBuckets: on },
});

/** O que vale para a conta inteira. */
const GLOBAL: Readonly<Partial<Record<AwsOperation, Data>>> = {
  GetCallerIdentity: { Account: DEMO_ACCOUNT_ID, Arn: `${IAM}:user/ana` },
  DescribeRegions: { Regions: [{ RegionName: HOME }, { RegionName: 'us-east-1' }] },
  GetAccountSummary: { SummaryMap: { AccountMFAEnabled: 0, AccountAccessKeysPresent: 0 } },
  GetAccountAuthorizationDetails: {
    IsTruncated: false,
    UserDetailList: [
      { Arn: `${IAM}:user/ana`, UserName: 'ana', GroupList: ['administradores'] },
      { Arn: `${IAM}:user/relatorio`, UserName: 'relatorio', UserPolicyList: [{ PolicyName: 'le-vendas', PolicyDocument: allow('s3:GetObject', 'arn:aws:s3:::example-loja-backups/vendas/*') }] },
    ],
    GroupDetailList: [
      { Arn: `${IAM}:group/administradores`, GroupName: 'administradores', AttachedManagedPolicies: [{ PolicyArn: ADMIN_POLICY, PolicyName: 'AdministratorAccess' }] },
    ],
    RoleDetailList: [
      role('app-site', 'ec2.amazonaws.com', [ADMIN_POLICY, SSM_POLICY]),
      role('AWSServiceRoleForRDS', 'rds.amazonaws.com', [], { Arn: `${IAM}:role/aws-service-role/rds.amazonaws.com/AWSServiceRoleForRDS`, Path: '/aws-service-role/rds.amazonaws.com/', InstanceProfileList: [] }),
    ],
    Policies: [managed(ADMIN_POLICY, allow('*', '*')), managed(SSM_POLICY, allow(['ssm:UpdateInstanceInformation', 'ssmmessages:OpenDataChannel'], '*'))],
  },
  ListBuckets: { Buckets: [{ Name: PUBLIC_BUCKET, BucketRegion: HOME }, { Name: 'example-loja-backups', BucketRegion: HOME }] },
  GetAccountPublicAccessBlock: block(false),
  GetBucketOwnershipControls: { OwnershipControls: { Rules: [{ ObjectOwnership: 'BucketOwnerEnforced' }] } },
  GetBucketPolicyStatus: { PolicyStatus: { IsPublic: true } },
  GetBucketPolicy: {
    Policy: JSON.stringify({
      Version: '2012-10-17',
      Statement: [{ Effect: 'Allow', Principal: '*', Action: 's3:GetObject', Resource: `arn:aws:s3:::${PUBLIC_BUCKET}/*` }],
    }),
  },
  GetBucketAcl: { Grants: [] },
  DescribeTrails: { trailList: [] },
};

/** A chave de exemplo da documentação da AWS é pública e não funciona. */
const KEYS: Readonly<Record<string, readonly Data[]>> = {
  relatorio: [{ AccessKeyId: 'AKIAIOSFODNN7EXAMPLE', Status: 'Active', CreateDate: '2024-03-18T14:20:00Z' }],
};

/** Simula a AWS para demonstração e testes, sem rede nem credencial. */
export function createDemoAwsClient(): AwsClient {
  return {
    read: (operation, input, { region }) => {
      if (operation in REGIONAL) return Promise.resolve(region === HOME ? REGIONAL[operation] : {});
      if (operation === 'ListAccessKeys') return Promise.resolve({ AccessKeyMetadata: KEYS[String(input['UserName'])] ?? [] });
      if (operation === 'GetPublicAccessBlock') return Promise.resolve(block(input['Bucket'] !== PUBLIC_BUCKET));
      return Promise.resolve(GLOBAL[operation]);
    },
  };
}
