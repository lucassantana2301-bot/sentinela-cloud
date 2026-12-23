import { randomInt } from 'node:crypto';

/** Mesma regra do servidor ntfy. */
const TOPIC = /^[-_A-Za-z0-9]{1,64}$/;

const MIN_LENGTH = 16;
const MIN_DISTINCT = 8;

/** Os primeiros palpites de quem conhece a ferramenta: não contam como segredo. */
const GUESSES = /sentinela|cloud|nuvem|alertas?|avisos?|seguranca|projeto|topico|ntfy|teste|demo|[-_]/g;

/** Sem vogais, para não formar palavra, e sem "l", que no celular parece "1". */
const LETTERS = 'bcdfghjkmnpqrstvwxyz';
const GROUPS = 4;
const GROUP_SIZE = 5;

export function isValidTopic(topic: string): boolean {
  return TOPIC.test(topic);
}

export function isWeakTopic(topic: string): boolean {
  const secret = topic.toLowerCase().replace(GUESSES, '');
  return topic.length < MIN_LENGTH || new Set(secret).size < MIN_DISTINCT;
}

/** São 20 letras sorteadas (uns 86 bits), em grupos de cinco para digitar no celular. */
export function randomTopic(): string {
  let topic: string;
  do {
    topic = ['sentinela', ...Array.from({ length: GROUPS }, randomGroup)].join('-');
  } while (isWeakTopic(topic));
  return topic;
}

function randomGroup(): string {
  return Array.from({ length: GROUP_SIZE }, () => LETTERS.charAt(randomInt(LETTERS.length))).join('');
}
