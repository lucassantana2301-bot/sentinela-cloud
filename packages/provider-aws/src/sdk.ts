import type { CloudTrailClientConfig } from '@aws-sdk/client-cloudtrail';
import { CloudTrailClient, DescribeTrailsCommand, GetEventSelectorsCommand, GetTrailStatusCommand } from '@aws-sdk/client-cloudtrail';
import {
  DescribeInstancesCommand,
  DescribeRegionsCommand,
  DescribeSecurityGroupRulesCommand,
  DescribeSecurityGroupsCommand,
  EC2Client,
  GetManagedPrefixListEntriesCommand,
} from '@aws-sdk/client-ec2';
import { GetAccountAuthorizationDetailsCommand, GetAccountSummaryCommand, IAMClient, ListAccessKeysCommand } from '@aws-sdk/client-iam';
import { DescribeDBInstancesCommand, RDSClient } from '@aws-sdk/client-rds';
import {
  GetBucketAclCommand,
  GetBucketOwnershipControlsCommand,
  GetBucketPolicyCommand,
  GetBucketPolicyStatusCommand,
  GetPublicAccessBlockCommand,
  ListBucketsCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { GetPublicAccessBlockCommand as GetAccountPublicAccessBlockCommand, S3ControlClient } from '@aws-sdk/client-s3-control';
import { GetCallerIdentityCommand, STSClient } from '@aws-sdk/client-sts';
import { defaultProvider } from '@aws-sdk/credential-provider-node';
import { NodeHttpHandler } from '@smithy/node-http-handler';
import type { AwsCredentialIdentityProvider } from '@smithy/types';
import type { AwsClient } from './client.js';
import { explain } from './client.js';
import type { OutgoingRequest } from './guard.js';
import { assertLogin, assertRead } from './guard.js';
import type { AwsOperation, AwsService } from './operations.js';
import { OPERATIONS } from './operations.js';

/** Os clientes e comandos têm tipos próprios, um por serviço. Aqui só importa que o comando certo vai para o cliente certo. */
interface Sender {
  send(command: unknown, options: { abortSignal?: AbortSignal }): Promise<unknown>;
}

const CLIENTS = {
  sts: STSClient,
  ec2: EC2Client,
  iam: IAMClient,
  s3: S3Client,
  's3-control': S3ControlClient,
  rds: RDSClient,
  cloudtrail: CloudTrailClient,
} as const satisfies Record<AwsService, unknown>;

const COMMANDS = {
  GetCallerIdentity: GetCallerIdentityCommand,
  DescribeRegions: DescribeRegionsCommand,
  DescribeInstances: DescribeInstancesCommand,
  DescribeSecurityGroups: DescribeSecurityGroupsCommand,
  DescribeSecurityGroupRules: DescribeSecurityGroupRulesCommand,
  GetManagedPrefixListEntries: GetManagedPrefixListEntriesCommand,
  GetAccountSummary: GetAccountSummaryCommand,
  GetAccountAuthorizationDetails: GetAccountAuthorizationDetailsCommand,
  ListAccessKeys: ListAccessKeysCommand,
  ListBuckets: ListBucketsCommand,
  GetPublicAccessBlock: GetPublicAccessBlockCommand,
  GetBucketPolicyStatus: GetBucketPolicyStatusCommand,
  GetBucketPolicy: GetBucketPolicyCommand,
  GetBucketAcl: GetBucketAclCommand,
  GetBucketOwnershipControls: GetBucketOwnershipControlsCommand,
  GetAccountPublicAccessBlock: GetAccountPublicAccessBlockCommand,
  DescribeDBInstances: DescribeDBInstancesCommand,
  DescribeTrails: DescribeTrailsCommand,
  GetTrailStatus: GetTrailStatusCommand,
  GetEventSelectors: GetEventSelectorsCommand,
} as const satisfies Record<AwsOperation, unknown>;

type Handler = Pick<NodeHttpHandler, 'handle'>;

export interface SdkOptions {
  readonly profile?: string;
  /** Os testes trocam a rede e a credencial. */
  readonly handler?: Handler;
  readonly credentials?: CloudTrailClientConfig['credentials'];
}

const CONNECT_MS = 10_000;
const TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 5;

export function createSdkClient({ profile, handler, credentials }: SdkOptions = {}): AwsClient {
  const network =
    handler ?? new NodeHttpHandler({ connectionTimeout: CONNECT_MS, requestTimeout: TIMEOUT_MS, throwOnRequestTimeout: true });
  // Um provedor só, para o login acontecer uma vez para todos os serviços e regiões.
  const login = credentials ?? loginThrough(guarded(assertLogin, network), profile);
  const clients = new Map<string, Sender>();

  const clientFor = (service: AwsService, region: string): Sender => {
    const key = `${service} ${region}`;
    const known = clients.get(key);
    if (known !== undefined) return known;
    const Client = CLIENTS[service] as new (config: unknown) => Sender;
    const created = new Client({
      region,
      credentials: login,
      maxAttempts: MAX_ATTEMPTS,
      useFipsEndpoint: false,
      useDualstackEndpoint: false,
      requestHandler: guarded((request) => assertRead(service, request), network),
    });
    clients.set(key, created);
    return created;
  };

  return {
    read: async (operation, input, { region, signal }) => {
      if (!Object.hasOwn(COMMANDS, operation)) throw new Error('Consulta recusada: não é uma das leituras do Sentinela.');
      const Command = COMMANDS[operation] as new (input: unknown) => unknown;
      signal?.throwIfAborted();
      try {
        return await clientFor(OPERATIONS[operation].service, region).send(new Command(input), signal === undefined ? {} : { abortSignal: signal });
      } catch (error) {
        if (signal?.aborted === true) throw error;
        throw explain(error, operation, region);
      }
    },
  };
}

/**
 * Assumir um papel ou renovar o login pede outras operações. Sem um caminho próprio, o SDK usaria o da coleta, e a
 * trava dela as recusaria, como deve.
 */
function loginThrough(requestHandler: Handler, profile: string | undefined): AwsCredentialIdentityProvider {
  const clientConfig = { requestHandler, useFipsEndpoint: false, useDualstackEndpoint: false };
  const provide = defaultProvider({ clientConfig, ...(profile === undefined ? {} : { profile }) });
  return async (identity) => {
    try {
      return await provide(identity);
    } catch (error) {
      if (error instanceof Error && error.name.startsWith('AccessDenied')) throw Object.assign(new Error('papel recusado'), { name: 'AssumeRoleDenied' });
      throw error;
    }
  };
}

/** Todo pedido do SDK sai por aqui, inclusive as novas tentativas. */
function guarded(check: (request: OutgoingRequest) => void, network: Handler): Handler {
  return {
    handle: async (request, options) => {
      check(request satisfies OutgoingRequest);
      return network.handle(request, options);
    },
  };
}
