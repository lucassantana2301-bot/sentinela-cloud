import type { FirewallAllow, PortRange } from './model.js';

export interface NamedPort {
  readonly port: number;
  readonly label: string;
}

/** Portas de administração remota. */
export const ADMIN_PORTS: readonly NamedPort[] = [
  { port: 22, label: 'SSH (22)' },
  { port: 3389, label: 'RDP (3389)' },
  { port: 23, label: 'Telnet (23)' },
  { port: 445, label: 'SMB (445)' },
  { port: 2049, label: 'NFS (2049)' },
  { port: 2375, label: 'Docker sem senha (2375)' },
  { port: 5900, label: 'VNC (5900)' },
  { port: 5985, label: 'WinRM (5985)' },
  { port: 5986, label: 'WinRM (5986)' },
  { port: 10250, label: 'Kubernetes (10250)' },
];

/** Portas padrão dos bancos de dados mais usados. */
export const DATABASE_PORTS: readonly NamedPort[] = [
  { port: 3306, label: 'MySQL (3306)' },
  { port: 5432, label: 'PostgreSQL (5432)' },
  { port: 1433, label: 'SQL Server (1433)' },
  { port: 1521, label: 'Oracle (1521)' },
  { port: 27017, label: 'MongoDB (27017)' },
  { port: 6379, label: 'Redis (6379)' },
  { port: 9200, label: 'Elasticsearch (9200)' },
  { port: 11211, label: 'Memcached (11211)' },
  { port: 2379, label: 'etcd (2379)' },
];

const WEB_PORTS: readonly NamedPort[] = [
  { port: 80, label: 'HTTP (80)' },
  { port: 443, label: 'HTTPS (443)' },
];

const PORT_LABEL: ReadonlyMap<number, string> = new Map(
  [...ADMIN_PORTS, ...DATABASE_PORTS, ...WEB_PORTS].map(({ port, label }) => [port, label]),
);

const LAST_PORT = 65_535;
const EVERY_PORT: PortRange = { from: 0, to: LAST_PORT };

/** Acima disto, a regra libera "tudo": deixar algumas portas de fora não a torna restrita. */
const NEARLY_EVERY_PORT = 60_000;

/** Quantas portas cabem numa frase antes de virar "e mais N". */
const MAX_LISTED = 4;

/** A regra inteira libera todo o tráfego, mesmo que o escreva em pedaços. */
export function allowsEverything(allows: readonly FirewallAllow[]): boolean {
  return isNearlyEveryPort(tcpRanges(allows));
}

export function isNearlyEveryPort(ranges: readonly PortRange[]): boolean {
  return mergeRanges(ranges).reduce((sum, { from, to }) => sum + to - from + 1, 0) > NEARLY_EVERY_PORT;
}

function isEveryPort({ from, to }: PortRange): boolean {
  return from <= 1 && to >= LAST_PORT;
}

/** Portas TCP de uma lista de liberações ou de bloqueios. */
export function tcpRanges(traffic: readonly FirewallAllow[]): PortRange[] {
  return traffic.flatMap(({ protocol, ports }) => {
    const name = protocol.toLowerCase();
    if (name === 'all') return [EVERY_PORT];
    if (name !== 'tcp') return [];
    return ports === 'all' ? [EVERY_PORT] : ports;
  });
}

export function namedPortsIn(ranges: readonly PortRange[], named: readonly NamedPort[]): string[] {
  return named.filter(({ port }) => ranges.some(({ from, to }) => port >= from && port <= to)).map(({ label }) => label);
}

/** O que sobra das faixas abertas depois de tirar as fechadas. */
export function subtractRanges(open: readonly PortRange[], closed: readonly PortRange[]): PortRange[] {
  return closed.reduce<PortRange[]>(
    (left, cut) =>
      left.flatMap(({ from, to }) =>
        [
          { from, to: Math.min(to, cut.from - 1) },
          { from: Math.max(from, cut.to + 1), to },
        ].filter((piece) => piece.from <= piece.to),
      ),
    [...open],
  );
}

/** Em ordem, com as sobrepostas e as vizinhas unidas. */
export function mergeRanges(ranges: readonly PortRange[]): PortRange[] {
  const merged: PortRange[] = [];
  for (const range of [...ranges].sort((a, b) => a.from - b.from)) {
    const last = merged.at(-1);
    if (last !== undefined && range.from <= last.to + 1) merged[merged.length - 1] = { from: last.from, to: Math.max(last.to, range.to) };
    else merged.push(range);
  }
  return merged;
}

/** Ex.: "SSH (22), HTTPS (443) e portas 8000 a 8100". */
export function describePorts(ranges: readonly PortRange[]): string {
  if (ranges.some(isEveryPort)) return 'todas as portas';
  const names = ranges.map(({ from, to }) =>
    from === to ? (PORT_LABEL.get(from) ?? `porta ${from}`) : `portas ${from} a ${to}`,
  );
  const hidden = names.length - MAX_LISTED;
  return joinNames(hidden > 0 ? [...names.slice(0, MAX_LISTED), `mais ${hidden}`] : names);
}

const LIST = new Intl.ListFormat('pt-BR', { type: 'conjunction' });

export function joinNames(names: readonly string[]): string {
  return LIST.format(names);
}
