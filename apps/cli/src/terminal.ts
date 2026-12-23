import type { Io } from './host.js';

/** Caracteres de controle e os invisíveis, como o que inverte a ordem do texto. A quebra de linha fica de fora. */
const UNSAFE = /[^\P{Cc}\n]|[\p{Cf}\u2028\u2029]/gu;

/** Nomes vêm da nuvem verificada: remove o que alteraria o terminal, inclusive a quebra que forjaria uma linha. */
export function clean(value: string): string {
  return value.replace(UNSAFE, '').replaceAll('\n', '');
}

/** Última barreira: nada chega à tela com caractere de controle, venha de onde vier. */
export function safeIo({ out, err }: Io): Io {
  return {
    out: (text) => { out(text.replace(UNSAFE, '')); },
    err: (text) => { err(text.replace(UNSAFE, '')); },
  };
}

/** No JSON, o caractere vira \uXXXX: o valor continua o mesmo para quem lê o arquivo. */
export function escapeUnsafe(json: string): string {
  return json.replace(UNSAFE, (character) =>
    Array.from({ length: character.length }, (_, i) => `\\u${character.charCodeAt(i).toString(16).padStart(4, '0')}`).join(''),
  );
}

/** Mensagem de erro pode trazer texto de fora: só a primeira linha começa na margem, onde fica o que é nosso. */
export function indentRest(message: string): string {
  return message.trimEnd().replaceAll('\n', '\n  ');
}
