import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { CloudTrailClient, DeleteTrailCommand, StopLoggingCommand } from '@aws-sdk/client-cloudtrail';
import { AuthorizeSecurityGroupIngressCommand, EC2Client, TerminateInstancesCommand } from '@aws-sdk/client-ec2';
import { CreateAccessKeyCommand, IAMClient } from '@aws-sdk/client-iam';
import { DeleteDBInstanceCommand, RDSClient } from '@aws-sdk/client-rds';
import {
  DeleteBucketCommand,
  DeleteBucketPolicyCommand,
  GetObjectAclCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutBucketPolicyCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { DeletePublicAccessBlockCommand, S3ControlClient } from '@aws-sdk/client-s3-control';
import { AssumeRoleCommand, STSClient } from '@aws-sdk/client-sts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAwsClient } from '@sentinela/provider-aws';
import { AwsAccessError, explain } from '../src/client.js';
import type { OutgoingRequest } from '../src/guard.js';
import { assertLogin, assertRead } from '../src/guard.js';
import type { AwsOperation, AwsService } from '../src/operations.js';
import { OPERATIONS } from '../src/operations.js';
import { createSdkClient } from '../src/sdk.js';
import { ACCOUNT } from './account.js';

const CREDENTIALS = { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'segredo-de-teste', sessionToken: 'token-de-teste' };

/** Nome de operação → resposta no formato que a AWS manda pela rede. */
const query = (operation: string, body: string): string => `<${operation}Response><${operation}Result>${body}</${operation}Result></${operation}Response>`;
const WIRE: Readonly<Record<AwsOperation, { readonly body: string; readonly input?: object; readonly seen: object }>> = {
  GetCallerIdentity: { body: query('GetCallerIdentity', `<Account>${ACCOUNT}</Account><Arn>arn:aws:iam::${ACCOUNT}:user/ana</Arn>`), seen: { Account: ACCOUNT } },
  DescribeRegions: { body: '<DescribeRegionsResponse><regionInfo><item><regionName>sa-east-1</regionName></item></regionInfo></DescribeRegionsResponse>', seen: { Regions: [{ RegionName: 'sa-east-1' }] } },
  DescribeInstances: {
    body: `<DescribeInstancesResponse><reservationSet><item><instancesSet><item><instanceId>i-1</instanceId><instanceState><name>running</name></instanceState>
      <metadataOptions><httpTokens>optional</httpTokens></metadataOptions><networkInterfaceSet><item><association><publicIp>203.0.113.9</publicIp></association>
      <groupSet><item><groupId>sg-1</groupId></item></groupSet></item></networkInterfaceSet></item></instancesSet></item></reservationSet><nextToken>p2</nextToken></DescribeInstancesResponse>`,
    seen: {
      NextToken: 'p2',
      Reservations: [{ Instances: [{ InstanceId: 'i-1', State: { Name: 'running' }, MetadataOptions: { HttpTokens: 'optional' }, NetworkInterfaces: [{ Association: { PublicIp: '203.0.113.9' }, Groups: [{ GroupId: 'sg-1' }] }] }] }],
    },
  },
  DescribeSecurityGroups: { body: '<DescribeSecurityGroupsResponse><securityGroupInfo><item><groupId>sg-1</groupId><groupName>web</groupName></item></securityGroupInfo></DescribeSecurityGroupsResponse>', seen: { SecurityGroups: [{ GroupId: 'sg-1', GroupName: 'web' }] } },
  DescribeSecurityGroupRules: {
    body: '<DescribeSecurityGroupRulesResponse><securityGroupRuleSet><item><securityGroupRuleId>sgr-1</securityGroupRuleId><groupId>sg-1</groupId><isEgress>false</isEgress><ipProtocol>tcp</ipProtocol><fromPort>22</fromPort><toPort>22</toPort><cidrIpv4>0.0.0.0/0</cidrIpv4></item></securityGroupRuleSet></DescribeSecurityGroupRulesResponse>',
    seen: { SecurityGroupRules: [{ SecurityGroupRuleId: 'sgr-1', GroupId: 'sg-1', IsEgress: false, IpProtocol: 'tcp', FromPort: 22, ToPort: 22, CidrIpv4: '0.0.0.0/0' }] },
  },
  GetManagedPrefixListEntries: { input: { PrefixListId: 'pl-1' }, body: '<GetManagedPrefixListEntriesResponse><entrySet><item><cidr>0.0.0.0/0</cidr></item></entrySet></GetManagedPrefixListEntriesResponse>', seen: { Entries: [{ Cidr: '0.0.0.0/0' }] } },
  GetAccountSummary: { body: query('GetAccountSummary', '<SummaryMap><entry><key>AccountMFAEnabled</key><value>1</value></entry><entry><key>AccountAccessKeysPresent</key><value>0</value></entry></SummaryMap>'), seen: { SummaryMap: { AccountMFAEnabled: 1, AccountAccessKeysPresent: 0 } } },
  GetAccountAuthorizationDetails: { body: query('GetAccountAuthorizationDetails', '<IsTruncated>true</IsTruncated><Marker>m2</Marker><RoleDetailList><member><RoleName>app</RoleName><AssumeRolePolicyDocument>%7B%7D</AssumeRolePolicyDocument></member></RoleDetailList>'), seen: { IsTruncated: true, Marker: 'm2', RoleDetailList: [{ RoleName: 'app', AssumeRolePolicyDocument: '%7B%7D' }] } },
  ListAccessKeys: { input: { UserName: 'ana' }, body: query('ListAccessKeys', '<AccessKeyMetadata><member><AccessKeyId>AKIAIOSFODNN7EXAMPLE</AccessKeyId><Status>Active</Status><CreateDate>2024-03-18T14:20:00Z</CreateDate></member></AccessKeyMetadata>'), seen: { AccessKeyMetadata: [{ AccessKeyId: 'AKIAIOSFODNN7EXAMPLE', Status: 'Active', CreateDate: new Date('2024-03-18T14:20:00Z') }] } },
  ListBuckets: { input: { MaxBuckets: 1000 }, body: '<ListAllMyBucketsResult><Buckets><Bucket><Name>fotos</Name><BucketRegion>sa-east-1</BucketRegion></Bucket></Buckets><ContinuationToken>c2</ContinuationToken></ListAllMyBucketsResult>', seen: { Buckets: [{ Name: 'fotos', BucketRegion: 'sa-east-1' }], ContinuationToken: 'c2' } },
  GetPublicAccessBlock: { input: { Bucket: 'fotos' }, body: '<PublicAccessBlockConfiguration><IgnorePublicAcls>true</IgnorePublicAcls></PublicAccessBlockConfiguration>', seen: { PublicAccessBlockConfiguration: { IgnorePublicAcls: true } } },
  GetBucketPolicyStatus: { input: { Bucket: 'fotos' }, body: '<PolicyStatus><IsPublic>true</IsPublic></PolicyStatus>', seen: { PolicyStatus: { IsPublic: true } } },
  // Com ponto no nome, o SDK põe o bucket no caminho, e não no endereço.
  GetBucketPolicy: { input: { Bucket: 'fotos.example.com' }, body: '{"Statement":[]}', seen: { Policy: '{"Statement":[]}' } },
  GetBucketAcl: { input: { Bucket: 'fotos' }, body: '<AccessControlPolicy><AccessControlList><Grant><Grantee xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:type="Group"><URI>http://acs.amazonaws.com/groups/global/AllUsers</URI></Grantee><Permission>READ</Permission></Grant></AccessControlList></AccessControlPolicy>', seen: { Grants: [{ Grantee: { URI: 'http://acs.amazonaws.com/groups/global/AllUsers' }, Permission: 'READ' }] } },
  GetBucketOwnershipControls: { input: { Bucket: 'fotos' }, body: '<OwnershipControls><Rule><ObjectOwnership>ObjectWriter</ObjectOwnership></Rule></OwnershipControls>', seen: { OwnershipControls: { Rules: [{ ObjectOwnership: 'ObjectWriter' }] } } },
  GetAccountPublicAccessBlock: { input: { AccountId: ACCOUNT }, body: '<PublicAccessBlockConfiguration><BlockPublicAcls>true</BlockPublicAcls></PublicAccessBlockConfiguration>', seen: { PublicAccessBlockConfiguration: { BlockPublicAcls: true } } },
  DescribeDBInstances: { body: query('DescribeDBInstances', '<DBInstances><DBInstance><DBInstanceIdentifier>db</DBInstanceIdentifier><PubliclyAccessible>true</PubliclyAccessible><BackupRetentionPeriod>0</BackupRetentionPeriod><Endpoint><Port>5432</Port></Endpoint></DBInstance></DBInstances>'), seen: { DBInstances: [{ DBInstanceIdentifier: 'db', PubliclyAccessible: true, BackupRetentionPeriod: 0, Endpoint: { Port: 5432 } }] } },
  DescribeTrails: { body: '{"trailList":[{"TrailARN":"arn","HomeRegion":"us-east-1","IsMultiRegionTrail":true}]}', seen: { trailList: [{ TrailARN: 'arn', HomeRegion: 'us-east-1', IsMultiRegionTrail: true }] } },
  GetTrailStatus: { input: { Name: 'arn' }, body: '{"IsLogging":true}', seen: { IsLogging: true } },
  GetEventSelectors: { input: { TrailName: 'arn' }, body: '{"EventSelectors":[{"ReadWriteType":"All","IncludeManagementEvents":true}]}', seen: { EventSelectors: [{ ReadWriteType: 'All', IncludeManagementEvents: true }] } },
};

const answer = (statusCode: number, body: string) => ({ response: { statusCode, headers: {}, body: Readable.from([Buffer.from(body)]) } });

function clientAnswering(statusCode: number, body: string) {
  const sent: OutgoingRequest[] = [];
  const handler = {
    handle: (request: unknown) => {
      sent.push(request as OutgoingRequest);
      return Promise.resolve(answer(statusCode, body));
    },
  };
  return { sent, client: createSdkClient({ handler: handler as never, credentials: CREDENTIALS }) };
}

describe('as leituras, pelo SDK de verdade e sem rede', () => {
  it.each(Object.keys(OPERATIONS) as AwsOperation[])('%s passa pela trava e volta traduzida', async (operation) => {
    const { body, input = {}, seen } = WIRE[operation];
    const { client, sent } = clientAnswering(200, body);
    expect(await client.read(operation, input as Record<string, unknown>, { region: 'sa-east-1' })).toMatchObject(seen);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.protocol).toBe('https:');
    expect(sent[0]?.hostname).toMatch(/\.amazonaws\.com$/);
  });

  it('uma credencial só serve a todos os serviços e regiões', async () => {
    const credentials = vi.fn(() => Promise.resolve(CREDENTIALS));
    const handler = { handle: () => Promise.resolve(answer(200, WIRE.DescribeRegions.body)) };
    const client = createSdkClient({ handler: handler as never, credentials });
    await client.read('DescribeRegions', {}, { region: 'sa-east-1' });
    await client.read('DescribeRegions', {}, { region: 'sa-east-1' });
    expect(credentials).toHaveBeenCalledTimes(1);
  });

  it('para antes da rede quando a varredura foi cancelada', async () => {
    const { client, sent } = clientAnswering(200, WIRE.DescribeRegions.body);
    await expect(client.read('DescribeRegions', {}, { region: 'sa-east-1', signal: AbortSignal.abort() })).rejects.toThrow();
    expect(sent).toEqual([]);
  });

  it('operação fora da lista não chega nem ao SDK', async () => {
    const { client, sent } = clientAnswering(200, '');
    for (const name of ['TerminateInstances', 'constructor', '__proto__']) {
      await expect(client.read(name as AwsOperation, {}, { region: 'sa-east-1' })).rejects.toThrow('Consulta recusada');
    }
    expect(sent).toEqual([]);
  });
});

/** O pedido que o SDK montaria, parado antes da rede. */
async function requestOf(Client: new (config: never) => { send(command: never): Promise<unknown> }, command: unknown): Promise<OutgoingRequest> {
  let captured: unknown;
  const requestHandler = {
    handle: (request: unknown) => {
      captured = request;
      return Promise.reject(new Error('parado antes da rede'));
    },
  };
  const client = new Client({ region: 'sa-east-1', credentials: CREDENTIALS, maxAttempts: 1, requestHandler } as never);
  await client.send(command as never).catch(() => undefined);
  if (captured === undefined) throw new Error('o SDK não montou o pedido');
  return captured as OutgoingRequest;
}

describe('a trava recusa o que não é leitura de configuração', () => {
  it.each<[AwsService, new (config: never) => never, unknown]>([
    ['ec2', EC2Client as never, new TerminateInstancesCommand({ InstanceIds: ['i-1'] })],
    ['ec2', EC2Client as never, new AuthorizeSecurityGroupIngressCommand({ GroupId: 'sg-1' })],
    ['iam', IAMClient as never, new CreateAccessKeyCommand({ UserName: 'ana' })],
    ['rds', RDSClient as never, new DeleteDBInstanceCommand({ DBInstanceIdentifier: 'db' })],
    ['cloudtrail', CloudTrailClient as never, new StopLoggingCommand({ Name: 't' })],
    ['cloudtrail', CloudTrailClient as never, new DeleteTrailCommand({ Name: 't' })],
    ['sts', STSClient as never, new AssumeRoleCommand({ RoleArn: `arn:aws:iam::${ACCOUNT}:role/x`, RoleSessionName: 'x' })],
    ['s3', S3Client as never, new DeleteBucketCommand({ Bucket: 'fotos' })],
    ['s3', S3Client as never, new PutBucketPolicyCommand({ Bucket: 'fotos', Policy: '{}' })],
    ['s3', S3Client as never, new DeleteBucketPolicyCommand({ Bucket: 'fotos' })],
    ['s3', S3Client as never, new ListObjectsV2Command({ Bucket: 'fotos' })],
    ['s3', S3Client as never, new GetObjectCommand({ Bucket: 'fotos', Key: 'a.jpg' })],
    ['s3', S3Client as never, new GetObjectAclCommand({ Bucket: 'fotos', Key: 'a.jpg' })],
    ['s3', S3Client as never, new GetObjectAclCommand({ Bucket: 'fotos.example.com', Key: 'a.jpg' })],
    ['s3-control', S3ControlClient as never, new DeletePublicAccessBlockCommand({ AccountId: ACCOUNT })],
  ])('%s: %#', async (service, Client, command) => {
    const request = await requestOf(Client, command);
    expect(() => assertRead(service, request)).toThrow('não é uma das leituras do Sentinela');
  });

  const read: OutgoingRequest = { protocol: 'https:', method: 'POST', hostname: 'ec2.sa-east-1.amazonaws.com', path: '/', headers: {}, body: 'Action=DescribeRegions' };
  it.each<[string, Partial<OutgoingRequest>]>([
    ['outro endereço', { hostname: 'ec2.sa-east-1.amazonaws.com.example.com' }],
    ['um bucket com nome de serviço', { hostname: 'ec2.s3.amazonaws.com' }],
    ['endereço de teste', { hostname: 'localhost' }],
    ['outro serviço', { hostname: 'iam.amazonaws.com' }],
    ['sem criptografia', { protocol: 'http:' }],
  ])('não manda a credencial para %s', (_name, change) => {
    expect(() => assertRead('ec2', read)).not.toThrow();
    expect(() => assertRead('ec2', { ...read, ...change })).toThrow('não é o endereço oficial');
  });

  it('recusa ação escrita também no endereço', () => {
    expect(() => assertRead('ec2', { ...read, query: { Action: 'TerminateInstances' } })).toThrow('Consulta recusada');
  });

  it.each(['Action=DescribeRegions&Action=TerminateInstances', 'Version=1', '', 'action=DescribeRegions', 'Action=GetAccountSummary', undefined])(
    'recusa corpo suspeito: %s',
    (body) => {
      expect(() => assertRead('ec2', { ...read, body })).toThrow('Consulta recusada');
    },
  );
});

describe('erros', () => {
  const failure = (name: string, message: string, status = 400): Error => Object.assign(new Error(message), { name, $metadata: { httpStatusCode: status } });
  const TOKEN = `IQoJb3JpZ2luX2VjE${'a1B2'.repeat(40)}`;

  it.each(Object.keys(OPERATIONS) as AwsOperation[])('%s sem permissão diz qual falta e a política que resolve', (operation) => {
    const error = explain(failure('AccessDenied', 'not authorized', 403), operation, 'sa-east-1');
    expect(error).toMatchObject({ kind: 'denied', status: 403 });
    expect(error.message).toContain(OPERATIONS[operation].permission);
    expect(error.message).toContain('arn:aws:iam::aws:policy/SecurityAudit');
  });

  it.each(['AccessDeniedException', 'UnauthorizedOperation'])('entende %s, o nome de outros serviços', (name) => {
    expect(explain(failure(name, 'x', 400), 'DescribeInstances', 'sa-east-1').kind).toBe('denied');
  });

  it('bloqueio da organização indica escolher as regiões', () => {
    const error = explain(failure('UnauthorizedOperation', 'with an explicit deny in a service control policy', 403), 'DescribeInstances', 'ap-south-1');
    expect(error.message).toContain('A organização bloqueia ec2:DescribeInstances em ap-south-1');
    expect(error.message).toContain('--regiao');
  });

  it.each<[string, string, string]>([
    ['ExpiredToken', 'The security token included in the request is expired', 'Credencial vencida'],
    ['SignatureDoesNotMatch', `The Canonical String should have been 'POST x-amz-security-token:${TOKEN}'`, 'recusou a credencial'],
    ['InvalidClientTokenId', 'x', 'recusou a credencial'],
    ['CredentialsProviderError', 'Could not load credentials from any providers', 'Nenhuma credencial'],
    ['CredentialsProviderError', 'Command failed: /opt/login --senha segredo-do-perfil', 'Nenhuma credencial'],
    ['CredentialsProviderError', 'The SSO session associated with this profile has expired', 'aws sso login'],
    ['CredentialsProviderError', 'Profile x requires multi-factor authentication, but no MFA code callback was provided.', 'segunda etapa'],
    ['OptInRequired', 'You are not subscribed to this service', 'não terminou o cadastro'],
  ])('credencial, %s: ajuda sem repetir o erro original', (name, message, hint) => {
    const error = explain(failure(name, message, 403), 'GetCallerIdentity', 'us-east-1');
    expect(error.kind).toBe('credential');
    expect(error.message).toContain(hint);
    expect(error.message).not.toMatch(/IQoJ|segredo|Canonical/);
  });

  it('esconde o que parece token ou mensagem cifrada', () => {
    const { message } = explain(failure('UnauthorizedOperation', `not authorized. Encoded authorization failure message: ${TOKEN} x-amz-security-token:curto`, 403), 'DescribeInstances', 'sa-east-1');
    expect(message).toContain('not authorized');
    expect(message).toContain('[oculto]');
    expect(message).not.toMatch(/IQoJ|curto/);
  });

  it.each<[string, number, number | undefined]>([
    ['ThrottlingException', 400, 429],
    ['RequestLimitExceeded', 503, 429],
    ['InternalError', 500, 500],
    ['ValidationError', 400, 400],
  ])('%s guarda o código que diz se vale tentar de novo', (name, status, expected) => {
    expect(explain(failure(name, 'x', status), 'DescribeInstances', 'sa-east-1')).toMatchObject({ kind: 'other', status: expected });
  });

  it('o erro de permissão que vem pela rede chega explicado, sem nova tentativa', async () => {
    const { client, sent } = clientAnswering(403, '<ErrorResponse><Error><Code>AccessDenied</Code><Message>User is not authorized to perform: iam:GetAccountSummary</Message></Error></ErrorResponse>');
    const error: unknown = await client.read('GetAccountSummary', {}, { region: 'us-east-1' }).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(AwsAccessError);
    expect(error).toMatchObject({ kind: 'denied', message: expect.stringContaining('Sem permissão para iam:GetAccountSummary') as string });
    expect(sent).toHaveLength(1);
  });

  it.each<[AwsOperation, string]>([
    ['GetBucketPolicyStatus', 'NoSuchBucketPolicy'],
    ['GetPublicAccessBlock', 'NoSuchPublicAccessBlockConfiguration'],
    ['GetBucketOwnershipControls', 'OwnershipControlsNotFoundError'],
  ])('%s sem configuração traz o código %s', async (operation, code) => {
    const { client } = clientAnswering(404, `<Error><Code>${code}</Code><Message>x</Message></Error>`);
    await expect(client.read(operation, { Bucket: 'fotos' }, { region: 'sa-east-1' })).rejects.toMatchObject({ code });
  });
});

describe('credencial', () => {
  afterEach(() => vi.unstubAllEnvs());

  /** Nenhuma fonte de credencial: nem variável, nem arquivo, nem serviço de metadados. */
  function withoutCredentials(): void {
    for (const name of ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_PROFILE', 'AWS_WEB_IDENTITY_TOKEN_FILE', 'AWS_CONTAINER_CREDENTIALS_RELATIVE_URI', 'AWS_CONTAINER_CREDENTIALS_FULL_URI']) {
      vi.stubEnv(name, undefined);
    }
    vi.stubEnv('AWS_CONFIG_FILE', '/nao/existe/config');
    vi.stubEnv('AWS_SHARED_CREDENTIALS_FILE', '/nao/existe/credentials');
    vi.stubEnv('AWS_EC2_METADATA_DISABLED', 'true');
  }

  it('sem credencial nenhuma, explica o que fazer e nada sai pela rede', async () => {
    withoutCredentials();
    await expect(createAwsClient().read('GetCallerIdentity', {}, { region: 'us-east-1' })).rejects.toThrow('Nenhuma credencial da AWS encontrada');
  });

  it('com --perfil, não usa a credencial das variáveis de ambiente', async () => {
    withoutCredentials();
    vi.stubEnv('AWS_ACCESS_KEY_ID', CREDENTIALS.accessKeyId);
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', CREDENTIALS.secretAccessKey);
    await expect(createAwsClient({ profile: 'inexistente' }).read('GetCallerIdentity', {}, { region: 'us-east-1' })).rejects.toThrow('Nenhuma credencial');
  });
});

describe('login que passa pelo STS', () => {
  let folder: string;
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'sentinela-login-'));
    for (const name of ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_PROFILE', 'AWS_ROLE_ARN', 'AWS_WEB_IDENTITY_TOKEN_FILE', 'AWS_REGION', 'AWS_ENDPOINT_URL', 'AWS_ENDPOINT_URL_STS']) vi.stubEnv(name, undefined);
    vi.stubEnv('AWS_EC2_METADATA_DISABLED', 'true');
    vi.stubEnv('AWS_CONFIG_FILE', join(folder, 'config'));
    vi.stubEnv('AWS_SHARED_CREDENTIALS_FILE', join(folder, 'credentials'));
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(folder, { recursive: true });
  });

  const issued = (operation: string) =>
    query(operation, '<Credentials><AccessKeyId>ASIAIOSFODNN7EXAMPLE</AccessKeyId><SecretAccessKey>s</SecretAccessKey><SessionToken>t</SessionToken><Expiration>2099-01-01T00:00:00Z</Expiration></Credentials>');

  function sts(status = 200) {
    const actions: (string | null)[] = [];
    const handler = {
      handle: (request: unknown) => {
        const action = new URLSearchParams(String((request as OutgoingRequest).body)).get('Action');
        actions.push(action);
        if (action === 'GetCallerIdentity') return Promise.resolve(answer(200, WIRE.GetCallerIdentity.body));
        return Promise.resolve(answer(status, status === 200 ? issued(action ?? '') : '<ErrorResponse><Error><Code>AccessDenied</Code><Message>x</Message></Error></ErrorResponse>'));
      },
    };
    return { actions, handler: handler as never };
  }
  const withRole = () =>
    writeFile(join(folder, 'config'), `[profile base]\naws_access_key_id = ${CREDENTIALS.accessKeyId}\naws_secret_access_key = x\n[profile leitura]\nrole_arn = arn:aws:iam::${ACCOUNT}:role/leitura\nsource_profile = base\nregion = sa-east-1\n`);

  it('perfil com role_arn assume o papel e segue lendo', async () => {
    await withRole();
    const { actions, handler } = sts();
    expect(await createSdkClient({ profile: 'leitura', handler }).read('GetCallerIdentity', {}, { region: 'sa-east-1' })).toMatchObject({ Account: ACCOUNT });
    expect(actions).toEqual(['AssumeRole', 'GetCallerIdentity']);
  });

  it('identidade da web, como a do GitHub Actions, também', async () => {
    await writeFile(join(folder, 'token'), 'token-de-teste');
    vi.stubEnv('AWS_WEB_IDENTITY_TOKEN_FILE', join(folder, 'token'));
    vi.stubEnv('AWS_ROLE_ARN', `arn:aws:iam::${ACCOUNT}:role/leitura`);
    const { actions, handler } = sts();
    await createSdkClient({ handler }).read('GetCallerIdentity', {}, { region: 'sa-east-1' });
    expect(actions).toEqual(['AssumeRoleWithWebIdentity', 'GetCallerIdentity']);
  });

  it('papel que não se deixa assumir não vira falta de SecurityAudit', async () => {
    await withRole();
    const error: unknown = await createSdkClient({ profile: 'leitura', handler: sts(403).handler }).read('GetCallerIdentity', {}, { region: 'sa-east-1' }).catch((cause: unknown) => cause);
    expect(error).toMatchObject({ kind: 'credential', message: expect.stringContaining('não deixou assumir o papel') as string });
  });

  const form = (Action: string, hostname = 'sts.sa-east-1.amazonaws.com'): OutgoingRequest => ({ protocol: 'https:', method: 'POST', hostname, path: '/', headers: {}, body: `Action=${Action}` });
  it('a trava do login só abre o que dá credencial, e a da coleta continua sem abrir isso', () => {
    for (const action of ['AssumeRole', 'AssumeRoleWithWebIdentity']) {
      expect(() => assertLogin(form(action))).not.toThrow();
      expect(() => assertRead('sts', form(action))).toThrow('Consulta recusada');
    }
    for (const request of [form('GetCallerIdentity'), form('GetFederationToken'), form('AssumeRole', 'iam.amazonaws.com'), form('AssumeRole', 'localhost'), { ...form('AssumeRole'), protocol: 'http:' }, form('AssumeRole&Action=GetFederationToken')]) {
      expect(() => assertLogin(request)).toThrow('Login recusado');
    }
  });

  it('aceita o login do Identity Center e do console, e nada mais nesses endereços', () => {
    const at = (method: string, hostname: string, path: string): OutgoingRequest => ({ protocol: 'https:', method, hostname, path, headers: {} });
    for (const ok of [at('GET', 'portal.sso.sa-east-1.amazonaws.com', '/federation/credentials'), at('POST', 'oidc.sa-east-1.amazonaws.com', '/token'), at('POST', 'us-east-1.signin.aws.amazon.com', '/v1/token')]) expect(() => assertLogin(ok)).not.toThrow();
    for (const host of ['sts.s3.amazonaws.com', 'oidc.s3.amazonaws.com']) {
      expect(() => assertLogin({ ...form('AssumeRole', host), path: host.startsWith('oidc') ? '/token' : '/' })).toThrow('Login recusado');
    }
    expect(() => assertLogin({ ...form('AssumeRole'), query: { Action: 'CreateUser' } })).toThrow('Login recusado');
    for (const bad of [at('POST', 'portal.sso.sa-east-1.amazonaws.com', '/logout'), at('POST', 'oidc.sa-east-1.amazonaws.com', '/client/register'), at('POST', 'signin.aws.amazon.com.example.com', '/v1/token')]) expect(() => assertLogin(bad)).toThrow('Login recusado');
  });
});
