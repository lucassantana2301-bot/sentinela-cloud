import { z } from 'zod';
import { NotifyConfigError } from './errors.js';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

function isAcceptedServer(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  // Sem TLS, o aviso e o token viajam legíveis. Só não importa dentro da própria máquina.
  const encrypted = url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname));
  const extras = `${url.username}${url.password}${url.search}${url.hash}`;
  return encrypted && url.pathname === '/' && extras === '';
}

export const serverSchema = z
  .string()
  .refine(
    isAcceptedServer,
    'Use só o endereço, com https e sem caminho, ex.: https://ntfy.exemplo.com. http só vale para localhost e 127.0.0.1.',
  );

/** Um problema por campo basta para a pessoa corrigir. */
export function parseSettings<T>(schema: z.ZodType<T>, settings: unknown): T {
  const parsed = schema.safeParse(settings);
  if (parsed.success) return parsed.data;
  const firstByField = new Map<string, string>();
  for (const { path, message } of parsed.error.issues) {
    const field = String(path[0] ?? 'configuração');
    if (!firstByField.has(field)) firstByField.set(field, message);
  }
  throw new NotifyConfigError([...firstByField].map(([field, message]) => ({ field, message })));
}
