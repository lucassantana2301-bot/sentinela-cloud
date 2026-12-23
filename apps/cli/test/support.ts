import type { AttackPath, Finding, ScanResult, Severity } from '@sentinela/core';
import type { Alert } from '@sentinela/notify';
import type { GcpClient } from '@sentinela/provider-gcp';
import type { Host } from '../src/host.js';
import type { Memory, WatchState } from '../src/memory.js';
import { NO_PACE } from '../src/pace.js';
import { run } from '../src/run.js';
import { watch } from '../src/watch.js';

export const PROJECT = 'projeto-teste';
export const TOPIC = 'sentinela-kzqwx-rtvbn-mhgfd-pskjc';

export interface Outcome {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

/** Relógio que só anda quando alguém espera: horas de vigia passam na hora, e nenhuma variável real entra. */
export function testHost(overrides: Partial<Host> = {}): Host & { readonly waits: number[] } {
  const waits: number[] = [];
  let time = Date.parse('2026-12-22T12:00:00.000Z');
  return {
    waits,
    env: {},
    now: () => new Date(time),
    sleep: (ms) => {
      waits.push(ms);
      time += ms;
      return Promise.resolve();
    },
    createClient: () => {
      throw new Error('teste sem cliente da nuvem');
    },
    stopSignal: () => new AbortController().signal,
    ...overrides,
  };
}

export async function cli(argv: readonly string[], host: Host = testHost()): Promise<Outcome> {
  let out = '';
  let err = '';
  const code = await run(argv, { out: (text) => (out += text), err: (text) => (err += text) }, host);
  return { code, out, err };
}

const PROJECT_ASSET = {
  name: '//cloudresourcemanager.googleapis.com/projects/123456789012',
  assetType: 'cloudresourcemanager.googleapis.com/Project',
  resource: { data: { projectId: PROJECT, projectNumber: '123456789012', lifecycleState: 'ACTIVE' } },
};

/** Um acesso comum: política sem ninguém conta como leitura incompleta. */
const PROJECT_POLICY = { bindings: [{ role: 'roles/viewer', members: ['user:ana@example.com'] }] };

/** Projeto vazio: só o registro de acesso a dados desativado, que é achado médio. */
export const emptyProject: GcpClient = {
  // O Google sempre devolve ao menos o próprio projeto: lista vazia conta como leitura incompleta.
  get: (url) => Promise.resolve(url.includes('IAM_POLICY') ? {} : { assets: [PROJECT_ASSET] }),
  post: () => Promise.resolve(PROJECT_POLICY),
};

/** O mesmo projeto com um acesso público, que é achado crítico. */
export const exposedProject: GcpClient = {
  ...emptyProject,
  post: () => Promise.resolve({ bindings: [{ role: 'roles/viewer', members: ['allUsers'] }] }),
};

const BUCKET = 'storage.googleapis.com/Bucket';

interface BucketState {
  /** Falso: a política vem num formato que ninguém entende. */
  readonly readable?: boolean;
  readonly roles?: readonly string[];
}

/** Projeto com um bucket público. */
export function bucketProject({ readable = true, roles = ['roles/storage.objectViewer'] }: BucketState = {}): GcpClient {
  const name = '//storage.googleapis.com/fotos';
  const bindings = readable ? roles.map((role) => ({ role, members: ['allUsers'] })) : 7;
  const iamConfiguration = { publicAccessPrevention: 'inherited', uniformBucketLevelAccess: { enabled: true } };
  const settings = { name, assetType: BUCKET, resource: { data: { name: 'fotos', iamConfiguration } } };
  const policy = { name, assetType: BUCKET, iamPolicy: { bindings } };
  return {
    post: () => Promise.resolve(PROJECT_POLICY),
    get: (url) => Promise.resolve({ assets: url.includes('IAM_POLICY') ? [policy] : [PROJECT_ASSET, settings] }),
  };
}

/** Máquina com SSH aberto, cuja conta tem este papel no projeto. Sem papel, a política do projeto vem vazia. */
export function machineProject(role?: string): GcpClient {
  const network = `projects/${PROJECT}/global/networks/default`;
  const email = `app@${PROJECT}.iam.gserviceaccount.com`;
  const compute = (type: string, name: string, data: object) => ({
    name: `//compute.googleapis.com/projects/${PROJECT}/${name}`,
    assetType: `compute.googleapis.com/${type}`,
    resource: { data: { name, ...data } },
  });
  const assets = [
    PROJECT_ASSET,
    compute('Instance', 'vm', {
      networkInterfaces: [{ network, accessConfigs: [{ natIP: '203.0.113.10' }] }],
      serviceAccounts: [{ email, scopes: ['https://www.googleapis.com/auth/cloud-platform'] }],
    }),
    compute('Firewall', 'libera-ssh', { network, sourceRanges: ['0.0.0.0/0'], allowed: [{ IPProtocol: 'tcp', ports: ['22'] }] }),
  ];
  return {
    get: (url) => Promise.resolve(url.includes('IAM_POLICY') ? {} : { assets }),
    post: () => Promise.resolve(role === undefined ? {} : { bindings: [{ role, members: [`serviceAccount:${email}`] }] }),
  };
}

/** Um projeto que muda a cada rodada; o último estado se repete. */
export function changing(...states: readonly GcpClient[]): GcpClient {
  let round = -1;
  const now = (): GcpClient => states[Math.min(round, states.length - 1)] ?? emptyProject;
  return {
    post: (url, body) => {
      round += 1;
      return now().post(url, body);
    },
    get: (url) => now().get(url),
  };
}

const RULE: Readonly<Record<Severity, string>> = {
  critica: 'SEN-STO-001',
  alta: 'SEN-NET-002',
  media: 'SEN-LOG-001',
  baixa: 'SEN-STO-002',
};

export function finding(id: string, severity: Severity, overrides: Partial<Finding> = {}): Finding {
  return {
    id,
    severity,
    ruleId: RULE[severity],
    title: `título ${id}`,
    detail: 'detalhe',
    remediation: 'correção',
    nistControls: ['AC-3'],
    lgpdArticles: ['Art. 46'],
    resource: { provider: 'gcp', kind: 'bucket', id: `//${id}`, name: `recurso-${id}` },
    ...overrides,
  };
}

export function path(id: string, brokenBy: readonly string[] = []): AttackPath {
  return {
    id,
    title: `caminho ${id}`,
    severity: 'critica',
    impact: 'impacto',
    steps: [
      { kind: 'internet', label: 'internet', detail: 'qualquer pessoa' },
      { kind: 'bucket', label: 'recurso-a', detail: 'lê os arquivos' },
    ],
    brokenBy,
  };
}

export function scanOf(findings: readonly Finding[], attackPaths: readonly AttackPath[] = []): ScanResult {
  return {
    scanId: 'x',
    inventory: { provider: 'gcp', scope: `projects/${PROJECT}`, collectedAt: '2026-12-22T12:00:00.000Z', warnings: [] },
    findings,
    attackPaths,
  };
}

export const INTERVAL_MS = 15 * 60_000;

const NEW_STATE: WatchState = { startPending: true, restarted: false, late: [], lost: 0, pace: NO_PACE };

export type Round = ScanResult | Error;

/** Roda o vigia sobre um roteiro de varreduras. `reachable` diz, a cada aviso, se o celular recebeu. */
export async function watchScript(
  script: readonly Round[],
  reachable: (attempt: number) => boolean = () => true,
  known?: ScanResult,
  memory: Partial<Memory> = {},
) {
  const host = testHost();
  const upcoming = script.values();
  const attempts: Alert[] = [];
  const delivered: Alert[] = [];
  let out = '';
  let err = '';
  const saved: WatchState[] = [];
  const outcome = await watch(
    { intervalMs: INTERVAL_MS, rounds: script.length },
    {
      scan: () => {
        const { value } = upcoming.next();
        return value instanceof Error || value === undefined ? Promise.reject(value ?? new Error('fim')) : Promise.resolve(value);
      },
      alert: (alert) => {
        attempts.push(alert);
        const arrives = reachable(attempts.length);
        if (arrives) delivered.push(alert);
        return Promise.resolve(arrives);
      },
      now: host.now,
      sleep: host.sleep,
      stop: new AbortController().signal,
      memory: { load: () => Promise.resolve(known === undefined ? undefined : { ...NEW_STATE, scan: known, startPending: false }), save: (state) => Promise.resolve(void saved.push(state)), forget: () => Promise.resolve(), seal: (scan) => scan, ...memory },
      io: { out: (text) => (out += text), err: (text) => (err += text) },
    },
  );
  const titles = delivered.map((alert) => alert.title);
  return { titles, delivered, attempts, saved, ...outcome, waits: host.waits, lines: out.trimEnd().split('\n'), err };
}
