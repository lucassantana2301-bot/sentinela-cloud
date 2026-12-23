import type { IpVersion } from './model.js';
import { IP_VERSIONS } from './model.js';

/** Endereços em sequência, como números. BigInt porque os do IPv6 não cabem em `number`. */
export interface AddressSpan {
  readonly from: bigint;
  readonly to: bigint;
}

const BITS: Readonly<Record<IpVersion, number>> = { ipv4: 32, ipv6: 128 };

/** Blocos que não são da internet: redes privadas, exemplos de documentação, multicast e reservados. */
const NOT_PUBLIC_IPV4 = [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24',
  '192.0.2.0/24', '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3',
];

const PUBLIC_SPACE: Readonly<Record<IpVersion, readonly AddressSpan[]>> = {
  ipv4: subtractSpans(spansOf(['0.0.0.0/0'], 'ipv4'), spansOf(NOT_PUBLIC_IPV4, 'ipv4')),
  // Todo endereço público do IPv6 está aqui.
  ipv6: spansOf(['2000::/3'], 'ipv6'),
};

/**
 * A partir de quantos endereços públicos somados uma origem conta como "a internet". O corte é uma escolha do
 * Sentinela: 16 milhões no IPv4, ou um /8 inteiro que seja quase todo público, e um /16 no IPv6. Exigir a internet inteira deixaria passar metade dela,
 * e comparar o texto da faixa deixaria passar a mesma coisa escrita em pedaços.
 */
const INTERNET_SIZE: Readonly<Record<IpVersion, bigint>> = { ipv4: 1n << 24n, ipv6: 1n << 112n };

const EIGHT = 1n << 24n;

/** Os /8 em que a maior parte é da internet. Em alguns, como 192.0.0.0/8, um pedaço reservado deixa a soma abaixo do corte. */
const PUBLIC_EIGHTS: readonly AddressSpan[] = Array.from({ length: 256 }, (_, i) => {
  const from = BigInt(i) * EIGHT;
  return { from, to: from + EIGHT - 1n };
}).filter((block) => publicSizeOf(block) * 2n > EIGHT);

function publicSizeOf(block: AddressSpan): bigint {
  return sizeOf(intersectSpans(PUBLIC_SPACE.ipv4, [block]));
}

/** Os /8 públicos que as faixas pegam inteiros, em uma ou em várias partes. */
export function wholeEights(ranges: readonly string[]): AddressSpan[] {
  const spans = spansOf(ranges, 'ipv4');
  return PUBLIC_EIGHTS.filter((block) => spans.some(({ from, to }) => from <= block.from && to >= block.to));
}

/** `left` é a parte pública que sobra das faixas; `eights`, os /8 que elas pegavam inteiros antes de qualquer bloqueio. */
export function isInternet(left: readonly AddressSpan[], version: IpVersion, eights: readonly AddressSpan[]): boolean {
  if (sizeOf(left) >= INTERNET_SIZE[version]) return true;
  // Vale para todo /8: um bloqueio que tire parte dele fecha a internet, como já fecharia 8.0.0.0/8.
  return version === 'ipv4' && eights.some((block) => sizeOf(intersectSpans(left, [block])) === publicSizeOf(block));
}

/** A parte pública das faixas, já sem repetição. */
export function publicSpans(ranges: readonly string[], version: IpVersion): AddressSpan[] {
  return intersectSpans(spansOf(ranges, version), PUBLIC_SPACE[version]);
}

export function coversInternet(ranges: readonly string[]): boolean {
  const eights = wholeEights(ranges);
  return IP_VERSIONS.some((version) => isInternet(publicSpans(ranges, version), version, eights));
}

const VERSION_NAME: Readonly<Record<IpVersion, string>> = { ipv4: 'IPv4', ipv6: 'IPv6' };

/** Quanto da internet as faixas pegam, em itens que não mudam a cada troca pequena: um item a mais é uma abertura maior. */
export function internetReach(ranges: readonly string[]): string[] {
  const eights = wholeEights(ranges);
  return IP_VERSIONS.flatMap((version) => {
    const spans = publicSpans(ranges, version);
    if (!isInternet(spans, version, eights)) return [];
    const isMost = sizeOf(spans) * 2n > sizeOf(PUBLIC_SPACE[version]);
    return [`internet por ${VERSION_NAME[version]}`, ...(isMost ? [`a maior parte da internet por ${VERSION_NAME[version]}`] : [])];
  });
}

export function isIpRange(value: string): boolean {
  return parseRange(value) !== undefined;
}

/** Em ordem, com as sobrepostas e as vizinhas unidas. */
export function spansOf(ranges: readonly string[], version: IpVersion): AddressSpan[] {
  const merged: AddressSpan[] = [];
  const parsed = ranges.flatMap((range) => parseRange(range) ?? []).filter((range) => range.version === version);
  for (const { from, to } of parsed.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0))) {
    const last = merged.at(-1);
    if (last !== undefined && from <= last.to + 1n) merged[merged.length - 1] = { from: last.from, to: to > last.to ? to : last.to };
    else merged.push({ from, to });
  }
  return merged;
}

export function subtractSpans(open: readonly AddressSpan[], closed: readonly AddressSpan[]): AddressSpan[] {
  return closed.reduce<AddressSpan[]>(
    (left, cut) =>
      left.flatMap(({ from, to }) =>
        [
          { from, to: to < cut.from ? to : cut.from - 1n },
          { from: from > cut.to ? from : cut.to + 1n, to },
        ].filter((piece) => piece.from <= piece.to),
      ),
    [...open],
  );
}

function intersectSpans(a: readonly AddressSpan[], b: readonly AddressSpan[]): AddressSpan[] {
  return a.flatMap((one) =>
    b
      .map((other) => ({ from: one.from > other.from ? one.from : other.from, to: one.to < other.to ? one.to : other.to }))
      .filter(({ from, to }) => from <= to),
  );
}

function sizeOf(spans: readonly AddressSpan[]): bigint {
  return spans.reduce((sum, { from, to }) => sum + to - from + 1n, 0n);
}

/** Aceita espaço em volta e endereço sozinho, que vale por um. */
function parseRange(value: string): (AddressSpan & { readonly version: IpVersion }) | undefined {
  const [, text = '', prefix] = /^([\da-f.:]+)(?:\/(\d{1,3}))?$/i.exec(value.trim()) ?? [];
  const version: IpVersion = text.includes(':') ? 'ipv6' : 'ipv4';
  const address = version === 'ipv6' ? parseIpv6(text) : parseIpv4(text);
  const bits = BITS[version];
  const length = prefix === undefined ? bits : Number(prefix);
  if (address === undefined || length > bits) return undefined;
  const size = 1n << BigInt(bits - length);
  const from = address - (address % size);
  return { version, from, to: from + size - 1n };
}

function parseIpv4(text: string): bigint | undefined {
  const octets = text.split('.');
  if (octets.length !== 4 || !octets.every((octet) => /^\d{1,3}$/.test(octet) && Number(octet) <= 255)) return undefined;
  return octets.reduce((sum, octet) => sum * 256n + BigInt(octet), 0n);
}

function parseIpv6(text: string): bigint | undefined {
  const halves = text.split('::');
  if (halves.length > 2) return undefined;
  const [head = [], tail = []] = halves.map((half) => (half === '' ? [] : half.split(':')));
  const missing = 8 - head.length - tail.length;
  // "::" representa pelo menos um grupo de zeros; sem ele, os oito precisam estar escritos.
  if (halves.length === 2 ? missing < 1 : missing !== 0) return undefined;
  const groups = [...head, ...Array.from({ length: missing }, () => '0'), ...tail];
  if (!groups.every((group) => /^[\da-f]{1,4}$/i.test(group))) return undefined;
  return groups.reduce((sum, group) => sum * 65_536n + BigInt(`0x${group}`), 0n);
}
