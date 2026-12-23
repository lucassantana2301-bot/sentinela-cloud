import { mkdir, open, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { ScanResult, Severity } from '@sentinela/core';
import { atOrAbove, SEVERITIES, SEVERITY_RANK, toNdjson } from '@sentinela/core';
import type { Notifier } from '@sentinela/notify';
import { asDemo, buildAlert, buildCatchUpAlert, buildFailedScanAlert } from '@sentinela/notify';
import type { Values } from '../args.js';
import { oneOf, UsageError } from '../args.js';
import type { Channel } from '../channels.js';
import { CHANNELS, createNotifier, deliverAlert } from '../channels.js';
import { withDeadline } from '../deadline.js';
import { EXIT } from '../exit.js';
import { codeOf } from '../failure.js';
import { AWS_NOTICE, formatReport } from '../format.js';
import type { Host, Io } from '../host.js';
import { unreadCount, unreadText } from '../known.js';
import type { CloudTarget } from '../scan.js';
import { cloudTarget } from '../scan.js';
import type { PreviousScan } from '../scan-file.js';
import { FORMAT_VERSION, notTheSame, readPreviousScan } from '../scan-file.js';
import { clean, escapeUnsafe } from '../terminal.js';

const FORMATS = ['texto', 'json', 'ndjson'] as const;
type Format = (typeof FORMATS)[number];

interface ScanOptions extends CloudTarget {
  readonly format: Format;
  readonly output: string | undefined;
  readonly failOn: Severity | undefined;
  readonly channel: Channel | undefined;
  readonly previous: string | undefined;
}

export async function scanCommand(values: Values, io: Io, host: Host): Promise<number> {
  const options = scanOptions(values);
  // Canal e arquivo anterior são conferidos antes da varredura: descobrir o erro depois custaria o aviso.
  const notifier = options.channel === undefined ? undefined : createNotifier(options.channel, host);
  const previous = options.previous === undefined ? undefined : await orTellFailure(readPreviousScan(options.previous, options, host.now()), options, notifier, io);
  if (notifier !== undefined && options.output !== undefined && options.format !== 'json') {
    io.err('Este arquivo não serve para --anterior. Para comparar depois, grave com --formato json.\n');
  }

  if (previous?.isOld === true) {
    io.err('O arquivo de --anterior é da versão 1, que verificava menos coisas: não dá para saber o que é novo.\n');
    io.err('Desta vez, o aviso conta tudo o que está aberto. Na próxima, use a varredura de hoje.\n');
  }

  if (previous?.alertUndelivered === true) {
    io.err('O aviso da varredura anterior não chegou. Desta vez, o aviso conta tudo o que está aberto.\n');
  }

  const result = await orTellFailure(withDeadline((signal) => options.scan(host, signal), host, options.login), options, notifier, io);
  if (previous !== undefined && previous.scan.inventory.scope !== result.inventory.scope) {
    // Só na AWS chega aqui: antes da consulta não se sabe de que conta é a credencial.
    await orTellFailure(Promise.reject(notTheSame(options.previous ?? '', true)), options, notifier, io);
  }
  // Em texto, o aviso já vai no relatório.
  if (options.provider === 'aws' && options.format !== 'texto') io.err(`${AWS_NOTICE}\n`);
  for (const warning of result.inventory.warnings) io.err(`Aviso: ${clean(warning)}\n`);
  const unread = unreadCount(result);
  if (unread > 0) io.err(`Varredura incompleta: ${unreadText(unread)}.\n`);

  // O aviso vai antes: o arquivo leva a marca de que ele não chegou, e uma gravação que falha não o impede.
  const delivered = notifier === undefined || (await alertAbout(previous, result, options.demo, notifier, io));
  await deliverReport(result, delivered, options, io);
  if (!delivered) {
    io.err(nextTime(options));
    return EXIT.undelivered;
  }
  return options.failOn !== undefined && fails(result, options.failOn) ? EXIT.findings : EXIT.ok;
}

/** Sem isto, comparar amanhã com a varredura de hoje daria "nada mudou". */
function nextTime({ format, output, previous }: ScanOptions): string {
  if (format === 'json') {
    const file = output === undefined ? 'O arquivo' : clean(output);
    return `${file} leva a marca de aviso não entregue: usado em --anterior, ele faz o próximo aviso contar tudo o que está aberto.\n`;
  }
  const advice = previous === undefined ? 'rode sem --anterior' : 'use em --anterior o mesmo arquivo que você usou agora';
  return `Na próxima vez, ${advice}: senão, esta mudança nunca será avisada.\n`;
}

/** O que não foi lido também reprova: não dá para dizer que está em ordem. */
function fails(result: ScanResult, level: Severity): boolean {
  return (
    atOrAbove(result.findings, level).length > 0 ||
    result.attackPaths.some(({ severity }) => SEVERITY_RANK[severity] >= SEVERITY_RANK[level]) ||
    unreadCount(result) > 0
  );
}

/** Varredura agendada que falha sem ninguém ver pareceria tudo em ordem: o celular fica sabendo, sem o motivo. */
async function orTellFailure<T>(work: Promise<T>, { demo }: ScanOptions, notifier: Notifier | undefined, io: Io): Promise<T> {
  try {
    return await work;
  } catch (error) {
    const alert = buildFailedScanAlert();
    if (notifier !== undefined && (await deliverAlert(notifier, demo ? asDemo(alert) : alert, io))) {
      io.err(`Aviso da falha enviado por ${notifier.name}.\n`);
    }
    throw error;
  }
}

function scanOptions(values: Values): ScanOptions {
  const { formato = 'texto', saida, avisar, anterior } = values;
  const failOn = values['falhar-em'];
  if (anterior !== undefined && avisar === undefined) throw new UsageError('--anterior só vale junto com --avisar.');
  return {
    ...cloudTarget(values),
    format: oneOf(formato, FORMATS, '--formato'),
    output: saida,
    failOn: failOn === undefined ? undefined : oneOf(failOn, SEVERITIES, '--falhar-em'),
    channel: avisar === undefined ? undefined : oneOf(avisar, CHANNELS, '--avisar'),
    previous: anterior,
  };
}

async function alertAbout(
  previous: PreviousScan | undefined,
  current: ScanResult,
  demo: boolean,
  notifier: Notifier,
  io: Io,
): Promise<boolean> {
  const known = previous?.isOld === true ? undefined : previous?.scan;
  const alert = previous?.alertUndelivered === true ? buildCatchUpAlert(current) : buildAlert(known, current);
  if (alert === null) {
    const reason = known === undefined ? 'nada grave aberto' : 'nada grave mudou';
    io.err(`Nenhum aviso enviado: ${reason}${unreadCount(current) === 0 ? '' : ' no que foi lido'}.\n`);
    return true;
  }
  const delivered = await deliverAlert(notifier, demo ? asDemo(alert) : alert, io);
  if (delivered) io.err(`Aviso enviado por ${notifier.name}.\n`);
  return delivered;
}

async function deliverReport(result: ScanResult, delivered: boolean, { format, output }: ScanOptions, io: Io): Promise<void> {
  const content = render(result, delivered, format);
  if (output === undefined) {
    io.out(content);
    return;
  }
  const file = clean(output);
  // A pasta que falta nasce fechada: o relatório mostra por onde atacar. A que já existe fica como está.
  await mkdir(dirname(output), { recursive: true, mode: 0o700 }).catch((error: unknown) => {
    throw new Error(`Não consegui criar a pasta de ${file} (${codeOf(error)}). Escolha outro lugar.`, { cause: error });
  });
  // "wx" recusa sobrescrever: evita perder um relatório e garante a permissão 0600.
  const handle = await open(output, 'wx', 0o600).catch((error: unknown) => {
    throw notSaved(file, error);
  });
  try {
    // Fecha antes de apagar: o Windows não remove arquivo aberto.
    await handle.writeFile(content).finally(() => handle.close());
  } catch (error) {
    // Só chega aqui o arquivo que acabou de nascer. Pela metade, ele barraria a próxima gravação e enganaria a comparação.
    await rm(output, { force: true }).catch(() => {
      io.err(`O arquivo ${file} ficou pela metade. Apague antes de tentar de novo.\n`);
    });
    throw notSaved(file, error);
  }
  io.err(`${result.findings.length} achado(s) gravados em ${file}\n`);
}

function notSaved(file: string, cause: unknown): Error {
  const code = codeOf(cause);
  const reason = code === 'EEXIST' ? 'já existe. Escolha outro nome.' : `não pôde ser gravado (${code}). Confira a pasta e o espaço em disco.`;
  return new Error(`O arquivo ${file} ${reason}`, { cause });
}

function render(result: ScanResult, delivered: boolean, format: Format): string {
  switch (format) {
    case 'texto':
      return formatReport(result);
    case 'json':
      return escapeUnsafe(
        `${JSON.stringify({ formatVersion: FORMAT_VERSION, ...(delivered ? {} : { alertUndelivered: true }), ...result }, null, 2)}\n`,
      );
    case 'ndjson':
      return escapeUnsafe(toNdjson(result));
  }
}
