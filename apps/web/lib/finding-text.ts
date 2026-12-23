import type { AnyRemediation, CommandStep, Finding } from '@sentinela/core/browser';
import { CATEGORY_LABEL, commandSteps, LEVEL_LABEL, SEVERITY_LABEL } from '@sentinela/core/browser';
import { noticeOf } from './cloud';
import { areaInfo } from './rules';

export function resourceLabel({ resource }: Finding): string {
  return resource.location === undefined ? resource.name : `${resource.name} (${resource.location})`;
}

/** Ex.: "Rede, básico". */
export function areaOf({ ruleId }: Pick<Finding, 'ruleId'>): string {
  const rule = areaInfo(ruleId);
  return rule === undefined ? 'Regra fora do catálogo' : `${CATEGORY_LABEL[rule.category]}, ${LEVEL_LABEL[rule.level].toLowerCase()}`;
}

export function references({ ruleId, nistControls, lgpdArticles }: Finding): string {
  return [
    ruleId,
    nistControls.length > 0 && `NIST ${nistControls.join(', ')}`,
    lgpdArticles.length > 0 && `LGPD ${lgpdArticles.join(', ')}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Texto pronto para colar num chamado ou numa conversa. */
export function fixAsText(finding: Finding): string {
  return [
    `[${SEVERITY_LABEL[finding.severity]}] ${finding.title}`,
    `Recurso: ${resourceLabel(finding)}`,
    `Problema: ${finding.detail}`,
    `Como corrigir: ${finding.remediation}`,
    `Referência: ${references(finding)}`,
  ].join('\n');
}

/** Tudo o que não é comando vira comentário, linha por linha: quem colar o texto inteiro no terminal só roda os comandos. */
const comment = (text: string): string => text.split(/\r\n|[\n\r\v\f\u0085\u2028\u2029]/).map((line) => `# ${line}`.trimEnd()).join('\n');

/**
 * O nome do recurso vem do arquivo. No zsh, que por padrão não aceita comentário digitado, "x; comando" rodaria mesmo
 * depois do "#". Nome de verdade no Google Cloud não tem estes sinais; na AWS, o de uma máquina pode ter.
 */
const harmless = (text: string): string => text.replace(/[^\p{L}\p{N} ._@:/,+-]/gu, '_');

/** O conserto inteiro, na ordem da tela: o que pode dar errado vem antes do primeiro comando. */
export function readyFixAsText({ title, resource }: Finding, fix: AnyRemediation): string {
  const { ifCompromised, risk, cost, placeholders, terraform, verify, undo } = fix;
  const commands = (steps: readonly CommandStep[]) => steps.map(({ note, command }, i) => `${comment(`${i + 1}. ${note}`)}\n${command}`);
  return [
    comment(`${title}\nRecurso: ${harmless(resource.name)}${resource.location === undefined ? '' : `, em ${harmless(resource.location)}`}`),
    comment(noticeOf(fix)),
    ifCompromised !== undefined && comment(`SE HÁ SINAL DE INVASÃO\n${ifCompromised}`),
    comment(`O QUE PODE PARAR DE FUNCIONAR\n${risk}`),
    cost !== undefined && comment(`PODE TER CUSTO\n${cost}`),
    placeholders.length > 0 && comment(`TROQUE ANTES DE USAR\n${placeholders.map(({ marker, meaning }) => `${marker}: ${meaning}`).join('\n')}`),
    comment('LINHA DE COMANDO'),
    ...commands(commandSteps(fix)),
    comment(`OU PELO TERRAFORM (tire o # do começo de cada linha do bloco)\n${terraform.note}\n${terraform.code.trimEnd()}`),
    `${comment(`COMO CONFERIR\n${verify.expected}`)}\n${verify.command}`,
    comment(`COMO DESFAZER, SÓ SE PRECISAR (tire o # do comando)\n${undo.note}`),
    comment(commands(undo.steps).join('\n').replace(/^# /gm, '')),
  ]
    .filter((part) => part !== false)
    .join('\n\n');
}
