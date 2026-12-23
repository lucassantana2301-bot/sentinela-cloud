import type { AccessGrant, Finding, FirewallAllow, Inventory, RuleId } from '@sentinela/core';
import { evaluate, findAttackPaths, RULE_CATALOG } from '@sentinela/core';

/**
 * O que a orientação de cada regra muda na nuvem, escrito no inventário. Serve para conferir a promessa
 * de `brokenBy`: aplicar a correção e varrer de novo, em vez de confiar no que o caminho declara.
 */

type Fix = (inventory: Inventory, finding: Finding) => Inventory;

const ADMIN = [22, 3389, 23, 445, 2375, 5900, 5985, 5986, 10250, 2049];
const DATABASE = [3306, 5432, 1433, 1521, 27017, 6379, 9200, 2379, 11211];

/** Troca, numa das listas do inventário, só o recurso do achado. */
function patch<K extends 'instances' | 'firewallRules' | 'buckets' | 'databases' | 'auditLogging'>(
  list: K,
  change: (item: Inventory[K][number]) => Partial<Inventory[K][number]>,
): Fix {
  return (inventory, { resource }) => ({
    ...inventory,
    [list]: inventory[list].map((item) => (item.resource.id === resource.id ? { ...item, ...change(item) } : item)),
  });
}

const revoke: Fix = (inventory, { detail }) => ({
  ...inventory,
  grants: inventory.grants.filter(({ member, role }: AccessGrant) => !detail.startsWith(`${member} tem o papel ${role}`)),
});

function withoutPorts(allows: readonly FirewallAllow[], closed: readonly number[]): FirewallAllow[] {
  return allows.map((allow) => {
    const { protocol, ports } = allow;
    // Todo o TCP liberado é a SEN-NET-001, que tem outra correção.
    if (protocol !== 'tcp' || ports === 'all') return allow;
    return {
      protocol,
      ports: closed.reduce(
        (left, port) =>
          left
            .flatMap(({ from, to }) => [{ from, to: Math.min(to, port - 1) }, { from: Math.max(from, port + 1), to }])
            .filter(({ from, to }) => from <= to),
        [...ports],
      ),
    };
  });
}

const FIXES: Readonly<Record<RuleId, Fix>> = {
  'SEN-IAM-001': revoke,
  'SEN-IAM-002': revoke,
  'SEN-IAM-003': revoke,
  'SEN-IAM-004': (inventory, { resource }) => ({
    ...inventory,
    serviceAccountKeys: inventory.serviceAccountKeys.filter((key) => key.resource.id !== resource.id),
  }),
  'SEN-IAM-005': revoke,
  'SEN-NET-001': patch('firewallRules', () => ({ sourceRanges: ['198.51.100.0/24'] })),
  'SEN-NET-002': patch('firewallRules', ({ allows }) => ({ allows: withoutPorts(allows, ADMIN) })),
  'SEN-NET-003': patch('instances', () => ({ hasPublicIp: false, publicIps: [], publicInterfaces: [] })),
  'SEN-NET-004': patch('firewallRules', ({ allows }) => ({ allows: withoutPorts(allows, DATABASE) })),
  'SEN-NET-005': patch('firewallRules', () => ({ logged: true })),
  'SEN-VM-001': patch('instances', () => ({ identity: { email: 'so-desta-maquina@example.com', isDefault: false, fullScope: true } })),
  'SEN-VM-002': patch('instances', () => ({ serialPortEnabled: false })),
  'SEN-VM-003': patch('instances', () => ({ secureBoot: true })),
  'SEN-STO-001': patch('buckets', () => ({ publicGrants: [] })),
  // Com a prevenção imposta, o provedor deixa de listar as concessões públicas.
  'SEN-STO-002': patch('buckets', () => ({ publicAccessPrevention: 'enforced' as const, publicGrants: [] })),
  'SEN-STO-003': patch('buckets', () => ({ uniformAccess: true })),
  'SEN-SQL-001': patch('databases', () => ({ authorizedRanges: [] })),
  'SEN-SQL-002': patch('databases', () => ({ requiresTls: true })),
  'SEN-SQL-003': patch('databases', () => ({ automaticBackups: true })),
  'SEN-LOG-001': patch('auditLogging', () => ({ dataAccessLogged: true, exemptMembers: [] })),
};

export function scan(inventory: Inventory) {
  const findings = evaluate(inventory);
  return { findings, paths: findAttackPaths(inventory, findings) };
}

export function fix(inventory: Inventory, finding: Finding): Inventory {
  const rule = RULE_CATALOG.find(({ id }) => id === finding.ruleId);
  if (rule === undefined) throw new Error(`regra desconhecida: ${finding.ruleId}`);
  return FIXES[rule.id](inventory, finding);
}
