import { coversInternet, isIpRange } from './ranges.js';

/** O que protege um conserto pronto de um valor hostil: conferir o formato e citar. Serve a todos os provedores. */

export type Format = (value: string) => boolean;

export function format(maxLength: number, ...patterns: readonly string[]): Format {
  const pattern = new RegExp(`^(?:${patterns.join('|')})$`);
  return (value) => value.length <= maxLength && pattern.test(value);
}

/** Recusa a faixa que as regras chamariam de internet, e a maior que /8: abrir para quase todos não conserta nada. */
export function isRestrictedRange(value: string): boolean {
  const [, prefix] = /^\d{1,3}(?:\.\d{1,3}){3}\/(\d{1,2})$/.exec(value) ?? [];
  return Number(prefix) >= 8 && isIpRange(value) && !coversInternet([value]);
}

/** Um argumento de bash ou zsh. Entre aspas simples nada é interpretado, nem $, crase ou quebra de linha. */
export function quoteShell(value: string): string {
  return /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;
}

const HCL_ESCAPES: Readonly<Record<string, string>> = { '"': '\\"', '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t' };

/** Um texto de HCL. Além das aspas, neutraliza ${ e %{, que o Terraform executaria como modelo. */
export function quoteHcl(value: string): string {
  const escaped = value
    // eslint-disable-next-line no-control-regex -- HCL não aceita caractere de controle solto.
    .replace(/["\\\u0000-\u001f\u007f]/g, (c) => HCL_ESCAPES[c] ?? `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
    .replace(/[$%](?=\{)/g, '$&$&');
  return `"${escaped}"`;
}

/** Modelo de HCL em que todo valor interpolado sai citado. */
export function hcl(strings: TemplateStringsArray, ...values: readonly string[]): string {
  return strings.reduce((code, text, i) => code + quoteHcl(values[i - 1] ?? '') + text);
}
