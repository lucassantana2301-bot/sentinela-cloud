import { useEffect, useState } from 'react';

const FEEDBACK_MS = 2500;

export type CopyStatus = 'idle' | 'copied' | 'failed';

export function useCopy(text: string): { readonly status: CopyStatus; readonly copy: () => void } {
  const [status, setStatus] = useState<CopyStatus>('idle');

  useEffect(() => {
    if (status === 'idle') return undefined;
    const timer = setTimeout(() => setStatus('idle'), FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [status]);

  async function write() {
    try {
      // Sem HTTPS, ou com a permissão negada, o navegador não oferece a área de transferência.
      await navigator.clipboard.writeText(text);
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
  }

  return { status, copy: () => void write() };
}
