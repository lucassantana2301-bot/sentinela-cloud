import type { AttackPath, Inventory } from '@sentinela/core';
import { atOrAbove, evaluate, findAttackPaths, securityScore } from '@sentinela/core';

/** Põe uma peça da loja (uma máquina, um acesso) no inventário. */
type Piece = (inventory: Inventory) => Inventory;

/**
 * Sequência inventada para o vigia: tudo em ordem, um erro, nada de novo, os erros que juntos
 * formam um caminho de ataque e o conserto. Parte da loja de demonstração e deixa as regras
 * dizerem o que é erro, sem citar nome nem quantidade, porque a loja muda.
 */
export function demoRounds(shop: Inventory): Inventory[] {
  const { calm, mistakes } = splitMistakes(shop);
  const slip = worstAlone(calm, mistakes);
  const chain = worstChain(calm, mistakes);
  const afterSlip = build(calm, slip);
  return [calm, afterSlip, afterSlip, build(calm, [...new Set([...slip, ...chain])]), calm];
}

/** Remonta a loja peça por peça e separa as que, somadas às anteriores, criam algo grave. */
function splitMistakes(shop: Inventory): { readonly calm: Inventory; readonly mistakes: readonly Piece[] } {
  const mistakes: Piece[] = [];
  let calm = emptied(shop);
  for (const add of pieces(shop)) {
    const next = add(calm);
    if (hasSerious(next) || pathsOf(next).length > 0) mistakes.push(add);
    else calm = next;
  }
  return { calm, mistakes };
}

/** O erro que mais derruba a pontuação sozinho, de preferência sem abrir caminho: o caminho é o passo seguinte. */
function worstAlone(calm: Inventory, mistakes: readonly Piece[]): Piece[] {
  const quiet = mistakes.filter((mistake) => pathsOf(mistake(calm)).length === 0);
  const candidates = quiet.length > 0 ? quiet : mistakes;
  const score = (mistake: Piece): number => securityScore(evaluate(mistake(calm)));
  return [...candidates].sort((a, b) => score(a) - score(b)).slice(0, 1);
}

/** Só os erros que formam o pior caminho de ataque da loja. Se ela não tiver nenhum, todos os erros. */
function worstChain(calm: Inventory, mistakes: readonly Piece[]): readonly Piece[] {
  // O núcleo põe primeiro o mais grave e, entre iguais, o que tem mais etapas.
  const [worst] = pathsOf(build(calm, mistakes));
  if (worst === undefined) return mistakes;
  return mistakes.reduce((kept, mistake) => {
    const without = kept.filter((other) => other !== mistake);
    return pathsOf(build(calm, without)).some(({ id }) => id === worst.id) ? without : kept;
  }, mistakes);
}

function build(calm: Inventory, extra: readonly Piece[]): Inventory {
  return extra.reduce((inventory, add) => add(inventory), calm);
}

function hasSerious(inventory: Inventory): boolean {
  // Uma falha média já pode ser a peça que falta para um caminho.
  return atOrAbove(evaluate(inventory), 'media').length > 0;
}

function pathsOf(inventory: Inventory): AttackPath[] {
  return findAttackPaths(inventory, evaluate(inventory));
}

function emptied(shop: Inventory): Inventory {
  return {
    ...shop,
    grants: [],
    instances: [],
    firewallRules: [],
    buckets: [],
    databases: [],
    serviceAccountKeys: [],
    auditLogging: [],
  };
}

function pieces(shop: Inventory): Piece[] {
  return [
    ...shop.auditLogging.map((item): Piece => (now) => ({ ...now, auditLogging: [...now.auditLogging, item] })),
    ...shop.grants.map((item): Piece => (now) => ({ ...now, grants: [...now.grants, item] })),
    ...shop.instances.map((item): Piece => (now) => ({ ...now, instances: [...now.instances, item] })),
    ...shop.firewallRules.map((item): Piece => (now) => ({ ...now, firewallRules: [...now.firewallRules, item] })),
    ...shop.buckets.map((item): Piece => (now) => ({ ...now, buckets: [...now.buckets, item] })),
    ...shop.databases.map((item): Piece => (now) => ({ ...now, databases: [...now.databases, item] })),
    ...shop.serviceAccountKeys.map((item): Piece => (now) => ({ ...now, serviceAccountKeys: [...now.serviceAccountKeys, item] })),
  ];
}
