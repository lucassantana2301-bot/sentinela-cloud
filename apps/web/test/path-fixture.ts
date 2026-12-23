import type { AttackPath, Finding, PathNodeKind, PathStep, ResourceKind, Severity } from '@sentinela/core/browser';

const PROJECT = 'loja-exemplo-demo';
const DEFAULT_ACCOUNT = '123456789012-compute@developer.gserviceaccount.com';

function finding(id: string, ruleId: string, title: string, severity: Severity, kind: ResourceKind, name: string): Finding {
  return {
    id,
    ruleId,
    title,
    severity,
    resource: { provider: 'gcp', kind, id: `//exemplo/${kind}/${name}`, name },
    detail: 'Detalhe fictício.',
    nistControls: ['AC-6'],
    lgpdArticles: ['Art. 46'],
    remediation: 'Correção fictícia.',
  };
}

export const FINDINGS: readonly Finding[] = [
  finding('f-tudo', 'SEN-NET-001', 'Firewall libera todo o tráfego da internet', 'critica', 'firewall', 'libera-tudo'),
  finding('f-fotos', 'SEN-STO-001', 'Bucket acessível publicamente', 'critica', 'bucket', 'loja-exemplo-fotos'),
  finding('f-sql', 'SEN-SQL-001', 'Banco de dados aceita conexão de qualquer lugar', 'critica', 'database', 'banco-pedidos'),
  finding('f-editor', 'SEN-IAM-003', 'Conta de serviço com papel amplo', 'alta', 'project', PROJECT),
  finding('f-ssh', 'SEN-NET-002', 'Porta de administração aberta para a internet', 'alta', 'firewall', 'libera-ssh'),
  finding('f-identidade', 'SEN-VM-001', 'Máquina com identidade padrão e acesso total', 'alta', 'instance', 'vm-site'),
  finding('f-ip', 'SEN-NET-003', 'Máquina virtual com IP público', 'media', 'instance', 'vm-site'),
  finding('f-ip-estoque', 'SEN-NET-003', 'Máquina virtual com IP público', 'media', 'instance', 'vm-estoque'),
  finding('f-registro', 'SEN-LOG-001', 'Registro de acesso a dados desativado', 'media', 'project', PROJECT),
];

const INTERNET: PathStep = { kind: 'internet', label: 'Internet', detail: 'Qualquer pessoa, de qualquer lugar.' };
const OPEN_FIREWALL: PathStep = { kind: 'firewall', label: 'libera-tudo', detail: 'Deixa passar qualquer porta, de qualquer endereço.' };
const SSH_FIREWALL: PathStep = { kind: 'firewall', label: 'libera-ssh', detail: 'Deixa qualquer endereço tentar entrar por SSH.' };
const SITE: PathStep = { kind: 'instance', label: 'vm-site', detail: 'Tem IP público. Uma falha no site dá controle da máquina.' };
const ACCOUNT: PathStep = { kind: 'identity', label: DEFAULT_ACCOUNT, detail: 'Quem controla a máquina usa a identidade dela, sem precisar de senha.' };
const TARGET: PathStep = { kind: 'project', label: PROJECT, detail: 'Com o papel de Editor, dá para ler, alterar e apagar quase tudo.' };
const BACKUPS: PathStep = { kind: 'bucket', label: 'loja-exemplo-backups', detail: 'Cópias do banco de clientes.' };

export const PATHS: readonly AttackPath[] = [
  {
    id: 'p-tudo-projeto',
    title: 'Da internet ao controle do projeto',
    severity: 'critica',
    impact: 'Quem chega até aqui pode ler, alterar e apagar quase tudo no projeto.',
    steps: [INTERNET, OPEN_FIREWALL, SITE, ACCOUNT, TARGET],
    brokenBy: ['f-tudo', 'f-ip', 'f-identidade', 'f-editor'],
  },
  {
    id: 'p-fotos',
    title: 'Fotos abertas para qualquer pessoa',
    severity: 'critica',
    impact: 'Qualquer pessoa baixa os arquivos deste bucket, sem senha.',
    steps: [INTERNET, { kind: 'bucket', label: 'loja-exemplo-fotos', detail: 'Aceita leitura de qualquer pessoa.' }],
    brokenBy: ['f-fotos'],
  },
  {
    id: 'p-banco',
    title: 'Banco de pedidos exposto na internet',
    severity: 'critica',
    impact: 'Uma senha fraca basta para expor os dados dos clientes.',
    steps: [INTERNET, { kind: 'database', label: 'banco-pedidos', detail: 'Aceita conexão de qualquer endereço.' }],
    brokenBy: ['f-sql'],
  },
  {
    id: 'p-ssh-projeto',
    title: 'Do SSH aberto ao controle do projeto',
    severity: 'alta',
    impact: 'Quem descobre uma senha ou chave SSH passa a controlar o projeto.',
    steps: [INTERNET, SSH_FIREWALL, SITE, ACCOUNT, TARGET],
    brokenBy: ['f-ssh', 'f-ip', 'f-identidade', 'f-editor'],
  },
  {
    id: 'p-tudo-backups',
    title: 'Da internet às cópias de segurança',
    severity: 'alta',
    impact: 'As cópias guardam dados pessoais e podem ser lidas ou apagadas.',
    steps: [INTERNET, OPEN_FIREWALL, SITE, ACCOUNT, BACKUPS],
    brokenBy: ['f-tudo', 'f-ip', 'f-identidade', 'f-editor'],
  },
  {
    id: 'p-ssh-estoque',
    title: 'Do SSH aberto à máquina de estoque',
    severity: 'media',
    impact: 'Quem entra na máquina vê e altera os dados de estoque.',
    steps: [INTERNET, SSH_FIREWALL, { kind: 'instance', label: 'vm-estoque', detail: 'Tem IP público e aceita SSH.' }],
    brokenBy: ['f-ssh', 'f-ip-estoque'],
  },
];

export function pathOf(id: string, ...route: readonly (readonly [PathNodeKind, string])[]): AttackPath {
  return {
    id,
    title: `Caminho ${id}`,
    severity: 'alta',
    impact: 'Impacto fictício.',
    steps: route.map(([kind, label]) => ({ kind, label, detail: 'Detalhe fictício.' })),
    brokenBy: [],
  };
}

const at = <T>(items: readonly T[], index: number): T => {
  const item = items[index % items.length];
  if (item === undefined) throw new Error('lista vazia');
  return item;
};

const SEVERITY_CYCLE: readonly Severity[] = ['critica', 'alta', 'alta', 'media'];
const TARGETS: readonly (readonly [PathNodeKind, string])[] = [
  ['project', 'loja-exemplo-nome-muito-grande'],
  ['bucket', 'loja-exemplo-arquivos-comprovantes-2026'],
  ['database', 'pedidos-principal'],
  ['bucket', 'backups-diarios'],
  ['database', 'clientes'],
  ['bucket', 'notas-fiscais-emitidas-por-filial-sudeste'],
  ['bucket', 'fotos-produtos'],
];

/** Um ambiente grande: entradas, máquinas e contas se repetem, como num projeto real. */
export function manyPaths(count: number): AttackPath[] {
  return Array.from({ length: count }, (_, i) => {
    const [kind, label] = at(TARGETS, i * 3);
    const direct = i % 9 === 4;
    const machine = i % 8;
    const route: (readonly [PathNodeKind, string])[] = [['internet', 'Internet']];
    if (!direct) {
      route.push(['firewall', `libera-${at(['ssh', 'rdp', 'tudo', 'web-interno', 'postgres'], i)}`], ['instance', `vm-${machine + 1}`]);
      if (i % 5 !== 0) route.push(['identity', `servico-${at(['site', 'estoque', 'cobranca', 'relatorios'], machine)}@loja-exemplo-nome-muito-grande.iam.gserviceaccount.com`]);
    }
    route.push([kind, label]);
    return { ...pathOf(`g-${i + 1}`, ...route), title: `Da internet até ${label}`, severity: at(SEVERITY_CYCLE, i), brokenBy: [`g-f-${machine}`] };
  });
}
