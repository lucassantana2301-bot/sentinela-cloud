import type { AccessGrant, GrantPower } from './model.js';

/** Para inventário que não traz `power`: os dois papéis que o núcleo já conhecia. */
const POWER_BY_ROLE: ReadonlyMap<string, GrantPower> = new Map<string, GrantPower>([
  ['roles/iam.serviceAccountTokenCreator', 'impersonate'],
  ['roles/iam.serviceAccountUser', 'attach'],
]);

export function grantPower({ power, broadRole, role }: AccessGrant): GrantPower | undefined {
  return power ?? (broadRole ? 'full' : POWER_BY_ROLE.get(role));
}

const OWNER_ROLES: ReadonlySet<string> = new Set(['roles/owner', 'roles/admin']);

/** Item de `Finding.exposes` que diz quem é a pessoa dona: sobrevive onde o texto do achado não é guardado. */
export const OWNER_MARK = 'dono: ';

/** Dá o controle total, inclusive o de escolher quem entra. */
export function isOwnerRole(role: string): boolean {
  return OWNER_ROLES.has(role);
}

/** Na AWS, o acesso público já chega traduzido: "ler", "gravar" ou "administrar". */
export const READ_ACCESS = 'ler';
/** Só papéis prontos do provedor: num personalizado, o nome não garante nada. */
export const READ_ONLY_ROLE = /^roles\/.*(viewer|reader)$/i;
/** Deixa enviar arquivo novo, mas não ver, trocar nem apagar os que já existem. */
export const UPLOAD_ONLY_ROLE = 'roles/storage.objectCreator';
const WRITE_ROLE = /^roles\/storage\.(?:objectUser|objectAdmin|legacyBucketWriter|legacyObjectOwner)$/;
const ADMIN_ROLE = /^roles\/storage\.(?:admin|legacyBucketOwner)$/;

/**
 * O que o acesso público a um bucket deixa fazer, em itens que se somam: quem grava também lê. Assim, trocar por um
 * papel mais fraco, ou qualquer pessoa por qualquer conta Google, não parece piora.
 */
export function publicReach({ member, role }: { readonly member: string; readonly role: string }): string[] {
  const audiences = member === 'allUsers' ? ['allUsers', 'allAuthenticatedUsers'] : [member];
  return audiences.flatMap((audience) => actionsOf(role).map((action) => `${audience}: ${action}`));
}

function actionsOf(role: string): string[] {
  if (READ_ONLY_ROLE.test(role)) return ['ler'];
  if (role === UPLOAD_ONLY_ROLE) return ['gravar'];
  if (WRITE_ROLE.test(role)) return ['ler', 'gravar'];
  if (ADMIN_ROLE.test(role)) return ['ler', 'gravar', 'administrar'];
  return [role];
}
