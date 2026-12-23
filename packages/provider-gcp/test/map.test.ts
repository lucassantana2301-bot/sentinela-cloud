import { describe, expect, it } from 'vitest';
import {
  mapAuditLogging, mapBucket, mapDatabase, mapFirewall, mapGrants, mapInstance, mapServiceAccountKey, parsePortRange, projectRef,
} from '../src/map.js';
import type { ProjectIdentity } from '../src/members.js';
import { memberType, reachOf } from '../src/members.js';
import { policySchema } from '../src/schemas.js';
import { bucketAsset, databaseAsset, firewallAsset, keyAsset, vmAsset } from './assets.js';

const PROJECT = 'projeto-teste';
const SCANNED_AT = '2026-06-01T00:00:00.000Z';
const readDatabase = (asset: Parameters<typeof mapDatabase>[0]) => mapDatabase(asset, SCANNED_AT);

describe('membros e política', () => {
  const NUMBER = '123456789012';
  const HOME: ProjectIdentity = { id: PROJECT, number: NUMBER };
  const VIEWER = 'roles/viewer';
  const TOKEN_CREATOR = 'roles/iam.serviceAccountTokenCreator';

  it.each([
    ['allUsers', 'public'],
    ['user:a@example.com', 'user'],
    ['serviceAccount:123-compute@developer.gserviceaccount.com', 'default-service-account'],
    ['serviceAccount:p@appspot.gserviceaccount.com', 'default-service-account'],
    ['serviceAccount:app@p.iam.gserviceaccount.com', 'service-account'],
    ['principalSet://iam.googleapis.com/x', 'other'],
    [`principalSet://cloudresourcemanager.googleapis.com/projects/${NUMBER}/type/ServiceAccount`, 'service-account'],
  ])('%s é %s', (member, expected) => {
    expect(memberType(member, VIEWER, HOME)).toBe(expected);
  });

  it.each([
    ['o agente das APIs com o Editor que o Google dá', `${NUMBER}@cloudservices.gserviceaccount.com`, 'roles/editor', HOME, 'provider-managed'],
    ['o Pub/Sub com o Criador de token que o Google pede', `service-${NUMBER}@gcp-sa-pubsub.iam.gserviceaccount.com`, TOKEN_CREATOR, HOME, 'provider-managed'],
    ['o agente do Cloud Functions com o papel dele', `service-${NUMBER}@gcf-admin-robot.iam.gserviceaccount.com`, 'roles/cloudfunctions.serviceAgent', HOME, 'provider-managed'],
    ['uma conta qualquer com o papel do Cloud Functions', 'app@p.iam.gserviceaccount.com', 'roles/cloudfunctions.serviceAgent', HOME, 'service-account'],
    ['o agente das APIs com Owner', `${NUMBER}@cloudservices.gserviceaccount.com`, 'roles/owner', HOME, 'service-account'],
    ['agente de produto com Editor', `service-${NUMBER}@containerregistry.iam.gserviceaccount.com`, 'roles/editor', HOME, 'service-account'],
    ['agente das APIs de outro projeto', '666666666666@cloudservices.gserviceaccount.com', 'roles/editor', HOME, 'service-account'],
    ['Pub/Sub de outro projeto', 'service-666666666666@gcp-sa-pubsub.iam.gserviceaccount.com', TOKEN_CREATOR, HOME, 'service-account'],
    ['projeto com nome parecido', `service-${NUMBER}@gcp-sa-copia.iam.gserviceaccount.com`, TOKEN_CREATOR, HOME, 'service-account'],
    ['número do projeto desconhecido', `${NUMBER}@cloudservices.gserviceaccount.com`, 'roles/editor', { id: PROJECT }, 'service-account'],
  ])('agente de serviço: %s', (_name, email, role, project, expected) => {
    expect(memberType(`serviceAccount:${email}`, role, project)).toBe(expected);
  });

  it('sabe se a conta de serviço é deste projeto', () => {
    const where = (email: string, project = HOME) => reachOf(`serviceAccount:${email}`, project).memberProject;
    expect(where(`app@${PROJECT}.iam.gserviceaccount.com`)).toBe('same');
    expect(where(`${PROJECT}@appspot.gserviceaccount.com`)).toBe('same');
    expect(where(`${NUMBER}-compute@developer.gserviceaccount.com`)).toBe('same');
    expect(where('666-compute@developer.gserviceaccount.com')).toBe('other');
    expect(where('app@outro-projeto.iam.gserviceaccount.com')).toBe('other');
    expect(reachOf(`serviceAccount:${NUMBER}-compute@developer.gserviceaccount.com`, { id: PROJECT })).toEqual({});
    const everyone = (number: string, project = HOME) =>
      reachOf(`principalSet://cloudresourcemanager.googleapis.com/projects/${number}/type/ServiceAccount`, project);
    expect(everyone(NUMBER)).toEqual({
      everyServiceAccount: true,
      accountsOfProject: [`@${PROJECT}.iam.gserviceaccount.com`, `${PROJECT}@appspot.gserviceaccount.com`, `${NUMBER}-compute@developer.gserviceaccount.com`],
    });
    expect(everyone('666')).toEqual({ memberProject: 'other' });
    expect(everyone('666', { ...HOME, number: undefined })).toEqual({ everyServiceAccount: true });
  });

  it.each([
    ['roles/owner', 'full', true],
    ['roles/editor', 'full', true],
    ['roles/admin', 'full', true],
    ['roles/writer', 'full', true],
    ['roles/resourcemanager.projectIamAdmin', 'policy', true],
    ['roles/iam.securityAdmin', 'policy', true],
    [TOKEN_CREATOR, 'impersonate', false],
    ['roles/iam.serviceAccountAdmin', 'impersonate', false],
    ['roles/iam.serviceAccountKeyAdmin', 'impersonate', false],
    ['roles/iam.workloadIdentityUser', 'impersonate', false],
    ['roles/resourcemanager.folderAdmin', 'policy', true],
    ['roles/resourcemanager.organizationAdmin', 'policy', true],
    ['roles/iam.admin', 'impersonate', false],
    ['roles/iam.editor', 'impersonate', false],
    ['roles/assuredoss.admin', 'impersonate', false],
    ['roles/securitycenter.admin', 'impersonate', false],
    ['roles/earthengine.appsPublisher', 'impersonate', false],
    ['roles/iam.devOps', 'attach', false],
    ['roles/cloudfunctions.serviceAgent', 'impersonate', false],
    ['roles/iam.serviceAccountUser', 'attach', false],
    [VIEWER, undefined, false],
  ])('poder de %s: %s', (role, power, broadRole) => {
    const policy = policySchema.parse({ bindings: [{ role, members: ['user:a@example.com'] }] });
    const [grant] = mapGrants(projectRef(PROJECT), policy, HOME);
    expect([grant?.power, grant?.broadRole]).toEqual([power, broadRole]);
  });

  it('conjunto da pasta ou da organização acima do projeto inclui as contas dele', () => {
    const reach = (level: string, parents?: string[]) =>
      reachOf(`principalSet://cloudresourcemanager.googleapis.com/${level}/type/ServiceAccount`, { ...HOME, parents }).everyServiceAccount;
    const PARENTS = [`projects/${NUMBER}`, 'folders/777', 'organizations/999'];
    expect(reach('folders/777', PARENTS)).toBe(true);
    expect(reach('organizations/999', PARENTS)).toBe(true);
    expect(reach('folders/778', PARENTS)).toBeUndefined();
    expect(reachOf('principalSet://cloudresourcemanager.googleapis.com/folders/778/type/ServiceAccount', { ...HOME, parents: PARENTS })).toEqual({ memberProject: 'other' });
    expect(reachOf('principalSet://iam.googleapis.com/x', HOME)).toEqual({});
    // Sem saber o que há acima, melhor mostrar o risco do que calar.
    expect(reach('folders/778')).toBe(true);
  });

  it('o mesmo papel dado com duas condições é um acesso só', () => {
    const binding = { role: 'roles/editor', members: ['user:a@example.com'] };
    const grants = mapGrants(projectRef(PROJECT), policySchema.parse({ bindings: [binding, binding, { role: VIEWER, members: ['user:a@example.com'] }] }), HOME);
    expect(grants.map(({ role }) => role)).toEqual(['roles/editor', VIEWER]);
  });

  it('sabe quais papéis criam máquina', () => {
    const creates = (role: string) => mapGrants(projectRef(PROJECT), policySchema.parse({ bindings: [{ role, members: ['user:a@example.com'] }] }), HOME)[0]?.createsMachines;
    expect(['roles/compute.admin', 'roles/compute.instanceAdmin', 'roles/compute.instanceAdmin.v1', VIEWER].map(creates)).toEqual([true, true, true, undefined]);
  });

  it('ignora conta excluída que ainda aparece na política', () => {
    const policy = policySchema.parse({
      bindings: [{ role: 'roles/owner', members: ['deleted:user:a@example.com?uid=1', 'user:b@example.com'] }],
    });
    expect(mapGrants(projectRef(PROJECT), policy, HOME).map((g) => g.member)).toEqual(['user:b@example.com']);
  });

  it('exige leitura e gravação em allServices para considerar o registro ativo', () => {
    const status = (service: string, types: string[]) =>
      mapAuditLogging(
        projectRef(PROJECT),
        policySchema.parse({ auditConfigs: [{ service, auditLogConfigs: types.map((logType) => ({ logType })) }] }),
      ).dataAccessLogged;
    expect(status('allServices', ['DATA_READ', 'DATA_WRITE'])).toBe(true);
    expect(status('allServices', ['DATA_READ'])).toBe(false);
    expect(status('storage.googleapis.com', ['DATA_READ', 'DATA_WRITE'])).toBe(false);
  });

  it('lê quem está isento do registro, em qualquer serviço', () => {
    const exempt = (service: string, logType: string) =>
      mapAuditLogging(
        projectRef(PROJECT),
        policySchema.parse({ auditConfigs: [{ service, auditLogConfigs: [{ logType, exemptedMembers: ['user:b@example.com', 'user:a@example.com'] }] }] }),
      ).exemptMembers;
    expect(exempt('allServices', 'DATA_READ')).toEqual(['user:a@example.com', 'user:b@example.com']);
    expect(exempt('storage.googleapis.com', 'DATA_WRITE')).toHaveLength(2);
    // Leitura de configuração não é acesso a dados.
    expect(exempt('allServices', 'ADMIN_READ')).toBeUndefined();
  });
});

describe('rede', () => {
  const DEFAULT = 'projects/projeto-teste/global/networks/default';

  it.each([
    ['URL completa', 'https://www.googleapis.com/compute/v1/projects/projeto-teste/global/networks/default', DEFAULT],
    ['URL parcial com projeto', 'projects/projeto-teste/global/networks/default', DEFAULT],
    ['URL parcial sem projeto', 'global/networks/default', DEFAULT],
    ['campo ausente', undefined, DEFAULT],
    ['rede compartilhada de outro projeto', 'projects/projeto-rede/global/networks/default', 'projects/projeto-rede/global/networks/default'],
  ])('a máquina e a regra falam da mesma rede: %s', (_name, network, expected) => {
    expect(mapInstance(vmAsset({ networkInterfaces: [{ network }] })).networks).toEqual([expected]);
    expect(mapFirewall(firewallAsset({ network })).network).toBe(expected);
  });

  it('recusa rede que não consegue comparar', () => {
    expect(() => mapFirewall(firewallAsset({ network: 'rede-solta' }))).toThrow('rede inválida');
  });

  const nic = (name: string, access = {}) => ({ network: `global/networks/${name}`, ...access });
  const networksOf = (...networkInterfaces: unknown[]) =>
    mapInstance(vmAsset({ networkInterfaces })).networks.map((network) => network.split('/').at(-1));

  it('com IP público, só conta a placa por onde a internet chega', () => {
    expect(networksOf(nic('externa', { accessConfigs: [{ natIP: '203.0.113.10' }] }), nic('interna'))).toEqual(['externa']);
    expect(networksOf(nic('interna'), nic('externa', { ipv6AccessConfigs: [{ externalIpv6: '2001:db8::1' }] }))).toEqual(['externa']);
    expect(networksOf(nic('a'), nic('b'))).toEqual(['a', 'b']);
  });
});

describe('máquina', () => {
  const FULL = 'https://www.googleapis.com/auth/cloud-platform';

  it('lê IP público, inclusive o que ainda não foi atribuído', () => {
    const vm = (...accessConfigs: unknown[]) => mapInstance(vmAsset({ networkInterfaces: [{ accessConfigs }] }));
    expect(vm({ natIP: '203.0.113.10' })).toMatchObject({ hasPublicIp: true, publicIps: ['203.0.113.10'] });
    expect(vm({ name: 'External NAT' })).toMatchObject({ hasPublicIp: true, publicIps: [] });
    expect(vm()).toMatchObject({ hasPublicIp: false, publicIps: [] });
  });

  it('separa rede e versão de IP por placa, mesmo sem endereço', () => {
    const { publicInterfaces, stopped } = mapInstance(
      vmAsset({
        status: 'TERMINATED',
        networkInterfaces: [
          { network: 'global/networks/a', accessConfigs: [{}] },
          { network: 'global/networks/b', accessConfigs: [{}], ipv6AccessConfigs: [{ externalIpv6: '2001:db8::1' }] },
          { network: 'global/networks/c' },
        ],
      }),
    );
    expect(publicInterfaces?.map(({ network, versions }) => [network.at(-1), versions])).toEqual([['a', ['ipv4']], ['b', ['ipv4', 'ipv6']]]);
    expect(stopped).toBe(true);
    expect(mapInstance(vmAsset({ status: 'RUNNING' })).stopped).toBeUndefined();
  });

  it('recusa máquina sem placa de rede, em vez de tratá-la como privada', () => {
    expect(() => mapInstance(vmAsset({ networkInterfaces: undefined }))).toThrow();
    expect(() => mapInstance(vmAsset({ networkInterfaces: [] }))).toThrow();
  });

  it('lê etiquetas', () => {
    expect(mapInstance(vmAsset({ tags: { items: ['site', 'web'], fingerprint: 'x' } })).tags).toEqual(['site', 'web']);
    expect(mapInstance(vmAsset({ tags: { fingerprint: 'x' } })).tags).toEqual([]);
    expect(mapInstance(vmAsset()).tags).toEqual([]);
  });

  it.each([
    ['conta padrão sem limite', '123-compute@developer.gserviceaccount.com', [FULL], { isDefault: true, fullScope: true }],
    ['conta padrão limitada', '123-compute@developer.gserviceaccount.com', [`${FULL}.read-only`], { isDefault: true, fullScope: false }],
    ['conta própria', 'app@p.iam.gserviceaccount.com', ['https://www.googleapis.com/auth/logging.write', FULL], { isDefault: false, fullScope: true }],
    ['conta que só cria máquinas', 'app@p.iam.gserviceaccount.com', ['https://www.googleapis.com/auth/compute'], { isDefault: false, fullScope: false, canCreateMachines: true }],
    ['conta sem escopo', 'app@p.iam.gserviceaccount.com', undefined, { isDefault: false, fullScope: false }],
  ])('identidade: %s', (_name, email, scopes, expected) => {
    expect(mapInstance(vmAsset({ serviceAccounts: [{ email, scopes }] })).identity).toEqual({ email, ...expected });
  });

  it('máquina sem conta de serviço não tem identidade', () => {
    expect(mapInstance(vmAsset()).identity).toBeUndefined();
  });

  const serial = (value: string | undefined, effective?: boolean) =>
    mapInstance(
      vmAsset({
        metadata: { items: [{ key: 'startup-script', value: 'true' }, { key: 'serial-port-enable', value }] },
        ...(effective === undefined ? {} : { resourceStatus: { effectiveInstanceMetadata: { serialPortEnableMetadataValue: effective } } }),
      }),
    ).serialPortEnabled;

  it.each(['TRUE', 'true', 'Yes', 'y', '1'])('porta serial ligada com "%s"', (value) => {
    expect(serial(value)).toBe(true);
  });

  it.each(['FALSE', 'no', '0', '', undefined])('porta serial desligada com "%s"', (value) => {
    expect(serial(value)).toBe(false);
  });

  it('na porta serial, o valor efetivo vence o da máquina', () => {
    expect(serial(undefined, true)).toBe(true);
    expect(serial('TRUE', false)).toBe(false);
    expect(mapInstance(vmAsset()).serialPortEnabled).toBe(false);
  });

  it('inicialização segura vem desligada, a menos que alguém ligue', () => {
    expect(mapInstance(vmAsset()).secureBoot).toBe(false);
    expect(mapInstance(vmAsset({ shieldedInstanceConfig: { enableVtpm: true } })).secureBoot).toBe(false);
    expect(mapInstance(vmAsset({ shieldedInstanceConfig: { enableSecureBoot: true } })).secureBoot).toBe(true);
  });
});

describe('firewall', () => {
  it('recusa regra que não libera nem bloqueia nada: a resposta veio incompleta', () => {
    expect(() => mapFirewall(firewallAsset({ allowed: undefined }))).toThrow('regra sem tráfego');
    expect(() => mapFirewall(firewallAsset({ allowed: [], denied: [] }))).toThrow('regra sem tráfego');
  });

  it.each<[string, string[] | undefined, true | undefined]>([
    ['sem destino, vale para todos', undefined, undefined],
    ['destino que é tudo', ['0.0.0.0/0'], undefined],
    ['destino de uma máquina', ['10.9.9.9/32'], true],
  ])('destino da regra: %s', (_name, destinationRanges, expected) => {
    expect(mapFirewall(firewallAsset({ destinationRanges })).limitedDestination).toBe(expected);
  });

  it('lê o número IANA do UDP', () => {
    expect(mapFirewall(firewallAsset({ allowed: [{ IPProtocol: '17' }] })).allows).toEqual([{ protocol: 'udp', ports: 'all' }]);
  });

  it('recusa faixa de IP que não entende, em vez de tratá-la como restrita', () => {
    expect(() => mapFirewall(firewallAsset({ sourceRanges: ['0.0.0.0/zero'] }))).toThrow('faixa de IP inválida');
    expect(() => readDatabase(databaseAsset({ ipConfiguration: { authorizedNetworks: [{ value: 'tudo' }] } }))).toThrow('faixa de IP inválida');
  });

  it('lê portas e o número IANA do TCP', () => {
    expect(mapFirewall(firewallAsset({ allowed: [{ IPProtocol: '6', ports: ['20-25'] }] })).allows).toEqual([
      { protocol: 'tcp', ports: [{ from: 20, to: 25 }] },
    ]);
    expect(() => parsePortRange('abc')).toThrow('inválida');
  });

  it('assume os valores padrão da API quando o campo não vem', () => {
    expect(mapFirewall(firewallAsset())).toMatchObject({
      direction: 'ingress', disabled: false, priority: 1000, logged: false, denies: [], targetTags: [], targetServiceAccounts: [],
    });
  });

  it('lê bloqueio, prioridade, alvos e registro', () => {
    const rule = mapFirewall(
      firewallAsset({
        denied: [{ ipProtocol: 'TCP', ports: ['22'] }, { IPProtocol: 'all' }],
        priority: 0,
        targetTags: ['site'],
        targetServiceAccounts: ['app@p.iam.gserviceaccount.com'],
        logConfig: { enable: true },
      }),
    );
    expect(rule).toMatchObject({
      denies: [{ protocol: 'tcp', ports: [{ from: 22, to: 22 }] }, { protocol: 'all', ports: 'all' }],
      priority: 0,
      targetTags: ['site'],
      targetServiceAccounts: ['app@p.iam.gserviceaccount.com'],
      logged: true,
    });
  });

  it('registro presente mas desligado, como a API costuma devolver, conta como desligado', () => {
    expect(mapFirewall(firewallAsset({ logConfig: { enable: false } })).logged).toBe(false);
  });

  it.each([
    ['nenhuma origem', {}, ['0.0.0.0/0']],
    ['faixa de IP', { sourceRanges: ['198.51.100.0/24'] }, ['198.51.100.0/24']],
    ['só etiqueta de origem', { sourceTags: ['site'] }, []],
    ['só conta de origem', { sourceServiceAccounts: ['app@p.iam.gserviceaccount.com'] }, []],
    ['regra de saída', { direction: 'EGRESS' }, []],
  ])('origem: %s', (_name, data, expected) => {
    expect(mapFirewall(firewallAsset(data)).sourceRanges).toEqual(expected);
  });
});

describe('bucket', () => {
  const publicPolicy = policySchema.parse({ bindings: [{ role: 'roles/storage.objectViewer', members: ['allUsers'] }] });

  it('não acusa bucket público quando a prevenção está imposta', () => {
    expect(mapBucket(bucketAsset('b', { publicAccessPrevention: 'enforced' }), publicPolicy).publicGrants).toEqual([]);
    expect(mapBucket(bucketAsset('b', { publicAccessPrevention: 'inherited' }), publicPolicy).publicGrants).toHaveLength(1);
  });

  it('lê o acesso uniforme', () => {
    const uniform = (uniformBucketLevelAccess?: unknown) => mapBucket(bucketAsset('b', { uniformBucketLevelAccess }), undefined).uniformAccess;
    expect(uniform({ enabled: true, lockedTime: '2026-01-01T00:00:00Z' })).toBe(true);
    expect(uniform({ enabled: false })).toBe(false);
    expect(uniform()).toBe(false);
  });
});

describe('banco de dados', () => {
  it('lê IP público e redes autorizadas', () => {
    const ipConfiguration = { ipv4Enabled: true, authorizedNetworks: [{ value: '0.0.0.0/0', name: 'todos' }, { value: '203.0.113.0/24' }] };
    expect(readDatabase(databaseAsset({ ipConfiguration }))).toMatchObject([
      { hasPublicIp: true, authorizedRanges: ['0.0.0.0/0', '203.0.113.0/24'] },
    ]);
    expect(readDatabase(databaseAsset())).toMatchObject([{ authorizedRanges: [], requiresTls: false, automaticBackups: false }]);
  });

  it.each<[string, unknown, boolean]>([
    ['já vencida', '2026-05-31T23:59:59.094Z', false],
    ['que vence na hora da varredura', '2026-06-01T00:00:00Z', false],
    ['que ainda vale', '2026-06-01T00:00:01Z', true],
    ['sem prazo', undefined, true],
    ['com data que não se entende', 'ontem', true],
    ['com data em formato diferente', 20240101, true],
    ['com a data zero, que é a de campo vazio', '1970-01-01T00:00:00Z', true],
  ])('rede autorizada %s', (_name, expirationTime, isOpen) => {
    const ipConfiguration = { ipv4Enabled: true, authorizedNetworks: [{ value: '0.0.0.0/0', expirationTime }, { value: '203.0.113.0/24' }] };
    const ranges = readDatabase(databaseAsset({ ipConfiguration }))[0]?.authorizedRanges;
    expect(ranges).toEqual([...(isOpen ? ['0.0.0.0/0'] : []), '203.0.113.0/24']);
  });

  it.each<[string, boolean | undefined, string[], boolean]>([
    ['desligado', false, ['PRIMARY'], false],
    ['ausente, com endereço público', undefined, ['PRIMARY'], true],
    ['ausente, só com endereço privado', undefined, ['PRIVATE'], false],
    ['ausente e sem endereço: na dúvida, público', undefined, [], true],
  ])('IP público %s', (_name, ipv4Enabled, types, expected) => {
    const ipAddresses = types.map((type) => ({ type, ipAddress: '203.0.113.9' }));
    expect(readDatabase(databaseAsset({ ipConfiguration: { ipv4Enabled } }, { ipAddresses }))[0]?.hasPublicIp).toBe(expected);
  });

  it.each([
    [{ sslMode: 'ENCRYPTED_ONLY', requireSsl: false }, true],
    [{ sslMode: 'TRUSTED_CLIENT_CERTIFICATE_REQUIRED' }, true],
    [{ sslMode: 'ALLOW_UNENCRYPTED_AND_ENCRYPTED', requireSsl: true }, false],
    [{ sslMode: 'SSL_MODE_UNSPECIFIED', requireSsl: true }, true],
    [{ requireSsl: true }, true],
    [{ requireSsl: false }, false],
  ])('exige TLS com %j: %s', (ipConfiguration, expected) => {
    expect(readDatabase(databaseAsset({ ipConfiguration }))[0]?.requiresTls).toBe(expected);
  });

  it('com o conector obrigatório, as redes autorizadas já não abrem nada', () => {
    const ipConfiguration = { ipv4Enabled: true, authorizedNetworks: [{ value: '0.0.0.0/0' }], sslMode: 'ALLOW_UNENCRYPTED_AND_ENCRYPTED' };
    const withConnector = (connectorEnforcement: string) => readDatabase(databaseAsset({ ipConfiguration, connectorEnforcement }))[0];
    expect(withConnector('REQUIRED')).toMatchObject({ hasPublicIp: true, authorizedRanges: [], requiresTls: true });
    expect(withConnector('NOT_REQUIRED')).toMatchObject({ hasPublicIp: true, authorizedRanges: ['0.0.0.0/0'], requiresTls: false });
  });

  it('não cobra backup de réplica, que nem pode ter', () => {
    const backup = (instanceType: string, enabled: boolean) =>
      readDatabase(databaseAsset({ backupConfiguration: { enabled } }, { instanceType }))[0]?.automaticBackups;
    expect(backup('CLOUD_SQL_INSTANCE', true)).toBe(true);
    expect(backup('CLOUD_SQL_INSTANCE', false)).toBe(false);
    expect(backup('READ_REPLICA_INSTANCE', false)).toBe(true);
    expect(backup('READ_POOL_INSTANCE', false)).toBe(true);
  });

  it('ignora servidor externo, que o Google não administra', () => {
    expect(readDatabase(databaseAsset({}, { instanceType: 'ON_PREMISES_INSTANCE' }))).toEqual([]);
  });

  it('sem as configurações, não inventa que falta proteção', () => {
    expect(() => readDatabase(databaseAsset({}, { settings: undefined }))).toThrow();
  });
});

describe('chave de conta de serviço', () => {
  const NOW = '2026-06-01T00:00:00.000Z';

  it('lê dono, data e um nome que dá para reconhecer no console', () => {
    expect(mapServiceAccountKey(keyAsset(), NOW)).toMatchObject([
      { resource: { kind: 'service-account-key', name: 'app/11112222' }, email: 'app@projeto-teste.iam.gserviceaccount.com', createdAt: '2026-01-10T12:00:00Z' },
    ]);
  });

  it.each([
    ['gerenciada pelo Google', { keyType: 'SYSTEM_MANAGED' }],
    ['desativada', { disabled: true }],
    ['vencida', { validBeforeTime: '2026-05-31T23:59:59Z' }],
  ])('ignora chave %s', (_name, data) => {
    expect(mapServiceAccountKey(keyAsset(data), NOW)).toEqual([]);
  });

  it('mantém chave que não vence, como as criadas pelo console', () => {
    expect(mapServiceAccountKey(keyAsset({ validBeforeTime: '9999-12-31T23:59:59Z' }), NOW)).toHaveLength(1);
  });

  it('recusa data ou nome fora do formato, em vez de deixar a chave passar por nova', () => {
    expect(() => mapServiceAccountKey(keyAsset({ validAfterTime: 'ontem' }), NOW)).toThrow();
    expect(() => mapServiceAccountKey(keyAsset({ name: 'chave' }), NOW)).toThrow('nome de chave inválido');
  });
});
