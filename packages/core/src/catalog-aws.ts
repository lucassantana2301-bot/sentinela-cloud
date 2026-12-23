import type { RuleId, RuleInfo } from './catalog.js';
import { RULE_CATALOG } from './catalog.js';
import type { CloudProvider } from './model.js';

/**
 * Regras que querem dizer a mesma coisa nas duas nuvens: guardam o ID, o título e a gravidade. Só muda como corrigir,
 * porque cada nuvem tem os próprios nomes.
 */
const SHARED_REMEDIATION = {
  'SEN-NET-001':
    'Apague esta regra do grupo de segurança e deixe só as portas que você usa. Fora de um site público, limite também a origem aos endereços que você conhece.',
  'SEN-NET-002':
    'Passe a entrar pelo Session Manager, que não precisa de porta aberta: a máquina usa um papel com a política AmazonSSMManagedInstanceCore. Teste o acesso e só então apague a regra. Se não der, limite a origem ao seu endereço.',
  'SEN-NET-003':
    'Se ninguém de fora precisa acessar a máquina, tire o IP público; antes, confira como você entra nela. Se ela publica um site, coloque um balanceador de carga na frente. Se ela precisa sair para a internet, use um NAT Gateway. Atenção: balanceador, NAT Gateway e endereço IPv4 público são cobrados.',
  'SEN-NET-004':
    'Deixe o banco acessível só de dentro da rede. No grupo de segurança, troque a origem pelo grupo da aplicação ou por um endereço conhecido.',
  'SEN-STO-001':
    'Se os arquivos são públicos de propósito, como as fotos de um site, confira só se não há nada reservado junto. Se não são, ligue o bloqueio de acesso público do bucket (Block Public Access) e tire a permissão pública da política e da ACL.',
  'SEN-STO-002':
    'Ligue as quatro opções do bloqueio de acesso público (Block Public Access) no bucket ou, se nada na conta é público, na conta inteira.',
  'SEN-STO-003':
    'Mude a propriedade dos objetos para "Bucket owner enforced", que desliga as ACLs. Antes, confira se alguma aplicação depende de permissão por arquivo.',
  'SEN-SQL-001':
    'Veja de onde a sua aplicação se conecta e passe-a para a rede interna. Depois, desligue o acesso público do banco. No grupo de segurança dele, tire a origem 0.0.0.0/0.',
  'SEN-SQL-003': 'Ligue o backup automático, com pelo menos 7 dias. O espaço que passar do tamanho do banco é cobrado.',
} as const satisfies Partial<Record<RuleId, string>>;

type SharedRuleId = keyof typeof SHARED_REMEDIATION;

export function isSharedRule(id: string): id is SharedRuleId {
  return Object.hasOwn(SHARED_REMEDIATION, id);
}

/** Regras que só existem na AWS. */
const OWN_RULES = [
  {
    id: 'SEN-AWS-001',
    title: 'Usuário raiz sem verificação em duas etapas',
    severity: 'critica',
    category: 'identidade',
    level: 'basico',
    nistControls: ['IA-2'],
    lgpdArticles: ['Art. 46'],
    remediation:
      'O usuário raiz (root) é o e-mail que criou a conta e pode tudo nela. Entre com ele no console, abra "Security credentials" e ative a verificação em duas etapas (MFA). Depois, use outro usuário no dia a dia.',
  },
  {
    id: 'SEN-AWS-002',
    title: 'Usuário raiz com chave de acesso',
    severity: 'critica',
    category: 'identidade',
    level: 'basico',
    nistControls: ['AC-6', 'IA-5'],
    lgpdArticles: ['Art. 46'],
    remediation:
      'Descubra qual programa usa a chave e passe-o para um papel (role) só com o que ele precisa. Entre no console com o usuário raiz, desative a chave, veja se nada parou e só então apague.',
  },
  {
    id: 'SEN-AWS-003',
    title: 'Usuário ou grupo com controle amplo da conta',
    severity: 'alta',
    category: 'identidade',
    level: 'basico',
    nistControls: ['AC-6'],
    lgpdArticles: ['Art. 46'],
    remediation:
      'Alguém precisa administrar a conta: deixe uma ou duas pessoas, com verificação em duas etapas. Para as demais, troque a política ampla por políticas só do serviço que cada uma usa.',
  },
  {
    id: 'SEN-AWS-004',
    title: 'Papel (role) com controle amplo da conta',
    severity: 'alta',
    category: 'identidade',
    level: 'intermediario',
    nistControls: ['AC-6'],
    lgpdArticles: ['Art. 46'],
    remediation:
      'Papel (role) é a identidade que um programa ou uma pessoa assume. Veja quem usa este e troque a política ampla por uma só com o que ele precisa. O IAM Access Analyzer sugere uma a partir do uso real.',
  },
  {
    id: 'SEN-AWS-005',
    title: 'Permissão para agir como outros papéis ou usuários',
    severity: 'alta',
    category: 'identidade',
    level: 'avancado',
    nistControls: ['AC-6'],
    lgpdArticles: ['Art. 46'],
    remediation:
      'Na política, troque o recurso "*" pelo nome exato dos papéis ou usuários que precisam mesmo ser usados. Assim, a permissão não vale para todos.',
  },
  {
    id: 'SEN-AWS-006',
    title: 'Papel que qualquer conta da AWS pode assumir',
    severity: 'critica',
    category: 'identidade',
    level: 'intermediario',
    nistControls: ['AC-3', 'AC-6'],
    lgpdArticles: ['Art. 46'],
    remediation:
      'Na relação de confiança do papel, troque "*" pela conta, pelo papel ou pelo serviço que precisa mesmo assumi-lo. Se a conta é de um fornecedor, exija também o código que ele combinou com você (ExternalId).',
  },
  {
    id: 'SEN-AWS-007',
    title: 'Chave de acesso antiga',
    severity: 'media',
    category: 'identidade',
    level: 'intermediario',
    nistControls: ['AC-2', 'IA-5'],
    lgpdArticles: ['Art. 46'],
    remediation:
      'Descubra qual programa usa a chave e passe-o para um papel (role), que não precisa de chave guardada. Desative a chave, veja se nada parou e só então apague. Se precisar manter uma, troque a cada 90 dias.',
  },
  {
    id: 'SEN-AWS-008',
    title: 'Máquina entrega a credencial sem exigir IMDSv2',
    severity: 'media',
    category: 'maquinas',
    level: 'avancado',
    nistControls: ['AC-3', 'AC-6'],
    lgpdArticles: ['Art. 46'],
    remediation:
      'Exija o IMDSv2 na máquina. Antes, veja na métrica MetadataNoToken do CloudWatch se algum programa ainda usa o jeito antigo: ele pararia de pegar a credencial.',
  },
  {
    id: 'SEN-AWS-009',
    title: 'Registro de ações da conta (CloudTrail) incompleto',
    severity: 'media',
    category: 'registro',
    level: 'intermediario',
    nistControls: ['AU-2', 'AU-12'],
    lgpdArticles: ['Art. 37', 'Art. 48'],
    remediation:
      'Crie uma trilha do CloudTrail que valha para todas as regiões e grave leituras e mudanças. A primeira cópia desses registros não é cobrada; o espaço no S3 é.',
  },
] as const satisfies readonly RuleInfo[];

export type AwsOwnRuleId = (typeof OWN_RULES)[number]['id'];
export type AwsRuleId = SharedRuleId | AwsOwnRuleId;
export type AnyRuleId = RuleId | AwsOwnRuleId;

export interface AwsRuleInfo extends RuleInfo {
  readonly id: AwsRuleId;
}

/** Descrição de cada regra da AWS. A do Google Cloud é `RULE_CATALOG`. */
export const AWS_RULE_CATALOG: readonly AwsRuleInfo[] = [
  ...OWN_RULES.filter(({ category }) => category === 'identidade'),
  ...RULE_CATALOG.flatMap((rule) => (isSharedRule(rule.id) ? [{ ...rule, id: rule.id, remediation: SHARED_REMEDIATION[rule.id] }] : [])),
  ...OWN_RULES.filter(({ category }) => category !== 'identidade'),
];

/** As regras que valem para a nuvem da varredura. */
export function catalogFor(provider: CloudProvider): readonly RuleInfo[] {
  return provider === 'aws' ? AWS_RULE_CATALOG : RULE_CATALOG;
}
