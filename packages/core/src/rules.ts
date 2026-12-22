import { createHash } from 'node:crypto';
import type { Finding, Severity } from './finding.js';
import { SEVERITY_RANK } from './finding.js';
import type { AccessGrant, Inventory, MemberType, ResourceRef } from './model.js';
import { allowsEverything, exposedAdminPorts, openToInternet } from './ports.js';

interface Match {
  readonly resource: ResourceRef;
  readonly detail: string;
  /** Distingue achados da mesma regra no mesmo recurso (ex.: duas pessoas com Owner). */
  readonly key?: string;
}

export interface Rule {
  readonly id: string;
  readonly title: string;
  readonly severity: Severity;
  /** Controles do NIST SP 800-53 Rev. 5. */
  readonly nistControls: readonly string[];
  /** Artigos da LGPD relacionados. Orientação técnica, não parecer jurídico. */
  readonly lgpdArticles: readonly string[];
  readonly remediation: string;
  readonly match: (inventory: Inventory) => Match[];
}

const HUMAN: ReadonlySet<MemberType> = new Set<MemberType>(['user', 'group', 'domain', 'other']);

function broadGrants(inventory: Inventory, accepts: (grant: AccessGrant) => boolean): Match[] {
  return inventory.grants.filter((g) => g.broadRole && accepts(g)).map((g) => ({
    resource: g.resource,
    detail: `${g.member} tem o papel ${g.role}, que dá controle amplo sobre ${g.resource.name}.`,
    key: `${g.member}|${g.role}`,
  }));
}

export const RULES: readonly Rule[] = [
  {
    id: 'SEN-IAM-001',
    title: 'Acesso concedido ao público no projeto',
    severity: 'critica',
    nistControls: ['AC-3', 'AC-6'],
    lgpdArticles: ['Art. 46'],
    remediation: 'Remova "allUsers" e "allAuthenticatedUsers" da política de IAM do projeto.',
    match: (inventory) =>
      inventory.grants
        .filter((g) => g.memberType === 'public')
        .map((g) => ({
          resource: g.resource,
          detail: `${g.member} tem o papel ${g.role}: qualquer pessoa pode usar esse acesso.`,
          key: `${g.member}|${g.role}`,
        })),
  },
  {
    id: 'SEN-IAM-002',
    title: 'Papel amplo concedido a pessoa ou grupo',
    severity: 'alta',
    nistControls: ['AC-6'],
    lgpdArticles: ['Art. 46'],
    remediation:
      'Troque Owner/Editor por papéis específicos do serviço usado. Mantenha uma ou duas pessoas com Owner, para emergência. Se você é o único Owner, não remova o seu: perderia o controle do projeto.',
    match: (inventory) => broadGrants(inventory, (g) => HUMAN.has(g.memberType)),
  },
  {
    id: 'SEN-IAM-003',
    title: 'Conta de serviço com papel amplo',
    severity: 'alta',
    nistControls: ['AC-6'],
    lgpdArticles: ['Art. 46'],
    remediation:
      'Crie uma conta de serviço por aplicação, só com os papéis que ela usa. Na conta padrão, remova o papel de Editor e ative a política "desativar atribuições automáticas de papéis para contas de serviço padrão".',
    match: (inventory) =>
      broadGrants(inventory, (g) => g.memberType === 'service-account' || g.memberType === 'default-service-account'),
  },
  {
    id: 'SEN-NET-001',
    title: 'Firewall libera todo o tráfego da internet',
    severity: 'critica',
    nistControls: ['SC-7', 'CM-7'],
    lgpdArticles: ['Art. 46'],
    remediation: 'Restrinja a regra às portas necessárias e às faixas de IP conhecidas.',
    match: (inventory) =>
      inventory.firewallRules
        .filter((rule) => openToInternet(rule) && rule.allows.some(allowsEverything))
        .map((rule) => ({
          resource: rule.resource,
          detail: 'A regra aceita qualquer porta a partir de qualquer endereço da internet.',
        })),
  },
  {
    id: 'SEN-NET-002',
    title: 'Porta de administração aberta para a internet',
    severity: 'alta',
    nistControls: ['SC-7', 'CM-7'],
    lgpdArticles: ['Art. 46'],
    remediation:
      'Feche SSH/RDP para a internet. No Google Cloud, use o Identity-Aware Proxy (origem 35.235.240.0/20) no lugar.',
    match: (inventory) =>
      inventory.firewallRules
        .filter((rule) => openToInternet(rule) && !rule.allows.some(allowsEverything))
        .flatMap((rule) => {
          const ports = exposedAdminPorts(rule);
          return ports.length === 0
            ? []
            : [{ resource: rule.resource, detail: `Aberta para qualquer endereço: ${ports.join(' e ')}.` }];
        }),
  },
  {
    id: 'SEN-NET-003',
    title: 'Máquina virtual com IP público',
    severity: 'media',
    nistControls: ['SC-7'],
    lgpdArticles: ['Art. 46'],
    remediation: 'Remova o IP público e publique o serviço por um balanceador de carga. Para saída à internet, use o Cloud NAT.',
    match: (inventory) =>
      inventory.instances
        .filter((vm) => vm.hasPublicIp)
        .map((vm) => ({
          resource: vm.resource,
          detail:
            vm.publicIps.length > 0
              ? `Exposta na internet em ${vm.publicIps.join(', ')}.`
              : 'Configurada com IP público, atribuído quando a máquina liga.',
        })),
  },
  {
    id: 'SEN-STO-001',
    title: 'Bucket acessível publicamente',
    severity: 'critica',
    nistControls: ['AC-3', 'SC-28'],
    lgpdArticles: ['Art. 46', 'Art. 48'],
    remediation: 'Remova "allUsers" e "allAuthenticatedUsers" do bucket e ative a prevenção de acesso público.',
    match: (inventory) =>
      inventory.buckets
        .filter((bucket) => bucket.publicGrants.length > 0)
        .map((bucket) => ({
          resource: bucket.resource,
          detail: `Aberto para ${bucket.publicGrants.map((g) => `${g.member} (${g.role})`).join(', ')}.`,
        })),
  },
  {
    id: 'SEN-STO-002',
    title: 'Bucket sem prevenção de acesso público',
    severity: 'baixa',
    nistControls: ['AC-3'],
    lgpdArticles: ['Art. 46'],
    remediation: 'Ative a prevenção de acesso público no bucket, ou na organização inteira pela política correspondente.',
    match: (inventory) =>
      inventory.buckets
        .filter((bucket) => bucket.publicAccessPrevention === 'not-enforced')
        .map((bucket) => ({
          resource: bucket.resource,
          detail: 'O bucket não impõe a prevenção por conta própria. Confira se a política da organização já impõe.',
        })),
  },
  {
    id: 'SEN-LOG-001',
    title: 'Registro de acesso a dados desativado',
    severity: 'media',
    nistControls: ['AU-2', 'AU-12'],
    lgpdArticles: ['Art. 37', 'Art. 48'],
    remediation:
      'Ative os registros de auditoria de acesso a dados (DATA_READ e DATA_WRITE) para "allServices". Atenção: isso gera custo de Cloud Logging conforme o volume.',
    match: (inventory) =>
      inventory.auditLogging
        .filter((status) => !status.dataAccessLogged)
        .map((status) => ({
          resource: status.resource,
          detail: 'Leituras e gravações de dados não ficam registradas; um vazamento não deixaria rastro.',
        })),
  },
];

export function evaluate(inventory: Inventory, rules: readonly Rule[] = RULES): Finding[] {
  const findings = rules.flatMap((rule) =>
    rule.match(inventory).map((match): Finding => ({
      id: findingId(rule.id, match.resource.id, match.key ?? ''),
      ruleId: rule.id,
      title: rule.title,
      severity: rule.severity,
      resource: match.resource,
      detail: match.detail,
      nistControls: rule.nistControls,
      lgpdArticles: rule.lgpdArticles,
      remediation: rule.remediation,
    })),
  );
  return findings.sort(
    (a, b) =>
      SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] ||
      a.ruleId.localeCompare(b.ruleId) ||
      a.resource.id.localeCompare(b.resource.id),
  );
}

function findingId(ruleId: string, resourceId: string, key: string): string {
  return createHash('sha256').update(JSON.stringify([ruleId, resourceId, key])).digest('hex').slice(0, 24);
}
