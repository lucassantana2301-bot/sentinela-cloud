import type { Finding } from '@sentinela/core/browser';
import type { CSSProperties } from 'react';
import { breakable } from '../breakable';
import { useCloud } from '../cloud-context';
import { ArrowIcon, BreakIcon, CheckIcon, KindIcon } from './icons';
import { plainName } from './labels';
import type { PathView } from './path-state';

interface Props {
  readonly id: string;
  readonly view: PathView;
  readonly lively: boolean;
  readonly findings: ReadonlyMap<string, Finding>;
  readonly fixedIds: ReadonlySet<string>;
  readonly onInspect: (findingId: string) => void;
}

export function PathDetail({ id, view, lively, findings, fixedIds, onInspect }: Props) {
  const { path } = view;
  const [impact, ...consequences] = path.impact.split(/(?<=\.)\s+/);
  const resolve = (ids: readonly string[]) => ids.flatMap((findingId) => findings.get(findingId) ?? []);
  const fixes = resolve(path.brokenBy);
  const groups = (path.brokenByTogether ?? []).map(resolve).filter((group) => group.length > 0);
  const list = { fixedIds, onInspect };

  return (
    <div id={id} role="region" aria-label={path.title} className="am-detail">
      <p className="am-impact">
        <strong>{impact}</strong> {consequences.join(' ')}
      </p>
      <Steps view={view} lively={lively} />
      <div className="am-fixes">
        {fixes.length > 0 && <FixList title={fixes.length === 1 ? 'Corrigir isto interrompe o caminho' : 'Corrigir qualquer um destes interrompe o caminho'} findings={fixes} {...list} />}
        {groups.map((group) => (
          <FixList key={group.map((finding) => finding.id).join()} title={`${fixes.length === 0 ? 'Só' : 'Ou'} corrigindo todos estes, juntos`} findings={group} {...list} />
        ))}
        {fixes.length + groups.length === 0 && <p>Nenhum achado desta lista fecha este caminho sozinho. Ele depende de uma configuração que o scanner não cobra.</p>}
      </div>
    </div>
  );
}

interface FixListProps extends Pick<Props, 'fixedIds' | 'onInspect'> {
  readonly title: string;
  readonly findings: readonly Finding[];
}

function FixList({ title, findings, fixedIds, onInspect }: FixListProps) {
  return (
    <>
      <h4>{title}</h4>
      <ul>
        {findings.map((finding) => (
          <li key={finding.id}>
            <button type="button" className="am-fix" onClick={() => onInspect(finding.id)}>
              <span>
                {finding.title} <small>{breakable(finding.resource.name)}</small>{' '}
                {fixedIds.has(finding.id) && (
                  <em>
                    <CheckIcon /> Corrigido na simulação
                  </em>
                )}
              </span>
              <ArrowIcon />
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Em telas estreitas é o próprio mapa: o caminho escolhido, de cima para baixo. */
function Steps({ view: { path, cutAt, left }, lively }: Pick<Props, 'view' | 'lively'>) {
  const reached = left?.steps.at(-1);
  const { kindLabel } = useCloud();
  return (
    <ol className="am-chain" data-severity={path.severity} data-cut={cutAt !== null} data-lively={lively}>
      {path.steps.map((step, index) => (
        <li key={index} data-reached={cutAt === null || index <= cutAt} style={{ '--am-step': index } as CSSProperties}>
          <span className="am-badge">
            <KindIcon kind={step.kind} />
          </span>
          <div className="am-step">
            <p>
              {step.label !== kindLabel[step.kind] && <span>{kindLabel[step.kind]} </span>}
              <strong>{breakable(plainName(step))}</strong>
            </p>
            <p>{step.detail}</p>
            {plainName(step) !== step.label && <code>{breakable(step.label)}</code>}
          </div>
          {index === cutAt && (
            <p className="am-cut">
              <span className="am-break">
                <BreakIcon />
              </span>
              <span>
                <strong>Interrompido aqui.</strong> Na simulação, quem ataca não passa deste ponto.
                {reached !== undefined && ` Ainda chega a ${plainName(reached)}: falta corrigir a entrada.`}
              </span>
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}
