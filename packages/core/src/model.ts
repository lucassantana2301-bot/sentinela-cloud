/**
 * Modelo normalizado: cada provedor (Google Cloud, AWS) traduz os recursos dele
 * para estes tipos, e as regras de segurança só conhecem este formato.
 */
export type CloudProvider = 'gcp' | 'aws';

export const RESOURCE_KINDS = ['project', 'instance', 'firewall', 'bucket', 'database', 'service-account-key'] as const;
export type ResourceKind = (typeof RESOURCE_KINDS)[number];

export interface ResourceRef {
  readonly provider: CloudProvider;
  readonly kind: ResourceKind;
  /** Identificador completo e estável do recurso na nuvem. */
  readonly id: string;
  /** Nome curto, para leitura humana. */
  readonly name: string;
  readonly location?: string;
}

export type MemberType =
  | 'user'
  | 'group'
  | 'domain'
  | 'service-account'
  | 'default-service-account'
  /** Conta interna do provedor, com o papel que ele mesmo dá a ela. Tirar esse acesso pode quebrar o ambiente. */
  | 'provider-managed'
  | 'public'
  | 'other';

/**
 * O que o papel deixa fazer além do nome dele.
 * - `full`: controla quase tudo.
 * - `policy`: muda quem tem acesso, e com isso dá a si mesmo o controle total.
 * - `impersonate`: gera credencial de outra conta de serviço ou se autoriza a isso.
 * - `attach`: põe outra conta de serviço num recurso novo; sozinho, não gera credencial.
 */
export type GrantPower = 'full' | 'policy' | 'impersonate' | 'attach';

export interface AccessGrant {
  readonly resource: ResourceRef;
  readonly role: string;
  readonly member: string;
  readonly memberType: MemberType;
  /** O papel dá controle amplo sobre o ambiente (ex.: Owner/Editor, AdministratorAccess). */
  readonly broadRole: boolean;
  readonly power?: GrantPower;
  /** Deixa criar máquina. Junto de `attach`, a máquina nova entrega a credencial de outra conta. */
  readonly createsMachines?: boolean;
  /** Se a conta de serviço nasceu neste projeto. Só as dele obedecem a uma permissão dada no projeto inteiro. */
  readonly memberProject?: 'same' | 'other';
  /**
   * Pode dar o poder indicado, mas uma condição, uma negação ou um limite não deixou decidir. Não vira achado nem
   * caminho; só impede prometer que corrigir o resto da mesma identidade basta.
   */
  readonly undecided?: boolean;
  /** O membro é o conjunto de todas as contas de serviço do projeto. */
  readonly everyServiceAccount?: boolean;
  /**
   * Com `everyServiceAccount`, quais contas são do projeto: e-mail inteiro ou, começando com "@", o final dele.
   * Sem isto, qualquer conta de máquina é tratada como se fosse.
   */
  readonly accountsOfProject?: readonly string[];
}

export interface ComputeInstance {
  readonly resource: ResourceRef;
  readonly hasPublicIp: boolean;
  /** Vazio quando o IP é efêmero e a máquina está desligada. */
  readonly publicIps: readonly string[];
  /**
   * Redes a que a máquina está ligada, no mesmo formato de `FirewallRule.network`. Com IP público,
   * só as das placas que têm um: é por elas que a internet chega.
   */
  readonly networks: readonly string[];
  /** As placas com IP público, uma a uma. Sem isto, a versão de IP é deduzida dos endereços. */
  readonly publicInterfaces?: readonly PublicInterface[];
  /** Desligada na hora da varredura: a exposição vale quando ligar. */
  readonly stopped?: boolean;
  readonly tags: readonly string[];
  /** Identidade que os programas da máquina usam para falar com a nuvem. */
  readonly identity: InstanceIdentity | undefined;
  readonly serialPortEnabled: boolean;
  readonly secureBoot: boolean;
  /** Só na AWS: entrega a credencial também pelo jeito antigo (IMDSv1), que um pedido simples alcança. */
  readonly acceptsImdsV1?: boolean;
}

export const IP_VERSIONS = ['ipv4', 'ipv6'] as const;
export type IpVersion = (typeof IP_VERSIONS)[number];

export interface PublicInterface {
  readonly network: string;
  readonly versions: readonly IpVersion[];
}

export interface InstanceIdentity {
  readonly email: string;
  readonly isDefault: boolean;
  /** O escopo da máquina não limita a identidade: vale tudo o que os papéis dela permitem. */
  readonly fullScope: boolean;
  /**
   * O escopo é limitado, mas deixa criar máquina. Se os papéis também deixarem, uma máquina nova
   * com a mesma conta e escopo total desfaz o limite.
   */
  readonly canCreateMachines?: boolean;
}

/** `ports: 'all'` significa todas as portas do protocolo. */
export interface FirewallAllow {
  readonly protocol: string;
  readonly ports: 'all' | readonly PortRange[];
}

export interface PortRange {
  readonly from: number;
  readonly to: number;
}

export interface FirewallRule {
  readonly resource: ResourceRef;
  readonly direction: 'ingress' | 'egress';
  readonly disabled: boolean;
  readonly sourceRanges: readonly string[];
  readonly allows: readonly FirewallAllow[];
  readonly denies: readonly FirewallAllow[];
  /** Menor número vence. Em empate, a negação vence. */
  readonly priority: number;
  readonly network: string;
  /** Sem etiqueta nem conta de serviço, a regra vale para todas as máquinas da rede. */
  readonly targetTags: readonly string[];
  readonly targetServiceAccounts: readonly string[];
  /** Só vale para parte dos endereços de destino. Um bloqueio assim não protege a máquina com certeza. */
  readonly limitedDestination?: boolean;
  readonly logged: boolean;
}

export interface StorageBucket {
  readonly resource: ResourceRef;
  /** Concessões a qualquer pessoa na internet ou a qualquer conta autenticada. */
  readonly publicGrants: readonly { readonly role: string; readonly member: string }[];
  readonly publicAccessPrevention: 'enforced' | 'not-enforced' | 'unknown';
  /** Permissões só por IAM, sem ACL por objeto. */
  readonly uniformAccess: boolean;
}

export interface DatabaseInstance {
  readonly resource: ResourceRef;
  readonly hasPublicIp: boolean;
  readonly authorizedRanges: readonly string[];
  readonly requiresTls: boolean;
  readonly automaticBackups: boolean;
}

/** Chave criada por pessoas; as que o próprio provedor gerencia ficam de fora. */
export interface ServiceAccountKey {
  readonly resource: ResourceRef;
  readonly email: string;
  readonly createdAt: string;
}

export interface AuditLoggingStatus {
  readonly resource: ResourceRef;
  /** Leituras e gravações de dados ficam registradas para todos os serviços. */
  readonly dataAccessLogged: boolean;
  /** Quem foi isento: o que faz com os dados não fica registrado, mesmo com o registro ligado. */
  readonly exemptMembers?: readonly string[];
}

export type TrailGap = 'stopped' | 'one-region' | 'some-events';

/** Só na AWS: o que vale para a conta inteira. */
export interface AccountStatus {
  readonly resource: ResourceRef;
  /** O usuário raiz pede a verificação em duas etapas, ou nem tem senha, como numa conta-membro de organização. */
  readonly rootMfa: boolean;
  readonly rootAccessKey: boolean;
  /**
   * `complete`: uma trilha ligada, em todas as regiões, grava leituras e mudanças de configuração. `partial`: há trilha
   * ligada, mas falta algo disso. `unknown`: há uma trilha que não deu para verificar.
   */
  readonly trail: 'complete' | 'partial' | 'none' | 'unknown';
  /** A trilha desta conta que falta menos para ficar completa: consertá-la evita pagar por uma segunda. */
  readonly nearestTrail?: { readonly name: string; readonly region: string; readonly gaps: readonly TrailGap[] };
}

/**
 * O que a varredura encontrou e não conseguiu ler. Um achado que some daqui para a frente não foi corrigido:
 * só não foi verificado.
 */
export interface UnreadResource {
  /**
   * Igual ao `resource.id` dos achados. Vazio quando nem o nome veio: pode ser qualquer recurso. Na AWS, também pode
   * ser uma região inteira ou uma política de uma identidade: veja aws-text.ts.
   */
  readonly id: string;
  readonly name: string;
  /** Ausente quando a resposta não diz o tipo. */
  readonly kind?: ResourceKind;
  /** `access-policy`: o recurso foi lido, mas não quem tem acesso a ele. */
  readonly part: 'resource' | 'access-policy';
  /**
   * Foi lido, mas falta saber algo que a resposta não traz, ou já está contado em outro item. Impede chamar de corrigido o
   * que sumiu, mas não conta como falta de leitura.
   */
  readonly doubt?: boolean;
}

/** O que faltou mesmo ler ou avaliar. */
export function withoutDoubts(unread: readonly UnreadResource[]): UnreadResource[] {
  return unread.filter(({ doubt }) => doubt !== true);
}

export interface Inventory {
  readonly provider: CloudProvider;
  readonly scope: string;
  readonly collectedAt: string;
  readonly grants: readonly AccessGrant[];
  readonly instances: readonly ComputeInstance[];
  readonly firewallRules: readonly FirewallRule[];
  readonly buckets: readonly StorageBucket[];
  readonly databases: readonly DatabaseInstance[];
  readonly serviceAccountKeys: readonly ServiceAccountKey[];
  readonly auditLogging: readonly AuditLoggingStatus[];
  /** Ausente no Google Cloud. */
  readonly account?: AccountStatus;
  /** Itens que não puderam ser lidos: a varredura segue, mas o usuário precisa saber. */
  readonly warnings: readonly string[];
  /** Os mesmos itens, para comparar varreduras. Ausente em arquivo de versão anterior. */
  readonly unread?: readonly UnreadResource[];
}
