'use client';

import type { AnyRemediation, CommandStep, Finding } from '@sentinela/core/browser';
import { commandSteps } from '@sentinela/core/browser';
import { useId, useState } from 'react';
import { noticeOf } from '../lib/cloud';
import { readyFixAsText } from '../lib/finding-text';
import { fixFor } from '../lib/project';
import { projectName } from '../lib/view';
import { CopyButton } from './copy-button';
import { Icon } from './icons';
import './ready-fix.css';

const TOOLS = { cli: 'Linha de comando', terraform: 'Terraform' } as const;
type Tool = keyof typeof TOOLS;

interface Props {
  readonly finding: Finding;
  /** Projeto da varredura em tela, como "projects/minha-loja". */
  readonly scope: string;
}

/** O conserto do motor, fechado até a pessoa pedir. O texto só é montado ao abrir: a lista pode ter centenas de achados. */
export function ReadyFix({ finding, scope }: Props) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <details className="ready" onToggle={(event) => setIsOpen(event.currentTarget.open)}>
      <summary className="disclosure">
        <span>
          <strong>Conserto pronto</strong> comandos, risco e como desfazer
        </span>
      </summary>
      {isOpen && <Body finding={finding} scope={scope} />}
    </details>
  );
}

function Body({ finding, scope }: Props) {
  const [tool, setTool] = useState<Tool>('cli');
  const { fix, projectNumber } = fixFor(finding, scope);
  if (fix === undefined) return <p className="ready-body">Ainda não há comando pronto para este recurso. Siga o texto acima.</p>;
  return (
    <div className="ready-body">
      <p className="ready-notice">{noticeOf(fix)}</p>
      {projectNumber !== undefined && (
        <section className="ready-alarm">
          <h5>
            <Icon name="alert" /> Confira o projeto
          </h5>
          <p>
            O arquivo identifica este recurso pelo número do projeto, {projectNumber}. Os comandos usam {projectName(scope)}, o projeto desta tela. Antes de
            rodar, veja no Google Cloud se os dois são o mesmo.
          </p>
        </section>
      )}
      <Cautions fix={fix} />
      <div className="ready-tools" role="group" aria-label="Como você quer corrigir">
        {(Object.keys(TOOLS) as Tool[]).map((key) => (
          <button key={key} type="button" className="button" aria-pressed={tool === key} onClick={() => setTool(key)}>
            {TOOLS[key]}
          </button>
        ))}
      </div>
      {tool === 'cli' ? (
        <Steps steps={commandSteps(fix)} name="o passo" />
      ) : (
        <Snippet note={fix.terraform.note} code={fix.terraform.code.trimEnd()} copyName="Copiar o bloco do Terraform" />
      )}
      <section>
        <h5>Como conferir</h5>
        <Snippet note={fix.verify.expected} code={fix.verify.command} copyName="Copiar o comando que confere" />
      </section>
      <section>
        <h5>Como desfazer</h5>
        <p>{fix.undo.note}</p>
        <Steps steps={fix.undo.steps} name="o passo para desfazer" />
      </section>
      <CopyButton text={readyFixAsText(finding, fix)} label="Copiar tudo em texto" />
    </div>
  );
}

/** Vem antes dos comandos: às vezes o texto manda pular um passo. */
function Cautions({ fix: { ifCompromised, risk, cost, placeholders } }: { readonly fix: AnyRemediation }) {
  return (
    <>
      {ifCompromised !== undefined && (
        <section className="ready-alarm">
          <h5>
            <Icon name="alert" /> Se há sinal de invasão
          </h5>
          <p>{ifCompromised}</p>
        </section>
      )}
      <section>
        <h5>O que pode parar de funcionar</h5>
        <p>{risk}</p>
      </section>
      {cost !== undefined && (
        <section>
          <h5>Pode ter custo</h5>
          <p>{cost}</p>
        </section>
      )}
      {placeholders.length > 0 && (
        <section>
          <h5>Troque antes de usar</h5>
          <ul>
            {placeholders.map(({ marker, meaning }) => (
              <li key={marker}>
                <code>{marker}</code>: {meaning}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Steps({ steps, name }: { readonly steps: readonly CommandStep[]; readonly name: string }) {
  return (
    <ol className="ready-steps">
      {steps.map(({ note, command }, index) => (
        <li key={index}>
          <Snippet note={note} code={command} copyName={`Copiar ${name}${steps.length > 1 ? ` ${index + 1}` : ''}`} />
        </li>
      ))}
    </ol>
  );
}

function Snippet({ note, code, copyName }: { readonly note: string; readonly code: string; readonly copyName: string }) {
  const id = useId();
  return (
    <div className="snippet">
      <p id={id}>{note}</p>
      {/* Um comando comprido rola aqui dentro; quem usa teclado também precisa conseguir rolar. */}
      <pre tabIndex={0} role="group" aria-labelledby={id}>
        <code>{code}</code>
      </pre>
      <CopyButton text={code} label="Copiar" name={copyName} />
    </div>
  );
}
