import type { GrantPower } from '@sentinela/core';

/**
 * Papéis prontos do Google que dão, sozinhos, mais do que o nome diz. Só entra o que uma página oficial confirma;
 * todas foram consultadas em 22/12/2026, pelo resumo da busca.
 *
 * - Papéis básicos: https://docs.cloud.google.com/iam/docs/roles-overview
 * - Quem muda a política do projeto (resourcemanager.projects.setIamPolicy):
 *   https://docs.cloud.google.com/iam/docs/roles-permissions/resourcemanager
 * - Quem cria chave, gera token, muda a política de uma conta ou age como ela:
 *   https://docs.cloud.google.com/iam/docs/roles-permissions/iam,
 *   https://docs.cloud.google.com/iam/docs/service-account-permissions e
 *   https://docs.cloud.google.com/iam/docs/roles-permissions/earthengine
 */
const POWER: ReadonlyMap<string, GrantPower> = new Map<string, GrantPower>([
  ['roles/owner', 'full'],
  ['roles/editor', 'full'],
  ['roles/admin', 'full'],
  ['roles/writer', 'full'],
  ['roles/resourcemanager.projectIamAdmin', 'policy'],
  ['roles/resourcemanager.folderAdmin', 'policy'],
  ['roles/resourcemanager.organizationAdmin', 'policy'],
  ['roles/iam.securityAdmin', 'policy'],
  ['roles/iam.serviceAccountTokenCreator', 'impersonate'],
  ['roles/iam.workloadIdentityUser', 'impersonate'],
  ['roles/iam.serviceAccountAdmin', 'impersonate'],
  ['roles/iam.serviceAccountKeyAdmin', 'impersonate'],
  ['roles/iam.admin', 'impersonate'],
  ['roles/iam.editor', 'impersonate'],
  ['roles/assuredoss.admin', 'impersonate'],
  ['roles/securitycenter.admin', 'impersonate'],
  ['roles/earthengine.appsPublisher', 'impersonate'],
  // Pega a credencial das contas que rodam funções: https://docs.cloud.google.com/functions/docs/concepts/iam
  ['roles/cloudfunctions.serviceAgent', 'impersonate'],
  ['roles/iam.serviceAccountUser', 'attach'],
  ['roles/iam.devOps', 'attach'],
]);

/** Com o papel de usar uma conta de serviço, criam máquina com ela: https://docs.cloud.google.com/compute/docs/access/iam */
const CREATES_MACHINES: ReadonlySet<string> = new Set([
  'roles/compute.admin',
  'roles/compute.instanceAdmin',
  'roles/compute.instanceAdmin.v1',
]);

export function createsMachines(role: string): boolean {
  return CREATES_MACHINES.has(role);
}

/** Feito para uma conta interna do Google, que o próprio Google manda não dar a mais ninguém. */
export function isAgentRole(role: string): boolean {
  return /^roles\/.+\.\w*serviceAgent$/i.test(role);
}

export function powerOf(role: string): GrantPower | undefined {
  return POWER.get(role);
}

export function isBroad(power: GrantPower | undefined): boolean {
  return power === 'full' || power === 'policy';
}

const CUSTOM_ROLE = /^(?:projects|organizations)\/[^/]+\/roles\//;
/** Altera papéis personalizados: quem já tem um deles pode aumentar o próprio acesso. */
const ROLE_ADMIN = 'roles/iam.roleAdmin';

/** O que o papel permite depende de algo que a varredura não lê. */
export function isNotAnalyzed(role: string): boolean {
  return CUSTOM_ROLE.test(role) || role === ROLE_ADMIN;
}
