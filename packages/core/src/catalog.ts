import type { Severity } from './finding.js';

export const RULE_CATEGORIES = ['identidade', 'rede', 'maquinas', 'dados', 'registro'] as const;
export type RuleCategory = (typeof RULE_CATEGORIES)[number];

export const CATEGORY_LABEL: Readonly<Record<RuleCategory, string>> = {
  identidade: 'Identidade',
  rede: 'Rede',
  maquinas: 'Máquinas',
  dados: 'Dados',
  registro: 'Registro',
};

/** Do erro que qualquer pessoa reconhece ao que exige conhecer a nuvem a fundo. */
export const RULE_LEVELS = ['basico', 'intermediario', 'avancado'] as const;
export type RuleLevel = (typeof RULE_LEVELS)[number];

export const LEVEL_LABEL: Readonly<Record<RuleLevel, string>> = {
  basico: 'Básico',
  intermediario: 'Intermediário',
  avancado: 'Avançado',
};

export interface RuleInfo {
  readonly id: string;
  readonly title: string;
  readonly severity: Severity;
  readonly category: RuleCategory;
  readonly level: RuleLevel;
  /** Controles do NIST SP 800-53 Rev. 5. */
  readonly nistControls: readonly string[];
  /** Artigos da LGPD relacionados. Orientação técnica, não parecer jurídico. */
  readonly lgpdArticles: readonly string[];
  readonly remediation: string;
}

/** Descrição de cada regra, sem a lógica: é o que o navegador precisa. A verificação fica em rules.ts. */
export const RULE_CATALOG = [
  {
    id: 'SEN-IAM-001',
    title: 'Acesso ao projeto dado a qualquer pessoa',
    severity: 'critica',
    category: 'identidade',
    level: 'basico',
    nistControls: ['AC-3', 'AC-6'],
    lgpdArticles: ['Art. 46'],
    remediation:
      'Abra o IAM do projeto (a lista de quem pode o quê) e remova "allUsers" (qualquer pessoa) e "allAuthenticatedUsers" (qualquer conta Google).',
  },
  {
    id: 'SEN-IAM-002',
    title: 'Pessoa ou grupo com controle amplo do projeto',
    severity: 'alta',
    category: 'identidade',
    level: 'basico',
    nistControls: ['AC-6'],
    lgpdArticles: ['Art. 46'],
    remediation:
      'Se você é o único Owner (dono), mantenha o seu: sem ele, pode perder o controle do projeto. Deixe uma ou duas pessoas com Owner, para emergência. Para as demais, troque o papel amplo por papéis só do serviço que cada uma usa.',
  },
  {
    id: 'SEN-IAM-003',
    title: 'Conta de serviço com controle amplo do projeto',
    severity: 'alta',
    category: 'identidade',
    level: 'intermediario',
    nistControls: ['AC-6'],
    lgpdArticles: ['Art. 46'],
    remediation:
      'Conta de serviço é a identidade de um programa. Crie uma para cada programa, só com os papéis que ele usa. Depois que nenhum programa depender da conta padrão, tire dela o papel de Editor. Para não voltar, ative a política "desativar atribuições automáticas de papéis para contas de serviço padrão".',
  },
  {
    id: 'SEN-IAM-004',
    title: 'Chave de conta de serviço antiga',
    severity: 'media',
    category: 'identidade',
    level: 'intermediario',
    nistControls: ['AC-2', 'IA-5'],
    lgpdArticles: ['Art. 46'],
    remediation:
      'Descubra qual programa usa a chave e passe-o para uma identidade sem chave (a conta ligada à máquina ou a Workload Identity Federation). Desative a chave, veja se nada parou e só então apague. Se precisar manter uma, troque a cada 90 dias.',
  },
  {
    id: 'SEN-IAM-005',
    title: 'Permissão para agir como qualquer conta de serviço',
    severity: 'alta',
    category: 'identidade',
    level: 'avancado',
    nistControls: ['AC-6'],
    lgpdArticles: ['Art. 46'],
    remediation:
      'Remova esse papel do projeto. Se a pessoa ou o programa precisa agir por uma conta de serviço, dê a permissão só nela: assim, não vale para todas.',
  },
  {
    id: 'SEN-NET-001',
    title: 'Firewall libera todas as portas para a internet',
    severity: 'critica',
    category: 'rede',
    level: 'basico',
    nistControls: ['SC-7', 'CM-7'],
    lgpdArticles: ['Art. 46'],
    remediation:
      'Deixe na regra só as portas que você usa. Fora de um site público, limite também a origem aos endereços que você conhece.',
  },
  {
    id: 'SEN-NET-002',
    title: 'Porta de administração aberta para a internet',
    severity: 'alta',
    category: 'rede',
    level: 'basico',
    nistControls: ['SC-7', 'CM-7'],
    lgpdArticles: ['Art. 46'],
    remediation:
      'Primeiro, libere a porta só para 35.235.240.0/20: é o Identity-Aware Proxy, que confere a sua conta Google antes de deixar entrar. Teste o acesso e só então feche a porta para a internet.',
  },
  {
    id: 'SEN-NET-003',
    title: 'Máquina virtual com IP público',
    severity: 'media',
    category: 'rede',
    level: 'basico',
    nistControls: ['SC-7'],
    lgpdArticles: ['Art. 46'],
    remediation:
      'Se ninguém de fora precisa acessar a máquina, remova o IP público; antes, confira como você entra nela. Se ela publica um site, coloque um balanceador de carga na frente. Se ela precisa acessar a internet, use o Cloud NAT. Atenção: balanceador e Cloud NAT são cobrados, e IP fixo que fica solto continua cobrado até ser liberado.',
  },
  {
    id: 'SEN-NET-004',
    title: 'Porta de banco de dados aberta para a internet',
    severity: 'alta',
    category: 'rede',
    level: 'intermediario',
    nistControls: ['SC-7', 'CM-7'],
    lgpdArticles: ['Art. 46'],
    remediation:
      'Deixe o banco acessível só pela rede interna ou por VPN, e restrinja a regra à origem da aplicação.',
  },
  {
    id: 'SEN-NET-005',
    title: 'Firewall aberto à internet sem guardar registro',
    severity: 'baixa',
    category: 'rede',
    level: 'avancado',
    nistControls: ['AU-2', 'AU-12'],
    lgpdArticles: ['Art. 37'],
    remediation:
      'Ative os registros na regra de firewall. Atenção: isso gera custo de Cloud Logging conforme o tráfego.',
  },
  {
    id: 'SEN-VM-001',
    title: 'Máquina com a identidade padrão, sem restrição',
    severity: 'media',
    category: 'maquinas',
    level: 'avancado',
    nistControls: ['AC-6'],
    lgpdArticles: ['Art. 46'],
    remediation:
      'Crie uma conta de serviço (identidade de programa) só para esta máquina, com os papéis que o programa dela usa. Para trocar, é preciso desligar a máquina.',
  },
  {
    id: 'SEN-VM-002',
    title: 'Acesso de emergência (porta serial) ligado',
    severity: 'media',
    category: 'maquinas',
    level: 'intermediario',
    nistControls: ['AC-17', 'CM-7'],
    lgpdArticles: ['Art. 46'],
    remediation: 'Defina "serial-port-enable" como FALSE nos metadados da máquina. Ligue só durante um conserto.',
  },
  {
    id: 'SEN-VM-003',
    title: 'Máquina sem inicialização segura',
    severity: 'baixa',
    category: 'maquinas',
    level: 'avancado',
    nistControls: ['SI-7'],
    lgpdArticles: ['Art. 46'],
    remediation:
      'Com a máquina desligada, ative a Inicialização Segura (Shielded VM). Se ela usa drivers não assinados, pode não ligar depois: teste antes numa cópia.',
  },
  {
    id: 'SEN-STO-001',
    title: 'Armazenamento (bucket) aberto a qualquer pessoa',
    severity: 'critica',
    category: 'dados',
    level: 'basico',
    nistControls: ['AC-3', 'SC-28'],
    lgpdArticles: ['Art. 46', 'Art. 48'],
    remediation:
      'Se os arquivos são públicos de propósito, como as fotos de um site, confira só se não há nada reservado junto. Se não são, remova "allUsers" e "allAuthenticatedUsers" do bucket e ative a prevenção de acesso público.',
  },
  {
    id: 'SEN-STO-002',
    title: 'Bucket sem trava própria contra acesso público',
    severity: 'baixa',
    category: 'dados',
    level: 'intermediario',
    nistControls: ['AC-3'],
    lgpdArticles: ['Art. 46'],
    remediation: 'Ative a prevenção de acesso público no bucket, ou na organização inteira pela política correspondente.',
  },
  {
    id: 'SEN-STO-003',
    title: 'Bucket com permissão por arquivo',
    severity: 'media',
    category: 'dados',
    level: 'intermediario',
    nistControls: ['AC-3'],
    lgpdArticles: ['Art. 46'],
    remediation:
      'Ative o acesso uniforme no nível do bucket. Antes, confira se alguma aplicação depende de ACL por objeto.',
  },
  {
    id: 'SEN-SQL-001',
    title: 'Banco de dados aceita conexão de qualquer lugar',
    severity: 'critica',
    category: 'dados',
    level: 'basico',
    nistControls: ['SC-7', 'AC-3'],
    lgpdArticles: ['Art. 46', 'Art. 48'],
    remediation:
      'Veja de onde a sua aplicação se conecta e passe-a para IP privado ou para o Cloud SQL Auth Proxy. Depois, remova das redes autorizadas o que libera a internet, como 0.0.0.0/0.',
  },
  {
    id: 'SEN-SQL-002',
    title: 'Banco de dados aceita conexão sem criptografia',
    severity: 'media',
    category: 'dados',
    level: 'intermediario',
    nistControls: ['SC-8'],
    lgpdArticles: ['Art. 46'],
    remediation:
      'Confira se as suas aplicações já se conectam com TLS (criptografia). Depois, exija TLS no Cloud SQL: quem não usar deixa de conectar.',
  },
  {
    id: 'SEN-SQL-003',
    title: 'Banco de dados sem backup automático',
    severity: 'media',
    category: 'dados',
    level: 'basico',
    nistControls: ['CP-9'],
    lgpdArticles: ['Art. 46'],
    remediation:
      'Ative o backup automático. O armazenamento dos backups é cobrado.',
  },
  {
    id: 'SEN-LOG-001',
    title: 'Registro de acesso a dados incompleto',
    severity: 'media',
    category: 'registro',
    level: 'intermediario',
    nistControls: ['AU-2', 'AU-12'],
    lgpdArticles: ['Art. 37', 'Art. 48'],
    remediation:
      'Ative os registros de auditoria de acesso a dados (DATA_READ e DATA_WRITE) para "allServices" e tire as contas isentas que não precisam ser. Atenção: isso gera custo de Cloud Logging conforme o volume.',
  },
] as const satisfies readonly RuleInfo[];

export type RuleId = (typeof RULE_CATALOG)[number]['id'];
