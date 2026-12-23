import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { withPolicy } from '../scripts/csp.mjs';

const PAGE = '<!DOCTYPE html><html><head><style>a{}</style><script src="/a.js" async=""></script></head><body><script>let a = 1;</script></body></html>';
const policyOf = (html: string) => /<head><meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] ?? '';
const hash = (code: string) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`;

describe('política de segurança da página', () => {
  it('vem antes de tudo e só deixa rodar o que saiu do build', () => {
    const policy = policyOf(withPolicy(PAGE));
    expect(policy).toContain(`script-src 'self' ${hash('let a = 1;')};`);
    expect(policy).toContain(`style-src 'self' ${hash('a{}')};`);
    expect(policy.match(/unsafe-inline/g)).toHaveLength(1);
    expect(policy).not.toContain('unsafe-eval');
  });

  it('reconhece a etiqueta em qualquer forma que o navegador aceite', () => {
    const policy = policyOf(withPolicy('<html><head></head><body><SCRIPT>let b = 2;</SCRIPT ><script>let c = 3;</script\n></body></html>'));
    expect(policy).toContain(`script-src 'self' ${hash('let b = 2;')} ${hash('let c = 3;')};`);
  });

  it('não deixa a página falar com nenhum endereço', () => {
    expect(policyOf(withPolicy(PAGE))).toMatch(/^default-src 'none'.*connect-src 'none'.*form-action 'none'/);
  });

  it('recusa uma página em que não consegue entrar, em vez de publicar sem política', () => {
    expect(() => withPolicy('<p>oi</p>')).toThrow('sem <head>');
  });
});
