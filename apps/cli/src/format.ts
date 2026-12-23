import type { AttackPath, Finding, PathNodeKind, PathStep, RuleInfo, ScanResult } from '@sentinela/core';
import {
  AWS_RULE_CATALOG,
  LEVEL_LABEL,
  RULE_CATALOG,
  RULE_LEVELS,
  securityScore,
  SEVERITIES,
  SEVERITY_LABEL,
  summarize,
} from '@sentinela/core';
import { unreadCount, unreadText } from './known.js';
import { clean } from './terminal.js';

/** Largura padrão do terminal. */
const WIDTH = 80;

const KIND_LABEL: Readonly<Record<PathNodeKind, string>> = {
  internet: 'Internet',
  firewall: 'Firewall',
  instance: 'Máquina',
  identity: 'Identidade',
  bucket: 'Bucket',
  database: 'Banco de dados',
  project: 'Projeto',
};

/** Como a AWS chama os mesmos pontos. */
const AWS_KIND_LABEL: Readonly<Record<PathNodeKind, string>> = { ...KIND_LABEL, firewall: 'Grupo de segurança', identity: 'Papel', project: 'Conta' };

export const AWS_NOTICE =
  'O suporte à AWS é experimental e não foi testado numa conta real. Regras da organização (SCP), ACL de rede e rotas não entram na avaliação.';

const RULES_BY_ID: ReadonlyMap<string, RuleInfo> = new Map([...RULE_CATALOG, ...AWS_RULE_CATALOG].map((rule) => [rule.id, rule]));

export function formatReport(result: ScanResult): string {
  const { findings, attackPaths } = result;
  return toText([
    ...header(result),
    ...(attackPaths.length === 0 ? [] : pathsSection(attackPaths, findings, result.inventory.provider === 'aws' ? AWS_KIND_LABEL : KIND_LABEL)),
    ...(findings.length === 0 ? [] : ['', 'ACHADOS', ...findings.flatMap(findingBlock)]),
  ]);
}

export function formatRules(rules: readonly RuleInfo[]): string {
  return toText(
    RULE_LEVELS.flatMap((level) => {
      const ofLevel = rules.filter((rule) => rule.level === level);
      if (ofLevel.length === 0) return [];
      return [`Nível ${LEVEL_LABEL[level].toLowerCase()} (${ofLevel.length})`, ...ofLevel.map(ruleLine), ''];
    }).slice(0, -1),
  );
}

function header(result: ScanResult): string[] {
  const { inventory, findings, attackPaths } = result;
  const unread = unreadCount(result);
  const { total, bySeverity } = summarize(findings);
  return [
    `Sentinela Cloud · ${clean(inventory.scope)} · ${inventory.collectedAt}`,
    ...(inventory.provider === 'aws' ? wrap(AWS_NOTICE) : []),
    total === 0
      ? `Nenhum achado ${unread === 0 ? 'nas regras verificadas' : 'no que foi lido'}.`
      : `${total} achado(s): ${SEVERITIES.map((s) => `${bySeverity[s]} ${SEVERITY_LABEL[s].toLowerCase()}`).join(', ')}`,
    `Pontuação: ${securityScore(findings)} de 100 · Caminhos de ataque: ${attackPaths.length}`,
    ...(unread === 0 ? [] : [`Varredura incompleta: ${unreadText(unread)}. O que há neles não aparece aqui.`]),
  ];
}

type KindLabel = Readonly<Record<PathNodeKind, string>>;

function pathsSection(paths: readonly AttackPath[], findings: readonly Finding[], kindLabel: KindLabel): string[] {
  const byId = new Map(findings.map((finding) => [finding.id, finding]));
  return [
    '',
    'CAMINHOS DE ATAQUE',
    ...wrap('Falhas que, juntas, levam da internet a algo valioso. É o que a configuração permite, não sinal de invasão.'),
    ...paths.flatMap((path) => pathBlock(path, byId, kindLabel)),
  ];
}

function pathBlock(path: AttackPath, findings: ReadonlyMap<string, Finding>, kindLabel: KindLabel): string[] {
  const known = (ids: readonly string[]): Finding[] => ids.flatMap((id) => findings.get(id) ?? []);
  const links = known(path.brokenBy);
  const groups = (path.brokenByTogether ?? []).map((ids) => (ids.every((id) => findings.has(id)) ? known(ids) : [])).filter((group) => group.length > 0);
  // Quando sobra um trecho, corrigir só a identidade não fecha tudo.
  const effect = path.shorter === undefined ? 'fecha' : 'fecha ou encurta';
  return [
    '',
    ...wrap(path.title, `[${SEVERITY_LABEL[path.severity].toUpperCase()}] `),
    ...path.steps.flatMap((step, index) => [...wrap(stepName(step, kindLabel), `  ${index + 1}. `), ...wrap(step.detail, '     ')]),
    ...wrap(path.impact, '  Impacto: '),
    ...(links.length === 0 ? [] : [`  Corrigir qualquer um destes ${effect} o caminho:`]),
    ...links.flatMap(linkLines),
    ...groups.flatMap((group) => [`  Corrigir todos estes, juntos, ${effect} o caminho:`, ...group.flatMap(linkLines)]),
  ];
}

function linkLines({ title, ruleId, resource }: Finding): string[] {
  return wrap(`${title} (${ruleId}) em ${resource.name}`, '    - ');
}

function stepName({ kind, label }: PathStep, kindLabel: KindLabel): string {
  return kind === 'internet' ? kindLabel.internet : `${kindLabel[kind]} ${label}`;
}

function findingBlock(finding: Finding): string[] {
  const { resource } = finding;
  const level = RULES_BY_ID.get(finding.ruleId)?.level;
  const facts = [
    ...(level === undefined ? [] : [`Nível ${LEVEL_LABEL[level].toLowerCase()}`]),
    `NIST ${finding.nistControls.join(', ')}`,
    `LGPD ${finding.lgpdArticles.join(', ')}`,
  ];
  return [
    '',
    `[${SEVERITY_LABEL[finding.severity].toUpperCase()}] ${finding.title} (${finding.ruleId})`,
    ...wrap(resource.location === undefined ? resource.name : `${resource.name} (${resource.location})`, '  Recurso:  '),
    ...wrap(finding.detail, '  Achado:   '),
    ...wrap(finding.remediation, '  Corrigir: '),
    `  ${facts.join(' · ')}`,
  ];
}

function ruleLine({ id, severity, nistControls, title }: RuleInfo): string {
  return `${id.padEnd(11)}  ${SEVERITY_LABEL[severity].padEnd(7)}  ${nistControls.join(', ').padEnd(12)}  ${title}`;
}

/** Quebra entre palavras e alinha a continuação sob o texto. Palavra maior que a linha fica inteira. */
function wrap(text: string, prefix = ''): string[] {
  const indent = ' '.repeat(prefix.length);
  const lines: string[] = [];
  let line = '';
  for (const word of clean(text).split(' ')) {
    if (line !== '' && prefix.length + line.length + 1 + word.length > WIDTH) {
      lines.push(line);
      line = word;
    } else {
      line = line === '' ? word : `${line} ${word}`;
    }
  }
  return [...lines, line].map((content, index) => `${index === 0 ? prefix : indent}${content}`);
}

function toText(lines: readonly string[]): string {
  return `${lines.join('\n')}\n`;
}
