/**
 * Modelo normalizado: cada provedor (Google Cloud, AWS) traduz os recursos dele
 * para estes tipos, e as regras de segurança só conhecem este formato.
 */
export type CloudProvider = 'gcp' | 'aws';

export type ResourceKind = 'project' | 'instance' | 'firewall' | 'bucket';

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
  /** Conta interna que o próprio provedor criou e usa. Tirar o acesso dela pode quebrar o ambiente. */
  | 'provider-managed'
  | 'public'
  | 'other';

export interface AccessGrant {
  readonly resource: ResourceRef;
  readonly role: string;
  readonly member: string;
  readonly memberType: MemberType;
  /** O papel dá controle amplo sobre o ambiente (ex.: Owner/Editor, AdministratorAccess). */
  readonly broadRole: boolean;
}

export interface ComputeInstance {
  readonly resource: ResourceRef;
  readonly hasPublicIp: boolean;
  /** Vazio quando o IP é efêmero e a máquina está desligada. */
  readonly publicIps: readonly string[];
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
}

export interface StorageBucket {
  readonly resource: ResourceRef;
  /** Concessões a qualquer pessoa na internet ou a qualquer conta autenticada. */
  readonly publicGrants: readonly { readonly role: string; readonly member: string }[];
  readonly publicAccessPrevention: 'enforced' | 'not-enforced' | 'unknown';
}

export interface AuditLoggingStatus {
  readonly resource: ResourceRef;
  /** Leituras e gravações de dados ficam registradas para todos os serviços. */
  readonly dataAccessLogged: boolean;
}

export interface Inventory {
  readonly provider: CloudProvider;
  readonly scope: string;
  readonly collectedAt: string;
  readonly grants: readonly AccessGrant[];
  readonly instances: readonly ComputeInstance[];
  readonly firewallRules: readonly FirewallRule[];
  readonly buckets: readonly StorageBucket[];
  readonly auditLogging: readonly AuditLoggingStatus[];
  /** Itens que não puderam ser lidos: a varredura segue, mas o usuário precisa saber. */
  readonly warnings: readonly string[];
}
