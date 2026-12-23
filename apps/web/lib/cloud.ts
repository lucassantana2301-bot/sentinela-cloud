import type { AnyRemediation, CloudProvider, PathNodeKind, RuleInfo } from '@sentinela/core/browser';
import { AWS_REMEDIATION_NOTICE, catalogFor, REMEDIATION_NOTICE } from '@sentinela/core/browser';

/** Tudo o que o painel diz de um jeito em cada nuvem. */
export interface Cloud {
  readonly provider: CloudProvider;
  readonly brand: string;
  /** Nome curto, para o botão que troca de nuvem. */
  readonly name: string;
  readonly catalog: readonly RuleInfo[];
  readonly kindLabel: Readonly<Record<PathNodeKind, string>>;
  readonly remediationNotice: string;
  /** Completa "da internet até dentro …". */
  readonly ofTarget: string;
  /** Com maiúscula, para começar frase. */
  readonly target: string;
  /** Completa "O projeto fica …". */
  readonly protectedWord: string;
  /** Completa "É de …". */
  readonly another: string;
  /** Completa "Para ler tudo, rode npm run sentinela -- …". */
  readonly scanCommand: string;
}

const CLOUDS: Readonly<Record<CloudProvider, Cloud>> = {
  gcp: {
    provider: 'gcp',
    brand: 'Segurança do Google Cloud',
    name: 'Google Cloud',
    catalog: catalogFor('gcp'),
    kindLabel: {
      internet: 'Internet',
      firewall: 'Firewall',
      instance: 'Máquina',
      identity: 'Identidade',
      bucket: 'Bucket',
      database: 'Banco de dados',
      project: 'Projeto',
    },
    remediationNotice: REMEDIATION_NOTICE,
    ofTarget: 'do projeto',
    target: 'O projeto',
    protectedWord: 'protegido',
    another: 'outro projeto',
    scanCommand: 'varrer --projeto ID',
  },
  aws: {
    provider: 'aws',
    brand: 'AWS, experimental',
    name: 'AWS',
    catalog: catalogFor('aws'),
    kindLabel: {
      internet: 'Internet',
      firewall: 'Grupo',
      instance: 'Máquina',
      identity: 'Papel',
      bucket: 'Bucket',
      database: 'Banco de dados',
      project: 'Conta',
    },
    remediationNotice: AWS_REMEDIATION_NOTICE,
    ofTarget: 'da conta',
    target: 'A conta',
    protectedWord: 'protegida',
    another: 'outra conta',
    scanCommand: 'varrer --aws',
  },
};

export function cloudOf(provider: CloudProvider): Cloud {
  return CLOUDS[provider];
}

/** O aviso que vai antes dos comandos, da nuvem do próprio conserto. */
export function noticeOf(fix: AnyRemediation): string {
  return cloudOf('aws' in fix ? 'aws' : 'gcp').remediationNotice;
}
