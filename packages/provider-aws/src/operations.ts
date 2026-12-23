/** Tudo o que o Sentinela pede à AWS. Todas só leem, e todas cabem na política gerenciada SecurityAudit. */
export const OPERATIONS = {
  GetCallerIdentity: { service: 'sts', permission: 'sts:GetCallerIdentity' },
  DescribeRegions: { service: 'ec2', permission: 'ec2:DescribeRegions' },
  DescribeInstances: { service: 'ec2', permission: 'ec2:DescribeInstances' },
  DescribeSecurityGroups: { service: 'ec2', permission: 'ec2:DescribeSecurityGroups' },
  DescribeSecurityGroupRules: { service: 'ec2', permission: 'ec2:DescribeSecurityGroupRules' },
  GetManagedPrefixListEntries: { service: 'ec2', permission: 'ec2:GetManagedPrefixListEntries' },
  GetAccountSummary: { service: 'iam', permission: 'iam:GetAccountSummary' },
  GetAccountAuthorizationDetails: { service: 'iam', permission: 'iam:GetAccountAuthorizationDetails' },
  ListAccessKeys: { service: 'iam', permission: 'iam:ListAccessKeys' },
  ListBuckets: { service: 's3', permission: 's3:ListAllMyBuckets' },
  GetPublicAccessBlock: { service: 's3', permission: 's3:GetBucketPublicAccessBlock' },
  GetBucketPolicyStatus: { service: 's3', permission: 's3:GetBucketPolicyStatus' },
  GetBucketPolicy: { service: 's3', permission: 's3:GetBucketPolicy' },
  GetBucketAcl: { service: 's3', permission: 's3:GetBucketAcl' },
  GetBucketOwnershipControls: { service: 's3', permission: 's3:GetBucketOwnershipControls' },
  GetAccountPublicAccessBlock: { service: 's3-control', permission: 's3:GetAccountPublicAccessBlock' },
  DescribeDBInstances: { service: 'rds', permission: 'rds:DescribeDBInstances' },
  DescribeTrails: { service: 'cloudtrail', permission: 'cloudtrail:DescribeTrails' },
  GetTrailStatus: { service: 'cloudtrail', permission: 'cloudtrail:GetTrailStatus' },
  GetEventSelectors: { service: 'cloudtrail', permission: 'cloudtrail:GetEventSelectors' },
} as const satisfies Record<string, { service: string; permission: string }>;

export type AwsOperation = keyof typeof OPERATIONS;
export type AwsService = (typeof OPERATIONS)[AwsOperation]['service'];

export function operationsOf(service: AwsService): string[] {
  return Object.entries(OPERATIONS).flatMap(([name, operation]) => (operation.service === service ? [name] : []));
}
