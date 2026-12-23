import type { PathNodeKind } from '@sentinela/core/browser';

/** A conta que toda máquina recebe quando ninguém escolhe outra. */
const DEFAULT_ACCOUNT = /^\d+-compute@developer\.gserviceaccount\.com$/;

/** Nome para quem não é da área. Só troca o endereço que é igual em todo projeto; os outros foram escolhidos por alguém. */
export function plainName({ kind, label }: { readonly kind: PathNodeKind; readonly label: string }): string {
  return kind === 'identity' && DEFAULT_ACCOUNT.test(label) ? 'Conta padrão da máquina' : label;
}

/** Letras que cabem numa linha do menor cartão. */
const LINE = 13;
/** Letras do fim que continuam visíveis quando o nome só tem uma linha. */
const TAIL = 7;

/**
 * Divide o nome em duas partes, cada uma com as suas reticências. Quase sempre é o fim ("-fotos", "-backups")
 * que diferencia um recurso do outro, e cortar só ali deixaria vários cartões com o mesmo nome.
 * Numa conta de serviço, o que vem depois do @ é só o endereço do provedor e pode sumir.
 */
export function splitName(name: string, compact: boolean): readonly [string, string] {
  if (name.length <= LINE) return [name, ''];
  const own = name.includes('@') ? name.indexOf('@') : name.length;
  const breaks = [...name.slice(0, own).matchAll(/[-_./\s]/g)].map((match) => match.index + 1);
  if (compact) {
    if (own < name.length) return [name, ''];
    const end = breaks.at(-1) ?? 0;
    const at = own - end <= TAIL + 2 && end < own ? end : own - TAIL;
    return [name.slice(0, at), name.slice(at)];
  }
  if (own <= LINE) return [name.slice(0, own), name.slice(own)];
  const longest = (at: number) => Math.max(LINE, at, own - at);
  const best = breaks.reduce((a, b) => (longest(b) <= longest(a) ? b : a), 0);
  return best === 0 ? [name, ''] : [name.slice(0, best), name.slice(best)];
}
