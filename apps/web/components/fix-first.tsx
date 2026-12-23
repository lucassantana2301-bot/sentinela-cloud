'use client';

import type { Ref } from 'react';
import type { PlanStep } from '../lib/plan';
import type { ScanView } from '../lib/view';
import { counted } from '../lib/view';
import { useCloud } from './cloud-context';
import { Icon } from './icons';
import type { PlanMarks } from './plan-item';
import { PlanItem } from './plan-item';
import './plan.css';

interface Props extends PlanMarks {
  readonly ref: Ref<HTMLElement>;
  readonly plan: readonly PlanStep[];
  /** Quantos achados há ao todo: o plano mostra só os de maior efeito. */
  readonly total: number;
  /** Como está hoje e como ficaria com o plano inteiro. */
  readonly before: ScanView;
  readonly withPlan: ScanView;
  /** Há papel de dono entre os achados, que o plano deixa para a pessoa decidir. */
  readonly hasOwners: boolean;
  readonly isApplied: boolean;
  readonly onApply: () => void;
  readonly onClear: () => void;
  readonly onInspect: (findingId: string) => void;
}

/** O plano: os consertos de maior efeito, com o motivo de cada um. */
export function FixFirst({ ref, plan, total, before, withPlan, hasOwners, isApplied, onApply, onClear, onInspect, ...marks }: Props) {
  const { target } = useCloud();
  const [first] = plan;
  if (first === undefined && !hasOwners) return null;
  return (
    <section ref={ref} className="fix-first" aria-labelledby="first-title">
      <h2 id="first-title">{first === undefined ? 'O que só você decide' : 'Corrija primeiro'}</h2>
      {first !== undefined && (
        <>
          {/* O mesmo botão nos dois casos: trocado por outro, o foco do teclado se perderia. */}
          <button type="button" className="button primary" onClick={isApplied ? onClear : onApply}>
            {isApplied ? 'Desfazer a simulação' : 'Simular o melhor plano'}
          </button>
          <ol>
            {plan.map((step) => (
              <li key={step.finding.id}>
                <PlanItem step={step} {...marks} />
              </li>
            ))}
          </ol>
          <p className="hint">{promise(plan.length, before, withPlan)} É uma estimativa: nada muda na nuvem, e a próxima varredura confirma.</p>
        </>
      )}
      <p className="next">
        {first !== undefined && (
          <button type="button" className="how" onClick={() => onInspect(first.finding.id)}>
            Ver como corrigir <Icon name="arrow" />
          </button>
        )}
        {total > plan.length && (
          <a className="how" href="#achados">
            Ver os {total} achados
          </a>
        )}
      </p>
      {hasOwners && (
        <p className="hint">Tirar o papel de dono (Owner) fica fora do plano. Quem deve mantê-lo é decisão sua: {target.toLowerCase()} não pode ficar sem ninguém.</p>
      )}
    </section>
  );
}

/** Com centenas de achados a nota fica presa no zero: aí o que o plano muda são os caminhos. */
function promise(fixes: number, before: ScanView, after: ScanView): string {
  if (before.score !== after.score) return `${counted(fixes, 'correção leva', 'correções levam')} a nota de ${before.score} para ${after.score}.`;
  const stuck = `A nota segue em ${after.score} até os achados tirarem menos de 100 pontos.`;
  if (before.openPaths === after.openPaths) return `${counted(fixes, 'correção ainda não muda', 'correções ainda não mudam')} a nota. ${stuck}`;
  return `${counted(fixes, 'correção baixa', 'correções baixam')} de ${before.openPaths} para ${after.openPaths} os caminhos abertos. ${stuck}`;
}
