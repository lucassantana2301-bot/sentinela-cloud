'use client';

import type { ChangeEvent, RefObject } from 'react';
import { useState } from 'react';
import type { PanelScan } from '../lib/scan-file';
import { readScanFiles, ScanFileError } from '../lib/scan-file';
import { isSameProject } from '../lib/use-scans';
import { cloudOf } from '../lib/cloud';
import { projectName } from '../lib/view';

interface Props {
  /** A paleta de comandos abre o mesmo seletor de arquivos. */
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly buttonRef: RefObject<HTMLButtonElement | null>;
  /** Varredura da pessoa que está em tela; nulo na demonstração. */
  readonly current: PanelScan | null;
  readonly onOpen: (scans: readonly PanelScan[]) => void;
}

interface Message {
  readonly text: string;
  /** Varreduras de outro projeto, à espera de a pessoa confirmar a troca. */
  readonly waiting?: readonly PanelScan[];
}

export function ScanUpload({ inputRef, buttonRef, current, onOpen }: Props) {
  const [message, setMessage] = useState<Message | null>(null);

  async function read(event: ChangeEvent<HTMLInputElement>) {
    const field = event.currentTarget;
    const files = [...(field.files ?? [])];
    // Permite escolher o mesmo arquivo de novo depois de um erro.
    field.value = '';
    if (files.length === 0) return;
    try {
      const scans = await readScanFiles(files);
      const [other] = scans;
      if (current !== null && other !== undefined && !isSameProject(current, other)) {
        const text = `É de ${cloudOf(other.inventory.provider).another}: ${projectName(other.inventory.scope)}. Se abrir, ${projectName(current.inventory.scope)} sai da tela.`;
        setMessage({ text, waiting: scans });
        return;
      }
      onOpen(scans);
      setMessage(null);
    } catch (cause) {
      setMessage({ text: cause instanceof ScanFileError ? cause.message : 'Não foi possível ler o arquivo.' });
    }
  }

  /** O aviso some com o botão que tinha o foco: ele volta para quem abriu. */
  function close() {
    setMessage(null);
    buttonRef.current?.focus();
  }

  return (
    <div className="upload">
      <button ref={buttonRef} type="button" className="button" onClick={() => inputRef.current?.click()}>
        Abrir<span> minha varredura</span>
      </button>
      <input ref={inputRef} type="file" accept=".json,application/json" multiple hidden aria-label="Arquivos de varredura" onChange={read} />
      {message !== null && (
        <div role="alert" className="upload-message">
          <p>{message.text}</p>
          {message.waiting !== undefined && (
            <button
              type="button"
              onClick={() => {
                onOpen(message.waiting ?? []);
                close();
              }}
            >
              Trocar
            </button>
          )}
          <button type="button" onClick={close}>
            Fechar
          </button>
        </div>
      )}
    </div>
  );
}
