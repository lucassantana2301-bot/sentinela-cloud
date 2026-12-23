import type {
  AccessGrant,
  ComputeInstance,
  DatabaseInstance,
  FirewallAllow,
  FirewallRule,
  Inventory,
  MemberType,
  ResourceKind,
  ResourceRef,
  ServiceAccountKey,
  StorageBucket,
} from '@sentinela/core';

/** Cada peça nasce sem falha nenhuma. O teste liga só a que interessa a ele. */

export const NETWORK = 'projects/teste-123/global/networks/default';
export const DEFAULT_ACCOUNT = '123456789012-compute@developer.gserviceaccount.com';

export const ref = (kind: ResourceKind, name: string): ResourceRef => ({ provider: 'gcp', kind, id: `//teste/${name}`, name });

export const PROJECT = ref('project', 'loja');

export const inventory = (overrides: Partial<Inventory> = {}): Inventory => ({
  provider: 'gcp',
  scope: 'projects/teste-123',
  collectedAt: '2026-01-01T00:00:00.000Z',
  grants: [],
  instances: [],
  firewallRules: [],
  buckets: [],
  databases: [],
  serviceAccountKeys: [],
  auditLogging: [],
  warnings: [],
  ...overrides,
});

export const grant = (member: string, memberType: MemberType, overrides: Partial<AccessGrant> = {}): AccessGrant => ({
  resource: PROJECT,
  role: 'roles/viewer',
  member,
  memberType,
  broadRole: false,
  ...overrides,
});

export const machine = (name: string, overrides: Partial<ComputeInstance> = {}): ComputeInstance => ({
  resource: ref('instance', name),
  hasPublicIp: false,
  publicIps: [],
  networks: [NETWORK],
  tags: [],
  identity: undefined,
  serialPortEnabled: false,
  secureBoot: true,
  ...overrides,
});

export const publicMachine = (name: string, overrides: Partial<ComputeInstance> = {}): ComputeInstance =>
  machine(name, { hasPublicIp: true, publicIps: ['203.0.113.10'], ...overrides });

/** Aberta para a internet, mas ainda sem liberar nem bloquear porta alguma. */
export const firewall = (name: string, overrides: Partial<FirewallRule> = {}): FirewallRule => ({
  resource: ref('firewall', name),
  direction: 'ingress',
  disabled: false,
  sourceRanges: ['0.0.0.0/0'],
  allows: [],
  denies: [],
  priority: 1000,
  network: NETWORK,
  targetTags: [],
  targetServiceAccounts: [],
  logged: true,
  ...overrides,
});

export const EVERYTHING: FirewallAllow = { protocol: 'all', ports: 'all' };
export const tcp = (...ports: readonly number[]): FirewallAllow => ({
  protocol: 'tcp',
  ports: ports.map((port) => ({ from: port, to: port })),
});

export const bucket = (name: string, overrides: Partial<StorageBucket> = {}): StorageBucket => ({
  resource: ref('bucket', name),
  publicGrants: [],
  publicAccessPrevention: 'enforced',
  uniformAccess: true,
  ...overrides,
});

export const database = (name: string, overrides: Partial<DatabaseInstance> = {}): DatabaseInstance => ({
  resource: ref('database', name),
  hasPublicIp: false,
  authorizedRanges: [],
  requiresTls: true,
  automaticBackups: true,
  ...overrides,
});

export const accountKey = (createdAt: string): ServiceAccountKey => ({
  resource: ref('service-account-key', 'app/11112222'),
  email: 'app@example.com',
  createdAt,
});
