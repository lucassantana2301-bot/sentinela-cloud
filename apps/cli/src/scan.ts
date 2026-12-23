import { randomUUID } from 'node:crypto';
import type { Inventory, ScanResult } from '@sentinela/core';
import { evaluate, findAttackPaths } from '@sentinela/core';
import type { AwsClient } from '@sentinela/provider-aws';
import { collectAwsInventory, createAwsClient, createDemoAwsClient, isValidRegion } from '@sentinela/provider-aws';
import type { GcpClient } from '@sentinela/provider-gcp';
import { collectGcpInventory, createDemoClient, DEMO_PROJECT_ID, isValidProjectId } from '@sentinela/provider-gcp';
import type { Values } from './args.js';
import { UsageError } from './args.js';
import type { Host } from './host.js';

export interface Target {
  readonly demo: boolean;
  readonly projectId: string;
}

export function scanTarget({ demo = false, projeto }: Values): Target {
  if (demo && projeto !== undefined) throw new UsageError('Use --projeto ou --demo, não os dois.');
  const projectId = demo ? DEMO_PROJECT_ID : projeto;
  if (projectId === undefined) throw new UsageError('Informe --projeto ID ou --demo.');
  if (!isValidProjectId(projectId)) throw new UsageError('ID de projeto inválido. Use letras minúsculas, números e hífen, como aparece no console do Google Cloud.');
  return { demo, projectId };
}

/** Uma varredura avulsa, já com tudo o que muda de uma nuvem para a outra. */
export interface CloudTarget {
  readonly demo: boolean;
  readonly provider: Inventory['provider'];
  /** Completa "Confira a internet e o login …". */
  readonly login: string;
  /** Diz se uma varredura guardada pode ser deste alvo. Na AWS, só a consulta revela de que conta é a credencial. */
  readonly accepts: (scope: string) => boolean;
  readonly scan: (host: Host, signal: AbortSignal) => Promise<ScanResult>;
}

export function cloudTarget(values: Values): CloudTarget {
  if (values.aws === true) return awsTarget(values);
  const extra = (['perfil', 'regiao'] as const).find((name) => values[name] !== undefined);
  if (extra !== undefined) throw new UsageError(`--${extra} só vale junto com --aws.`);
  const { demo, projectId } = scanTarget(values);
  return {
    demo,
    provider: 'gcp',
    login: 'do Google Cloud',
    accepts: (scope) => scope === `projects/${projectId}`,
    scan: (host, signal) => scanProject(demo ? createDemoClient() : host.createClient(), projectId, host.now, signal),
  };
}

const MAX_PROFILE = 200;

function awsTarget({ demo = false, projeto, perfil, regiao }: Values): CloudTarget {
  if (projeto !== undefined) throw new UsageError('--projeto é do Google Cloud. Na AWS, a conta é a da credencial: use --perfil para trocar.');
  if (demo && (perfil !== undefined || regiao !== undefined)) throw new UsageError('Com --demo não há conta: tire --perfil e --regiao.');
  if (perfil !== undefined && (perfil.trim() === '' || perfil.length > MAX_PROFILE)) throw new UsageError('Nome de perfil inválido em --perfil.');
  const regions = regiao?.split(',').map((region) => region.trim()) ?? [];
  if (!regions.every(isValidRegion)) throw new UsageError('Região inválida em --regiao. Use o código, como sa-east-1. Para mais de uma, separe por vírgula.');
  const clientFor = ({ createAwsClient: create = connect }: Host): AwsClient => (demo ? createDemoAwsClient() : create(perfil));
  return {
    demo,
    provider: 'aws',
    login: 'da AWS',
    accepts: (scope) => scope.startsWith('accounts/'),
    scan: async (host, signal) => assess(await collectAwsInventory(clientFor(host), { regions, now: host.now, signal })),
  };
}

function connect(profile: string | undefined): AwsClient {
  return createAwsClient(profile === undefined ? {} : { profile });
}

export async function scanProject(client: GcpClient, projectId: string, now: () => Date, signal?: AbortSignal): Promise<ScanResult> {
  return assess(await collectGcpInventory(client, projectId, now, signal));
}

/** Aplica as regras a um inventário já lido. */
export function assess(inventory: Inventory): ScanResult {
  const { provider, scope, collectedAt, warnings, unread } = inventory;
  const findings = evaluate(inventory);
  return {
    scanId: randomUUID(),
    inventory: { provider, scope, collectedAt, warnings, ...(unread === undefined ? {} : { unread }) },
    findings,
    attackPaths: findAttackPaths(inventory, findings),
  };
}
