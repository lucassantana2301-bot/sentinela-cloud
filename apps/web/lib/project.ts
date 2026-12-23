import type { AnyRemediation, Finding } from '@sentinela/core/browser';
import { awsRemediationForFinding, remediationForFinding } from '@sentinela/core/browser';
import { projectName } from './view';

/** A varredura só aceita o ID do projeto, que nunca é só número. O nome do recurso vem cru da API, que pode usar o número. */
const NUMBER = /^\d+$/;

/** O projeto escrito no ID do recurso. O motor lê o mesmo trecho para montar os comandos. */
const projectIn = (resourceId: string): string | undefined => /\/projects\/([^/]+)/.exec(resourceId)?.[1];

/** A conta escrita na ARN. A de um bucket não traz. */
const accountIn = (arn: string): string | undefined => /^arn:aws:[^:]*:[^:]*:(\d+):/.exec(arn)?.[1];

/** Conta criada no projeto leva o ID dele no endereço. As padrão do Google usam número ou outro domínio. */
const homeOf = (detail: string): string | undefined => /@([a-z0-9-]+)\.iam\.gserviceaccount\.com\b/.exec(detail)?.[1];

/**
 * O achado diz ser de um projeto diferente do que está na tela: o conserto mudaria coisas lá. Com o número no lugar
 * do ID não dá para comparar, e isso não prova nada: veja `fixFor`.
 */
export function isElsewhere({ resource: { id, kind, provider }, detail }: Finding, scope: string): boolean {
  if (provider === 'aws') {
    const account = accountIn(id);
    return account !== undefined && account !== projectName(scope);
  }
  const project = projectName(scope);
  const owners = [projectIn(id), kind === 'service-account-key' ? homeOf(detail) : undefined];
  return !NUMBER.test(project) && owners.some((owner) => owner !== undefined && !NUMBER.test(owner) && owner !== project);
}

export interface ReadyFixOf {
  readonly fix: AnyRemediation | undefined;
  /** Número do projeto que o arquivo traz no lugar do ID. A pessoa precisa conferir: o painel não tem como. */
  readonly projectNumber: string | undefined;
}

/** O conserto sempre no projeto que está na tela, mesmo quando o recurso só traz o número dele. */
export function fixFor(finding: Finding, scope: string): ReadyFixOf {
  if (finding.resource.provider === 'aws') return { fix: awsRemediationForFinding(finding), projectNumber: undefined };
  const project = projectIn(finding.resource.id);
  const isNumber = project !== undefined && NUMBER.test(project) && project !== projectName(scope);
  return {
    fix: remediationForFinding(finding, isNumber ? { project: projectName(scope) } : {}),
    projectNumber: isNumber ? project : undefined,
  };
}
