/** Sem acento nem maiúscula: "maquina" encontra "Máquina". */
export function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Verdadeiro quando o texto tem todas as palavras da busca, em qualquer ordem. */
export function matches(text: string, query: string): boolean {
  return query.trim() === '' || matchesFolded(fold(text), query);
}

/** O mesmo, para quem busca muitas vezes no mesmo texto e já o guardou sem acento. */
export function matchesFolded(folded: string, query: string): boolean {
  return fold(query)
    .split(/\s+/)
    .every((word) => folded.includes(word));
}
