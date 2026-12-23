import type {
  ComputeInstance,
  DatabaseInstance,
  FirewallRule,
  Inventory,
  IpVersion,
  PortRange,
  PublicInterface,
} from './model.js';
import { IP_VERSIONS } from './model.js';
import { mergeRanges, subtractRanges, tcpRanges } from './ports.js';
import type { AddressSpan } from './ranges.js';
import { coversInternet, isInternet, publicSpans, spansOf, subtractSpans, wholeEights } from './ranges.js';

function handlesIngress(rule: FirewallRule): boolean {
  return !rule.disabled && rule.direction === 'ingress';
}

/** A regra trata do tráfego que vem da internet, para liberar ou para bloquear. */
export function openToInternet(rule: FirewallRule): boolean {
  return handlesIngress(rule) && coversInternet(rule.sourceRanges);
}

export function databaseOpenToInternet({ hasPublicIp, authorizedRanges }: DatabaseInstance): boolean {
  return hasPublicIp && coversInternet(authorizedRanges);
}

/** Uma máquina que a internet alcança por uma regra de firewall. */
export interface Exposure {
  readonly rule: FirewallRule;
  readonly vm: ComputeInstance;
  /** Portas TCP abertas, já sem as que outra regra bloqueia. */
  readonly ports: readonly PortRange[];
}

/** A regra com as contas que não dependem da máquina já feitas. */
interface IngressRule {
  readonly rule: FirewallRule;
  /** Origens da internet, só nas versões de IP em que a regra abre para ela. */
  readonly opens: Readonly<Record<IpVersion, readonly AddressSpan[] | undefined>>;
  /** Os /8 públicos que as origens pegam inteiros. */
  readonly eights: readonly AddressSpan[];
  /** Todas as origens da regra: é o que um bloqueio dela cobre. */
  readonly sources: Readonly<Record<IpVersion, readonly AddressSpan[]>>;
  readonly allowed: readonly PortRange[];
  readonly denied: readonly PortRange[];
}

/**
 * Vale para as regras de firewall da rede. Políticas de firewall, da organização ou da rede, não são lidas:
 * se uma delas bloquear ou liberar antes, o alcance real é outro.
 */
export function internetExposures({ instances, firewallRules }: Inventory): Exposure[] {
  const candidates = firewallRules.filter(handlesIngress).map(prepare);
  return instances
    .filter((vm) => vm.hasPublicIp)
    .flatMap((vm) => {
      const rules = candidates.filter(({ rule }) => targets(rule, vm));
      return rules.map((candidate) => ({ rule: candidate.rule, vm, ports: reachablePorts(vm, candidate, rules) }));
    })
    .filter(({ ports }) => ports.length > 0);
}

function prepare(rule: FirewallRule): IngressRule {
  const eights = wholeEights(rule.sourceRanges);
  const opens = (version: IpVersion): AddressSpan[] | undefined => {
    const spans = publicSpans(rule.sourceRanges, version);
    return isInternet(spans, version, eights) ? spans : undefined;
  };
  return {
    rule,
    eights,
    opens: { ipv4: opens('ipv4'), ipv6: opens('ipv6') },
    sources: { ipv4: spansOf(rule.sourceRanges, 'ipv4'), ipv6: spansOf(rule.sourceRanges, 'ipv6') },
    allowed: mergeRanges(tcpRanges(rule.allows)),
    denied: mergeRanges(tcpRanges(rule.denies)),
  };
}

function targets({ targetTags, targetServiceAccounts }: FirewallRule, vm: ComputeInstance): boolean {
  if (targetTags.length === 0 && targetServiceAccounts.length === 0) return true;
  return (
    targetTags.some((tag) => vm.tags.includes(tag)) ||
    (vm.identity !== undefined && targetServiceAccounts.includes(vm.identity.email))
  );
}

/**
 * Cada placa é avaliada à parte, só com as regras da rede dela: um bloqueio em outra rede não protege esta. E cada
 * versão de IP também: bloquear 0.0.0.0/0, por exemplo, não fecha a entrada por IPv6.
 */
function reachablePorts(vm: ComputeInstance, open: IngressRule, rules: readonly IngressRule[]): PortRange[] {
  if (open.allowed.length === 0) return [];
  const { network, priority } = open.rule;
  const versions = new Set(interfacesOf(vm).filter((nic) => nic.network === network).flatMap((nic) => nic.versions));
  const blocking = rules.filter(
    // Não dá para saber se o destino é esta máquina: na dúvida, o bloqueio não conta e o risco aparece.
    ({ rule, denied }) => denied.length > 0 && rule.limitedDestination !== true && rule.network === network && rule.priority <= priority,
  );
  return mergeRanges(
    IP_VERSIONS.filter((version) => versions.has(version)).flatMap((version) => {
      const sources = open.opens[version];
      return sources === undefined ? [] : portsLeft(open, sources, version, blocking);
    }),
  );
}

/** Uma porta segue aberta se, tirado o que cada bloqueio cobre nela, ainda sobra uma internet de origens. */
function portsLeft(
  { allowed, eights }: IngressRule,
  sources: readonly AddressSpan[],
  version: IpVersion,
  blocking: readonly IngressRule[],
): PortRange[] {
  return pieces(allowed, blocking.flatMap(({ denied }) => denied)).filter((piece) => {
    const blocked = blocking.filter(({ denied }) => subtractRanges([piece], denied).length === 0);
    const left = blocked.reduce<readonly AddressSpan[]>((spans, rule) => subtractSpans(spans, rule.sources[version]), sources);
    return isInternet(left, version, eights);
  });
}

/** Corta as faixas nos limites das bloqueadas: cada pedaço fica inteiro dentro ou inteiro fora de cada bloqueio. */
function pieces(allowed: readonly PortRange[], denied: readonly PortRange[]): PortRange[] {
  const starts = [...new Set(denied.flatMap(({ from, to }) => [from, to + 1]))].sort((a, b) => a - b);
  return allowed.flatMap(({ from, to }) => {
    const cuts = [from, ...starts.filter((start) => start > from && start <= to)];
    return cuts.map((start, i) => ({ from: start, to: (cuts[i + 1] ?? to + 1) - 1 }));
  });
}

function interfacesOf({ publicInterfaces, networks, publicIps }: ComputeInstance): readonly PublicInterface[] {
  return publicInterfaces ?? networks.map((network) => ({ network, versions: versionsOf(publicIps) }));
}

/** Sem endereço conhecido, a máquina está desligada com IP efêmero, que é IPv4. */
function versionsOf(publicIps: readonly string[]): IpVersion[] {
  if (publicIps.length === 0) return ['ipv4'];
  return [...new Set(publicIps.map((ip): IpVersion => (ip.includes(':') ? 'ipv6' : 'ipv4')))];
}
