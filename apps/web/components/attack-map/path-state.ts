import type { AttackPath, Finding, PathStep } from '@sentinela/core/browser';
import { isTargetOpen, pathAfterFixes } from '@sentinela/core/browser';

export interface PathView {
  readonly path: AttackPath;
  /** Trecho que a simulação interrompe (0 liga a entrada ao ponto seguinte); nulo com o alvo ainda ao alcance. */
  readonly cutAt: number | null;
  /** O que a próxima varredura mostraria no lugar deste caminho, quando só o alvo saiu do alcance. */
  readonly left: AttackPath | null;
  /** Enquanto a pessoa olha um achado em outra parte do painel: este caminho depende dele ou sai de foco. */
  readonly focus: 'active' | 'dimmed' | null;
}

/** O caminho como a simulação o deixa. */
export function stateOf(path: AttackPath, fixedIds: ReadonlySet<string>, findings: ReadonlyMap<string, Finding>): Omit<PathView, 'focus'> {
  if (isTargetOpen(path, fixedIds)) return { path, cutAt: null, left: null };
  const left = pathAfterFixes(path, fixedIds) ?? null;
  // Quem ataca ainda chega ao fim do que sobrou: a linha não pode parar antes dali.
  const reached = left === null ? 0 : left.steps.length - 1;
  return { path, cutAt: Math.max(reached, findCut(path, fixedIds, findings)), left };
}

/** Todos os achados de que o caminho depende, sozinhos ou juntos. */
export function dependsOn({ brokenBy, brokenByTogether = [] }: AttackPath, findingId: string): boolean {
  return brokenBy.includes(findingId) || brokenByTogether.some((group) => group.includes(findingId));
}

/** Arquivo antigo não traz o ID do ponto; resta o nome. */
const isAbout = ({ resource }: Finding, step: PathStep) =>
  step.resourceId === undefined ? resource.name === step.label && resource.kind === step.kind : step.resourceId === resource.id;

/**
 * O contrato diz quais correções interrompem o caminho, não onde. O lugar sai do recurso corrigido: a linha para
 * na chegada até ele. Num grupo que só resolve junto, é a última das correções que segura.
 */
function findCut(path: AttackPath, fixedIds: ReadonlySet<string>, findings: ReadonlyMap<string, Finding>): number {
  const cutOf = (id: string) => cutBy(path, findings.get(id));
  const alone = path.brokenBy.filter((id) => fixedIds.has(id)).map(cutOf);
  const together = (path.brokenByTogether ?? []).filter((group) => group.length > 0 && group.every((id) => fixedIds.has(id))).map((group) => Math.max(...group.map(cutOf)));
  return Math.min(path.steps.length - 2, ...alone, ...together);
}

function cutBy({ steps }: AttackPath, finding: Finding | undefined): number {
  const last = steps.length - 2;
  // Sem um ponto correspondente, a única certeza é que o alvo não é alcançado.
  if (finding === undefined) return last;
  // Este papel deixa agir por outra conta. Ele é dado no projeto, mas o que ele abre é a passagem de uma conta para a outra.
  if (finding.ruleId === 'SEN-IAM-005') {
    const other = steps.findLastIndex((step) => step.kind === 'identity');
    return steps[other - 1]?.kind === 'identity' ? other - 1 : last;
  }
  const at = steps.findIndex((step) => isAbout(finding, step));
  if (at < 1) return last;
  // Falha dentro da máquina não impede chegar nela, só sair dela.
  return finding.ruleId.startsWith('SEN-VM-') ? at : at - 1;
}
