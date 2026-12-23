import type { Severity } from './finding.js';

export const PATH_NODE_KINDS = ['internet', 'firewall', 'instance', 'identity', 'bucket', 'database', 'project'] as const;
export type PathNodeKind = (typeof PATH_NODE_KINDS)[number];

export interface PathStep {
  readonly kind: PathNodeKind;
  /** Nome curto do ponto, ex.: "vm-site". Igual em caminhos diferentes quando é o mesmo recurso. */
  readonly label: string;
  /** O que quem ataca consegue ao chegar aqui, em uma frase. */
  readonly detail: string;
  /** `resource.id` do ponto, quando ele é um recurso lido. A internet e a identidade não têm. */
  readonly resourceId?: string;
}

/**
 * Falhas que, encadeadas, levam da internet a algo valioso. É uma possibilidade
 * calculada pela configuração, não prova de invasão.
 */
export interface AttackPath {
  readonly id: string;
  readonly title: string;
  readonly severity: Severity;
  readonly impact: string;
  /** Do ponto de entrada ao alvo. Sempre dois ou mais. */
  readonly steps: readonly PathStep[];
  /** IDs dos achados que sustentam o caminho: corrigir qualquer um deles tira o alvo do alcance. Vazio quando nenhum basta. */
  readonly brokenBy: readonly string[];
  /** Grupos que só tiram o alvo do alcance juntos, como dois papéis amplos na mesma conta. */
  readonly brokenByTogether?: readonly (readonly string[])[];
  /**
   * O que sobra quando o alvo sai do alcance pela identidade: a internet ainda chega à máquina.
   * Tem o mesmo ID que a varredura seguinte dará. Ausente quando não sobra nada.
   */
  readonly shorter?: AttackPath;
}

/** O alvo do caminho continua ao alcance com estes achados corrigidos. Não diz nada do que sobra no meio dele. */
export function isTargetOpen({ brokenBy, brokenByTogether = [] }: AttackPath, fixedFindingIds: ReadonlySet<string>): boolean {
  const isFixed = (id: string): boolean => fixedFindingIds.has(id);
  return !brokenBy.some(isFixed) && !brokenByTogether.some((group) => group.length > 0 && group.every(isFixed));
}

/** O caminho como a próxima varredura o mostraria: inteiro, encurtado ou, se fechou de vez, indefinido. */
export function pathAfterFixes(path: AttackPath, fixedFindingIds: ReadonlySet<string>): AttackPath | undefined {
  if (isTargetOpen(path, fixedFindingIds)) return path;
  return path.shorter === undefined ? undefined : pathAfterFixes(path.shorter, fixedFindingIds);
}

/** Todos os caminhos depois das correções. Use para simular: a conta é a mesma de varrer de novo. */
export function pathsAfterFixes(paths: readonly AttackPath[], fixedFindingIds: ReadonlySet<string>): AttackPath[] {
  return paths.flatMap((path) => pathAfterFixes(path, fixedFindingIds) ?? []);
}
