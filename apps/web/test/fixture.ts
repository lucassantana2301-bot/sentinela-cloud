import type { AttackPath, Finding, RuleId, ScanResult, Severity } from '@sentinela/core/browser';
import { RULE_CATALOG } from '@sentinela/core/browser';

/** Achado mínimo de uma regra real do catálogo, com o nome do recurso como parte do ID. */
export function findingOf(ruleId: RuleId, name: string): Finding {
  const rule = RULE_CATALOG.find((r) => r.id === ruleId);
  if (rule === undefined) throw new Error(`regra fora do catálogo: ${ruleId}`);
  const { title, severity, nistControls, lgpdArticles, remediation } = rule;
  return {
    id: `${ruleId}/${name}`,
    ruleId,
    title,
    severity,
    resource: { provider: 'gcp', kind: 'project', id: `//teste/${name}`, name },
    detail: `Problema em ${name}.`,
    nistControls,
    lgpdArticles,
    remediation,
  };
}

export function pathOf(id: string, severity: Severity, brokenBy: readonly Finding[]): AttackPath {
  return {
    id,
    title: `Caminho ${id}`,
    severity,
    impact: 'Alguém de fora lê os dados.',
    steps: [
      { kind: 'internet', label: 'internet', detail: 'Qualquer pessoa.' },
      { kind: 'bucket', label: `alvo-${id}`, detail: 'Lê os arquivos.' },
    ],
    brokenBy: brokenBy.map((f) => f.id),
  };
}

export function scanOf(id: string, collectedAt: string, findings: readonly Finding[], attackPaths: readonly AttackPath[] = []): ScanResult {
  return {
    scanId: id,
    inventory: { provider: 'gcp', scope: 'projects/projeto-teste', collectedAt, warnings: [] },
    findings,
    attackPaths,
  };
}

/** Da internet ao projeto, passando por uma máquina. Corrigir só a identidade deixa o começo aberto: `start`. */
export function longPath(entrance: readonly Finding[], identity: readonly Finding[] = []): { readonly whole: AttackPath; readonly start: AttackPath } {
  const machine: AttackPath['steps'] = [
    { kind: 'internet', label: 'Internet', detail: 'Qualquer pessoa.' },
    { kind: 'firewall', label: 'libera-ssh', detail: 'Deixa entrar.' },
    { kind: 'instance', label: 'vm-site', detail: 'Tem IP público.' },
  ];
  const start: AttackPath = { id: 'ate-a-maquina', title: 'Até a máquina', severity: 'alta', impact: 'Vê o que está nela.', steps: machine, brokenBy: entrance.map((f) => f.id) };
  const steps: AttackPath['steps'] = [...machine, { kind: 'identity', label: 'robo@example.com', detail: 'Age com ela.' }, { kind: 'project', label: 'projeto-teste', detail: 'Controla tudo.' }];
  return { start, whole: { ...start, id: 'ate-o-projeto', title: 'Até o projeto', severity: 'critica', steps, brokenBy: [...entrance, ...identity].map((f) => f.id), shorter: start } };
}

/** Como a linha de comando grava o arquivo hoje. */
export const asFile = (scan: ScanResult) => ({ formatVersion: 2, ...scan });

/** Como a versão 1 gravava o arquivo: sem os caminhos de ataque. */
export const asVersion1 = ({ scanId, inventory, findings }: ScanResult) => ({ scanId, inventory, findings });
