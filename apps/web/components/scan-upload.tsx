'use client';

import type { ScanResult } from '@sentinela/core/browser';
import type { ChangeEvent } from 'react';
import { useRef, useState } from 'react';
import { readScanFiles, ScanFileError } from '../lib/scan-file';

interface Props {
  readonly onLoad: (scans: readonly ScanResult[]) => void;
  /** Presente só quando há uma varredura própria aberta. */
  readonly onReset: (() => void) | undefined;
}

export function ScanUpload({ onLoad, onReset }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  async function open(event: ChangeEvent<HTMLInputElement>) {
    const field = event.currentTarget;
    const files = [...(field.files ?? [])];
    // Permite escolher o mesmo arquivo de novo depois de um erro.
    field.value = '';
    if (files.length === 0) return;
    try {
      onLoad(await readScanFiles(files));
      setError(null);
    } catch (cause) {
      setError(cause instanceof ScanFileError ? cause.message : 'Não foi possível ler o arquivo.');
    }
  }

  return (
    <div className="upload">
      <div className="upload-actions">
        {onReset !== undefined && (
          <button type="button" className="quiet" onClick={onReset}>
            Voltar à demonstração
          </button>
        )}
        <button type="button" onClick={() => input.current?.click()}>
          Abrir minha varredura
        </button>
        <input ref={input} type="file" accept=".json,application/json" multiple hidden aria-label="Arquivos de varredura" onChange={open} />
      </div>
      <p>O arquivo é lido só no seu navegador. Nada é enviado.</p>
      {error !== null && (
        <p role="alert" className="upload-error">
          {error}
        </p>
      )}
    </div>
  );
}
