import { z } from 'zod';

/** Só os campos usados, no formato em que o SDK da AWS entrega a resposta. Os demais são ignorados. */

const accountId = z.string().regex(/^\d{12}$/);
/** O SDK entrega a data já convertida. */
const date = z.union([z.date().transform((value) => value.toISOString()), z.iso.datetime({ offset: true })]);
/** Lista vazia chega como ausente. */
const listOf = <T extends z.ZodType>(item: T) => z.array(item).nullish().transform((items) => items ?? []);
const text = z.string().nullish().transform((value) => value ?? undefined);

export const callerSchema = z.object({ Account: accountId, Arn: z.string() });

export const regionsSchema = z.object({ Regions: z.array(z.object({ RegionName: z.string() })).min(1) });

export const instanceSchema = z.object({
  InstanceId: z.string(),
  State: z.object({ Name: z.string() }),
  Tags: listOf(z.object({ Key: z.string(), Value: z.string().optional() })),
  IamInstanceProfile: z.object({ Arn: z.string() }).optional(),
  MetadataOptions: z.object({ HttpTokens: z.string().optional(), HttpEndpoint: z.string().optional() }).optional(),
  NetworkInterfaces: listOf(
    z.object({
      Association: z.object({ PublicIp: z.string().optional() }).optional(),
      PrivateIpAddresses: listOf(z.object({ Association: z.object({ PublicIp: z.string().optional() }).optional() })),
      Ipv6Addresses: listOf(z.object({ Ipv6Address: z.string().optional() })),
      Groups: listOf(z.object({ GroupId: z.string() })),
    }),
  ),
});
export type InstanceData = z.infer<typeof instanceSchema>;

export const securityGroupSchema = z.object({ GroupId: z.string(), GroupName: z.string() });

export const groupRuleSchema = z
  .object({
    SecurityGroupRuleId: z.string(),
    GroupId: z.string(),
    IsEgress: z.boolean(),
    IpProtocol: z.string(),
    FromPort: z.number().optional(),
    ToPort: z.number().optional(),
    CidrIpv4: z.string().optional(),
    CidrIpv6: z.string().optional(),
    PrefixListId: z.string().optional(),
    ReferencedGroupInfo: z.object({ GroupId: z.string().optional() }).optional(),
  })
  // Toda regra tem uma origem. Sem nenhuma, a resposta veio incompleta e a regra não pode passar por fechada.
  .refine(
    (rule) => [rule.CidrIpv4, rule.CidrIpv6, rule.PrefixListId, rule.ReferencedGroupInfo].some((source) => source !== undefined),
    'regra sem origem',
  );
export type GroupRuleData = z.infer<typeof groupRuleSchema>;

export const prefixEntrySchema = z.object({ Cidr: z.string() });

export const accountSummarySchema = z.object({
  SummaryMap: z.object({ AccountMFAEnabled: z.number(), AccountAccessKeysPresent: z.number(), AccountPasswordPresent: z.number().optional() }),
});

const inlinePolicies = listOf(z.object({ PolicyName: z.string(), PolicyDocument: z.string() }));
const attachedPolicies = listOf(z.object({ PolicyArn: z.string() }));
const boundary = z.object({ PermissionsBoundaryArn: z.string() }).optional();

export const userSchema = z.object({
  Arn: z.string(),
  UserName: z.string(),
  UserPolicyList: inlinePolicies,
  AttachedManagedPolicies: attachedPolicies,
  GroupList: listOf(z.string()),
  PermissionsBoundary: boundary,
});
export type UserData = z.infer<typeof userSchema>;

export const groupSchema = z.object({
  Arn: z.string(),
  GroupName: z.string(),
  GroupPolicyList: inlinePolicies,
  AttachedManagedPolicies: attachedPolicies,
});
export type GroupData = z.infer<typeof groupSchema>;

export const roleSchema = z.object({
  Arn: z.string(),
  RoleName: z.string(),
  Path: z.string(),
  AssumeRolePolicyDocument: z.string(),
  RolePolicyList: inlinePolicies,
  AttachedManagedPolicies: attachedPolicies,
  InstanceProfileList: listOf(z.object({ Arn: z.string() })),
  PermissionsBoundary: boundary,
});
export type RoleData = z.infer<typeof roleSchema>;

export const managedPolicySchema = z.object({
  Arn: z.string(),
  PolicyVersionList: z.array(z.object({ IsDefaultVersion: z.boolean().default(false), Document: z.string().optional() })),
});

export const accessKeySchema = z.object({
  AccessKeyId: z.string(),
  Status: z.string(),
  CreateDate: date,
});

export const bucketSchema = z.object({ Name: z.string().min(1), BucketRegion: text });

const flag = z.boolean().optional().transform((value) => value ?? false);
export const publicAccessSchema = z.object({
  PublicAccessBlockConfiguration: z.object({
    BlockPublicAcls: flag,
    IgnorePublicAcls: flag,
    BlockPublicPolicy: flag,
    RestrictPublicBuckets: flag,
  }),
});
export type PublicAccessBlock = z.infer<typeof publicAccessSchema>['PublicAccessBlockConfiguration'];

export const policyStatusSchema = z.object({ PolicyStatus: z.object({ IsPublic: z.boolean() }) });
export const bucketPolicySchema = z.object({ Policy: z.string() });
export const bucketAclSchema = z.object({
  Grants: listOf(z.object({ Grantee: z.object({ URI: text }).nullish(), Permission: z.string() })),
});
export const ownershipSchema = z.object({
  OwnershipControls: z.object({ Rules: z.array(z.object({ ObjectOwnership: z.string() })) }),
});

export const databaseSchema = z.object({
  DBInstanceIdentifier: z.string(),
  DBInstanceArn: z.string(),
  PubliclyAccessible: z.boolean(),
  BackupRetentionPeriod: z.number(),
  Endpoint: z.object({ Port: z.number().optional() }).nullish(),
  ReadReplicaSourceDBInstanceIdentifier: text,
  ReadReplicaSourceDBClusterIdentifier: text,
  VpcSecurityGroups: listOf(z.object({ VpcSecurityGroupId: z.string(), Status: text })),
});
export type DatabaseData = z.infer<typeof databaseSchema>;

export const trailSchema = z.object({
  Name: text,
  TrailARN: z.string(),
  HomeRegion: z.string(),
  IsMultiRegionTrail: z.boolean().default(false),
});
export type TrailData = z.infer<typeof trailSchema>;

export const trailStatusSchema = z.object({ IsLogging: z.boolean() });
export const eventSelectorsSchema = z.object({
  EventSelectors: listOf(z.object({ ReadWriteType: text, IncludeManagementEvents: z.boolean().optional() })),
  AdvancedEventSelectors: listOf(
    z.object({ FieldSelectors: z.array(z.object({ Field: z.string(), Equals: listOf(z.string()), NotEquals: listOf(z.string()) })) }),
  ),
});
export type EventSelectors = z.infer<typeof eventSelectorsSchema>;
