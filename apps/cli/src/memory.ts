import { createHmac, randomBytes, randomUUID, scryptSync } from 'node:crypto';
import type { Stats } from 'node:fs';
import { constants } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { chmod, mkdir, open, rename, rm, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import type { ScanResult } from '@sentinela/core';
import { OWNER_MARK, RULE_CATALOG, SEVERITIES } from '@sentinela/core';
import type { Alert } from '@sentinela/notify';
import { isUnrated, UNRATED_ACCESS } from '@sentinela/notify';
import { z } from 'zod';
import type { Channel } from './channels.js';
import { destinationOf } from './channels.js';
import type { Host } from './host.js';
import { unreadIn } from './known.js';
import type { Pace } from './pace.js';
import { scanSchema } from './scan-file.js';

type Digest = (text: string) => string;

/** Tudo o que o vigia precisa lembrar para continuar de onde parou. */
export interface WatchState {
  /** O que o celular já sabe. Ausente até a primeira varredura boa. */
  readonly scan?: ScanResult | undefined;
  /** O aviso de início ainda não chegou. */
  readonly startPending: boolean;
  /** Começou sem poder usar a memória que havia. */
  readonly restarted: boolean;
  /** Avisos que não chegaram, do mais antigo ao mais novo. */
  readonly late: readonly Alert[];
  /** Quantos passaram do limite de `late` e se perderam. */
  readonly lost: number;
  readonly pace: Pace;
  readonly stoppedToldAt?: number | undefined;
}

/**
 * O que o celular já sabe, para o vigia não repetir nem esquecer nada quando é religado.
 * Fica na pasta da pessoa, fora do repositório, que é público.
 */
export interface Memory {
  /** Onde fica, sem o nome do arquivo nem o do usuário do computador. */
  readonly folder: string;
  /** Troca o que identifica alguém por resumo. Só dá para comparar com a memória o que passou por aqui, depois de `load`. */
  readonly seal: (scan: ScanResult) => ScanResult;
  /** Ausente na primeira vez. Recusa com `UnusableMemoryError` o que não dá para aproveitar. */
  readonly load: () => Promise<WatchState | undefined>;
  /** Apaga o que está guardado: memória velha cala a falha que reabre. */
  readonly forget: () => Promise<void>;
  /** A varredura dentro do estado já deve ter passado por `seal`. */
  readonly save: (state: WatchState) => Promise<void>;
}

export class UnusableMemoryError extends Error {
  override readonly name = 'UnusableMemoryError';
}

const time = z.number().nonnegative();

const stateSchema = z.object({
  scan: scanSchema.optional(),
  startPending: z.boolean(),
  restarted: z.boolean(),
  late: z.array(z.object({ title: z.string().max(100), body: z.string().max(4_000), urgency: z.enum(['alta', 'normal']) })).max(20),
  lost: z.number().int().nonnegative(),
  pace: z.object({
    gaps: z.record(z.string(), time),
    trips: z.array(
      z.object({
        id: z.string(),
        ruleId: z.string().optional(),
        severity: z.enum(SEVERITIES),
        exposes: z.array(z.string()).optional(),
        returns: z.array(time),
        changedAt: time,
        toldAt: time.optional(),
      }),
    ),
  }),
  stoppedToldAt: time.optional(),
}) satisfies z.ZodType<WatchState>;

const memorySchema = stateSchema.extend({
  format: z.literal(2),
  salt: z.string().regex(/^[0-9a-f]{32}$/),
  scope: z.string(),
  rules: z.array(z.string()),
});

interface SavedState extends WatchState {
  readonly format: 2;
  readonly salt: string;
  readonly scope: string;
  readonly rules: readonly string[];
}

const RULES: readonly string[] = RULE_CATALOG.map(({ id }) => id).sort();
/** Folgado para milhares de achados. Um arquivo maior não é nosso. */
const MAX_BYTES = 64 * 1024 * 1024;
const WRITABLE_BY_OTHERS = 0o022;

/** Um arquivo por projeto e destino: trocar de tópico não pode herdar o silêncio do anterior. */
export function openMemory(channel: Channel, projectId: string, host: Host): Memory | undefined {
  const parent = stateFolder(host.env);
  if (parent === undefined) return undefined;
  const folder = join(parent, 'sentinela');
  const file = join(folder, `vigia-${fileKey([projectId, channel, ...destinationOf(channel, host)])}.json`);
  const scope = `projects/${projectId}`;
  // Um sal por arquivo: o mesmo e-mail não dá o mesmo resumo em dois lugares.
  let salt = randomBytes(16).toString('hex');
  return {
    folder: withoutHome(folder, host.env),
    seal: (scan) => sealed(scan, digestWith(salt)),
    load: async () => {
      const saved = await load(folder, file, scope);
      if (saved !== undefined) ({ salt } = saved);
      return saved;
    },
    forget: async () => {
      await assertOurs(folder);
      await rm(file, { force: true });
    },
    save: (state) => save(folder, file, { ...state, format: 2, salt, scope: digestWith(salt)(scope), rules: RULES }),
  };
}

/** Conta lenta de propósito: por um resumo comum, dava para achar por palpite um tópico escolhido pela pessoa. */
function fileKey(parts: readonly string[]): string {
  return scryptSync(JSON.stringify(parts), 'sentinela-vigia', 8, { N: 2 ** 14 }).toString('hex');
}

function stateFolder({ XDG_STATE_HOME: state = '', LOCALAPPDATA: local = '', HOME: home = '' }: Host['env']): string | undefined {
  if (isAbsolute(state)) return state;
  if (isAbsolute(local)) return local;
  return isAbsolute(home) ? join(home, '.local', 'state') : undefined;
}

/** O caminho completo mostraria o nome do usuário do computador num print de tela. */
function withoutHome(folder: string, { HOME: home = '' }: Host['env']): string {
  return isAbsolute(home) && home !== '/' && folder.startsWith(`${home}/`) ? `~${folder.slice(home.length)}` : folder;
}

async function load(folder: string, file: string, scope: string): Promise<SavedState | undefined> {
  const wasExposed = await secureFolder(folder);
  const text = await readChecked(file, wasExposed);
  if (text === undefined) return undefined;
  const parsed = memorySchema.safeParse(parseJson(text));
  if (!parsed.success || parsed.data.scope !== digestWith(parsed.data.salt)(scope)) throw new UnusableMemoryError('o arquivo está estragado');
  // Com regras a mais ou a menos, o que só a versão nova enxerga pareceria ter surgido agora.
  if (parsed.data.rules.join() !== RULES.join()) throw new UnusableMemoryError('ela é de outra versão do Sentinela');
  return parsed.data;
}

/** Fecha a pasta para os outros. Devolve se alguém podia ter mexido no que há nela. */
async function secureFolder(folder: string): Promise<boolean> {
  await assertOurs(folder);
  const info = await statOf(folder);
  if (info === undefined || process.getuid === undefined || (info.mode & 0o077) === 0) return false;
  await chmod(folder, 0o700);
  return isWritableByOthers(info);
}

async function assertOurs(folder: string): Promise<void> {
  const info = await statOf(folder);
  if (info !== undefined && process.getuid !== undefined && info.uid !== process.getuid()) {
    throw new UnusableMemoryError('a pasta é de outro usuário do computador');
  }
}

/** No Windows as permissões não aparecem aqui. */
function isWritableByOthers({ mode }: Stats): boolean {
  return process.getuid !== undefined && (mode & WRITABLE_BY_OTHERS) !== 0;
}

async function statOf(path: string): Promise<Stats | undefined> {
  try {
    return await stat(path);
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw new UnusableMemoryError('não consegui abrir a pasta ou o arquivo', { cause: error });
  }
}

/** Confere e lê o mesmo arquivo aberto: entre conferir pelo nome e ler pelo nome, alguém poderia trocá-lo. */
async function readChecked(file: string, wasExposed: boolean): Promise<string | undefined> {
  const handle = await openToRead(file);
  if (handle === undefined) return undefined;
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > MAX_BYTES) throw new UnusableMemoryError('o arquivo não é o que o vigia gravou');
    if (wasExposed || isWritableByOthers(info)) throw new UnusableMemoryError('outros usuários do computador podiam mudar o arquivo');
    return await handle.readFile('utf8');
  } catch (error) {
    if (error instanceof UnusableMemoryError) throw error;
    throw new UnusableMemoryError('não consegui ler o arquivo', { cause: error });
  } finally {
    await handle.close();
  }
}

/** Sem O_NONBLOCK, abrir um FIFO esperaria para sempre. */
async function openToRead(path: string): Promise<FileHandle | undefined> {
  try {
    return await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw new UnusableMemoryError('não consegui abrir a pasta ou o arquivo', { cause: error });
  }
}

const isMissing = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ENOENT';

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // O esquema recusa em seguida, com a mensagem certa.
    return undefined;
  }
}

/** Grava ao lado e troca de nome: uma queda no meio não deixa arquivo pela metade. */
async function save(folder: string, file: string, content: SavedState): Promise<void> {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await assertOurs(folder);
  const draft = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(draft, JSON.stringify(content), { flag: 'wx', mode: 0o600 });
    await rename(draft, file);
  } catch (error) {
    await rm(draft, { force: true });
    throw error;
  }
}

/**
 * Só o que a comparação usa, sem nada que se leia: e-mail, projeto, recurso e IP viram resumo com sal. O comparador
 * só pergunta se dois textos são iguais, então o resumo serve, desde que as duas pontas passem por aqui.
 *
 * Evita leitura a olho e busca por texto. Não resiste a quem abre o arquivo e testa palpites, porque o sal está
 * junto: o que protege de verdade é a permissão do arquivo.
 */
function sealed(scan: ScanResult, digest: Digest): ScanResult {
  const { scanId, inventory, findings, attackPaths } = scan;
  const { provider, scope, collectedAt, warnings } = inventory;
  return {
    scanId,
    inventory: {
      provider,
      scope: digest(scope),
      collectedAt,
      warnings: warnings.filter(isUnrated).map((warning) => `${UNRATED_ACCESS} ${digest(warning)}`),
      unread: unreadIn(scan).map((item) => ({ ...item, id: digest(item.id), name: digest(item.name) })),
    },
    findings: findings.map(({ id, ruleId, severity, resource, exposes }) => ({
      id: digest(id),
      ruleId,
      severity,
      resource: { provider: resource.provider, kind: resource.kind, id: digest(resource.id), name: '' },
      title: '',
      detail: '',
      remediation: '',
      nistControls: [],
      lgpdArticles: [],
      ...(exposes === undefined ? {} : { exposes: exposes.map((item) => sealedPart(item, digest)) }),
    })),
    attackPaths: attackPaths.map(({ id, severity, steps }) => ({
      id: digest(id),
      severity,
      title: '',
      impact: '',
      steps: steps.map(({ kind, label, resourceId }) => ({
        kind,
        label: digest(label),
        detail: '',
        ...(resourceId === undefined ? {} : { resourceId: digest(resourceId) }),
      })),
      brokenBy: [],
    })),
  };
}

/** A marca fica à vista: é por ela que o núcleo reconhece a pessoa dona nova. */
function sealedPart(item: string, digest: Digest): string {
  return item.startsWith(OWNER_MARK) ? `${OWNER_MARK}${digest(item.slice(OWNER_MARK.length))}` : digest(item);
}

/** O vazio tem sentido próprio, o de resposta sem nome, e continua vazio. */
function digestWith(salt: string): Digest {
  return (text) => (text === '' ? '' : createHmac('sha256', salt).update(text).digest('hex').slice(0, 32));
}
