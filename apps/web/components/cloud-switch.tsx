'use client';

import type { CloudProvider } from '@sentinela/core/browser';
import { cloudOf } from '../lib/cloud';
import { useCloud } from './cloud-context';

const PROVIDERS: readonly CloudProvider[] = ['gcp', 'aws'];

/** Só na demonstração: um arquivo aberto é de uma nuvem só. */
export function CloudSwitch({ onSwitch }: { readonly onSwitch: () => void }) {
  const { provider: current } = useCloud();
  return (
    <div className="cloud-switch" role="group" aria-label="Nuvem da demonstração">
      {PROVIDERS.map((provider) => (
        <button key={provider} type="button" aria-pressed={provider === current} onClick={() => provider !== current && onSwitch()}>
          {cloudOf(provider).name}
        </button>
      ))}
    </div>
  );
}
