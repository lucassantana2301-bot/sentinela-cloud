import type { FirewallAllow, FirewallRule } from './model.js';

/** Portas de administração remota: SSH e RDP. */
export const ADMIN_PORTS: readonly { readonly port: number; readonly label: string }[] = [
  { port: 22, label: 'SSH (22)' },
  { port: 3389, label: 'RDP (3389)' },
];

const INTERNET_RANGES = new Set(['0.0.0.0/0', '::/0']);

export function openToInternet(rule: FirewallRule): boolean {
  return (
    !rule.disabled &&
    rule.direction === 'ingress' &&
    rule.sourceRanges.some((range) => INTERNET_RANGES.has(range.trim()))
  );
}

/** Libera todo o tráfego: protocolo "all", ou TCP sem restrição de porta. */
export function allowsEverything(allow: FirewallAllow): boolean {
  const protocol = allow.protocol.toLowerCase();
  if (protocol === 'all') return true;
  return protocol === 'tcp' && (allow.ports === 'all' || coversFullRange(allow));
}

function coversFullRange(allow: FirewallAllow): boolean {
  return allow.ports !== 'all' && allow.ports.some((r) => r.from <= 1 && r.to >= 65535);
}

export function exposedAdminPorts(rule: FirewallRule): string[] {
  const exposed = new Set<string>();
  for (const allow of rule.allows) {
    if (allow.protocol.toLowerCase() !== 'tcp' || allow.ports === 'all') continue;
    for (const { port, label } of ADMIN_PORTS) {
      if (allow.ports.some((range) => port >= range.from && port <= range.to)) exposed.add(label);
    }
  }
  return [...exposed];
}
