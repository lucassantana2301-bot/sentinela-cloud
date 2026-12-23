/**
 * Confere docs/rastreabilidade.json contra os requisitos, o código e os testes. Sem dependências.
 *
 *   node scripts/check-traceability.mjs             confere e sai com 1 se algo não bate
 *   node scripts/check-traceability.mjs --escrever  antes de conferir, regrava docs/rastreabilidade.md
 *
 * Garante que o teste citado existe e não está desligado. Se ele passa, quem diz é o `npm test` ou, nos de `e2e/`,
 * o `npm run test:e2e`.
 */
import console from 'node:console';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const REQUIREMENTS = 'docs/requisitos.md';
const TRACE = 'docs/rastreabilidade.json';
const TABLE = 'docs/rastreabilidade.md';
const CATALOG = 'packages/core/src/catalog.ts';
const AWS_CATALOG = 'packages/core/src/catalog-aws.ts';

/** Chave digitada errado sumiria em silêncio, e com ela uma lacuna. */
const KEYS = new Set(['id', 'rules', 'code', 'tests', 'gap']);

/** Texto provisório. "TODO" só em maiúsculas: "todo" é palavra comum em português. */
const DRAFT = /PLACEHOLDER|\b(?:TODO|FIXME|TBD|WIP)\b|[Ll]orem ipsum|\b[Aa] (?:definir|preencher)\b/;
/** Mais curto que isto não explica: é um "depois" ou um "n/a". */
const MIN_GAP_LENGTH = 20;

const TEST_CALL = /^[ \t]*(it|test|describe)((?:\.\w+)*)/gm;
/** Em `it('título', …)`, o primeiro argumento. Em `it.each(tabela)('título', …)`, o da segunda chamada. */
const TEST_TITLE = /^(?:\s*(?:it|test)(?:\.\w+)*|[\s\S]*?\))\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1\s*,/;
const DISABLED = /\.(?:skip|todo|fails|fixme|fail)\b/;
/** Desligam testes sem que o título deles mude. No Playwright, `test.skip()` sem título desliga o teste ou o arquivo em volta. */
const DISABLES_OTHERS = /^[ \t]*(?:(?:test\.)?describe\.(?:skip|fixme|only)\b|(?:it|test)\.only\b|test\.(?:skip|fixme|fail)\((?!\s*['"`]))/m;

const LOCAL_LINK = /\]\((?!https?:|#)([^)#\s]+)/g;
/** Em qualquer documento: **Pendente (REQ-HON-04):** o que falta. */
const PENDING = /\*\*Pendente \(([^)]*)\)/g;

const read = (path) => readFileSync(join(ROOT, path), 'utf8');
const exists = (path) => existsSync(join(ROOT, path));
const repeated = (values) => [...new Set(values.filter((value, index) => values.indexOf(value) !== index))];

function readRequirements() {
  const requirements = [];
  let section = '';
  for (const line of read(REQUIREMENTS).split('\n')) {
    section = /^## (.+)$/.exec(line)?.[1] ?? section;
    const [, id, title] = /^### (REQ-[A-Z]{3}-\d{2})\. (.+)$/.exec(line) ?? [];
    if (id !== undefined) requirements.push({ id, title, section });
  }
  return requirements;
}

const parsedTests = new Map();

/** Testes de um arquivo, ou undefined se ele não existe. O trecho de cada um vai até a chamada seguinte. */
function testsIn(file) {
  if (!parsedTests.has(file)) parsedTests.set(file, exists(file) ? parseTests(read(file)) : undefined);
  return parsedTests.get(file);
}

function parseTests(source) {
  const calls = [...source.matchAll(TEST_CALL)];
  return calls.flatMap(({ index, 1: kind, 2: modifiers }, position) => {
    const text = source.slice(index, calls[position + 1]?.index);
    const match = kind === 'describe' ? null : TEST_TITLE.exec(text);
    if (match === null) return [];
    return [{ title: match[2].replace(/\\(.)/g, '$1'), table: match[0], text, disabled: DISABLED.test(modifiers) }];
  });
}

/** `case` escolhe uma linha da tabela, quando o título sozinho ("%s") não diz o que se testa. */
function findTests({ file, title, case: row }) {
  const inTable = (table) => row === undefined || ["'", '"', '`'].some((quote) => table.includes(`${quote}${row}${quote}`));
  return (testsIn(file) ?? []).filter((test) => test.title === title && inTable(test.table));
}

/** O nome que o vitest mostra. */
function testName({ title, case: row }) {
  return row === undefined ? title : title.replace(/%[sdij]/, () => row);
}

function testProblems(cited) {
  const { file } = cited;
  if (testsIn(file) === undefined) return [`arquivo de teste não existe: ${file}`];
  const found = findTests(cited);
  if (found.length === 0) return [`teste não encontrado em ${file}: "${testName(cited)}"`];
  return found.every(({ disabled }) => disabled) ? [`teste desligado em ${file}: "${testName(cited)}"`] : [];
}

function codeProblems({ file, symbol }) {
  if (!exists(file)) return [`arquivo não existe: ${file}`];
  if (symbol === undefined || new RegExp(`\\b${symbol}\\b`).test(read(file))) return [];
  return [`${symbol} não aparece em ${file}`];
}

function gapProblems(gap) {
  if (DRAFT.test(gap)) return [`a lacuna tem texto provisório: "${gap}"`];
  return String(gap).trim().length < MIN_GAP_LENGTH ? [`a lacuna não explica o que falta: "${gap}"`] : [];
}

function requirementProblems(entry, ruleIds) {
  const { rules = [], code = [], tests = [], gap } = entry;
  return [
    ...Object.keys(entry).filter((key) => !KEYS.has(key)).map((key) => `chave desconhecida: ${key}`),
    ...(gap === undefined && tests.length === 0 ? ['não tem teste. Cite um ou escreva a lacuna em "gap"'] : []),
    ...(gap === undefined && code.length === 0 ? ['não tem código. Cite um ou escreva a lacuna em "gap"'] : []),
    ...(gap === undefined ? [] : gapProblems(gap)),
    ...rules.filter((rule) => !ruleIds.includes(rule)).map((rule) => `regra fora do catálogo: ${rule}`),
    ...code.flatMap(codeProblems),
    ...tests.flatMap(testProblems),
  ];
}

/** Não basta o requisito listar a regra: um teste citado por ele precisa mencionar o ID dela. */
function isRuleCovered(rule, trace) {
  return trace.some(
    ({ rules = [], tests = [] }) => rules.includes(rule) && tests.some((cited) => findTests(cited).some(({ text }) => text.includes(rule))),
  );
}

function traceProblems(requirements, trace, ruleIds) {
  const documented = requirements.map(({ id }) => id);
  const traced = trace.map(({ id }) => id);
  const testFiles = [...new Set(trace.flatMap(({ tests = [] }) => tests.map(({ file }) => file)))].filter(exists);
  return [
    ...(documented.length === 0 ? [`${REQUIREMENTS}: nenhum requisito encontrado`] : []),
    ...(ruleIds.length === 0 ? [`${CATALOG}: nenhuma regra encontrada`] : []),
    ...repeated(documented).map((id) => `${id}: repetido em ${REQUIREMENTS}`),
    ...repeated(traced).map((id) => `${id}: repetido em ${TRACE}`),
    ...documented.filter((id) => !traced.includes(id)).map((id) => `${id}: falta em ${TRACE}`),
    ...traced.filter((id) => !documented.includes(id)).map((id) => `${id}: falta em ${REQUIREMENTS}`),
    ...trace.flatMap((entry) => requirementProblems(entry, ruleIds).map((problem) => `${entry.id}: ${problem}`)),
    ...ruleIds.filter((rule) => !isRuleCovered(rule, trace)).map((rule) => `${rule}: nenhum requisito a cobre com um teste que cite o ID dela`),
    ...testFiles.filter((file) => DISABLES_OTHERS.test(read(file))).map((file) => `${file}: tem describe.skip, .only ou test.skip() sem título, que desligam testes`),
  ];
}

/** Documento envelhece em silêncio: rascunho esquecido, link quebrado, "Pendente" que já foi resolvido. */
function documentProblems(trace) {
  const open = new Set(trace.filter(({ gap }) => gap !== undefined).map(({ id }) => id));
  const written = readdirSync(join(ROOT, 'docs'), { recursive: true }).map((path) => join('docs', path));
  const documents = [...written, 'SECURITY.md', 'CONTRIBUTING.md'].filter((path) => path.endsWith('.md') && path !== join(TABLE) && exists(path));
  return documents.flatMap((path) =>
    read(path)
      .split('\n')
      .flatMap((line, index) => lineProblems(line, dirname(path), open).map((problem) => `${path}:${index + 1}: ${problem}`)),
  );
}

function lineProblems(line, folder, open) {
  const links = [...line.matchAll(LOCAL_LINK)].map(([, target]) => target);
  const pending = [...line.matchAll(PENDING)].flatMap(([, ids]) => ids.split(/, | e /));
  return [
    ...(DRAFT.test(line) ? ['texto provisório'] : []),
    ...links.filter((target) => !exists(join(folder, target))).map((target) => `link quebrado: ${target}`),
    ...pending.filter((id) => !open.has(id)).map((id) => `diz que ${id} está pendente, mas ele não tem lacuna em ${TRACE}`),
  ];
}

/** Calculada, para ninguém declarar "coberto" à mão. */
function situationOf({ code = [], tests = [], gap }) {
  if (gap === undefined) return 'Coberto';
  if (tests.length > 0) return 'Em parte';
  return code.length > 0 ? 'Sem teste' : 'Não atendido';
}

function renderTable(requirements, trace) {
  const rows = requirements.flatMap(({ id, title, section }) => {
    const entry = trace.find((candidate) => candidate.id === id);
    return entry === undefined ? [] : [{ ...entry, title, section, situation: situationOf(entry) }];
  });
  const total = (situation) => rows.filter((row) => row.situation === situation).length;
  const gaps = rows.filter(({ gap }) => gap !== undefined);
  const sections = [...new Set(rows.map(({ section }) => section))];
  return `${[
    '# Rastreabilidade',
    '',
    '<!-- Gerado de rastreabilidade.json por scripts/check-traceability.mjs --escrever. Não edite à mão. -->',
    '',
    'Liga cada [requisito](requisitos.md) ao código que o cumpre e ao teste que o prova.',
    '',
    `São ${rows.length} requisitos: ${total('Coberto')} cobertos, ${total('Em parte')} em parte, ${total('Sem teste')} sem teste e ${total('Não atendido')} não atendidos.`,
    '',
    '## Lacunas abertas',
    '',
    ...(gaps.length === 0 ? ['Nenhuma.'] : markdownTable(['Requisito', 'Situação', 'O que falta'], gaps.map((row) => [linkTo(row), row.situation, row.gap]))),
    ...sections.flatMap((section) => [
      '',
      `## ${section}`,
      '',
      ...markdownTable(
        ['Requisito', 'Código', 'Testes'],
        rows.filter((row) => row.section === section).map((row) => [
          [linkTo(row), ...(row.rules ?? [])].join('<br>'),
          (row.code ?? []).map(({ file, symbol }) => `${fileLink(file)}${symbol === undefined ? '' : ` \`${symbol}\``}`).join('<br>') || 'Nenhum',
          renderTests(row.tests ?? []) || 'Nenhum',
        ]),
      ),
    ]),
  ].join('\n')}\n`;
}

function renderTests(tests) {
  const files = [...new Set(tests.map(({ file }) => file))];
  return files.map((file) => [fileLink(file), ...tests.filter((cited) => cited.file === file).map((cited) => `“${testName(cited)}”`)].join('<br>')).join('<br>');
}

function markdownTable(header, rows) {
  const line = (cells) => `| ${cells.map((cell) => cell.replaceAll('|', '\\|')).join(' | ')} |`;
  return [line(header), line(header.map(() => '---')), ...rows.map(line)];
}

function fileLink(file) {
  return `[${file.split('/').at(-1)}](../${file})`;
}

/** Mesma âncora que o GitHub cria para o título. */
function linkTo({ id, title }) {
  const anchor = `${id}. ${title}`.toLowerCase().replace(/[^\p{L}\p{M}\p{N}_ -]/gu, '').replaceAll(' ', '-');
  return `[${id}](requisitos.md#${anchor})<br>${title}`;
}

function main() {
  const requirements = readRequirements();
  const { requirements: trace } = JSON.parse(read(TRACE));
  const ruleIds = [...new Set((read(CATALOG) + read(AWS_CATALOG)).match(/\bSEN-[A-Z]+-\d{3}\b/g))];

  const table = renderTable(requirements, trace);
  if (process.argv.includes('--escrever')) writeFileSync(join(ROOT, TABLE), table);
  const problems = [...traceProblems(requirements, trace, ruleIds), ...documentProblems(trace)];
  if (!exists(TABLE) || read(TABLE) !== table) problems.push(`${TABLE}: desatualizado. Rode com --escrever`);

  const citations = trace.reduce((sum, { tests = [] }) => sum + tests.length, 0);
  console.log(`${requirements.length} requisitos, ${ruleIds.length} regras, ${citations} testes citados.`);
  const gaps = trace.filter(({ gap }) => gap !== undefined);
  if (gaps.length > 0) console.log(`\n${gaps.length} lacunas abertas, com exceção escrita em ${TRACE}:`);
  for (const entry of gaps) console.log(`  ${entry.id}  ${situationOf(entry)}. ${entry.gap}`);

  if (problems.length === 0) {
    console.log('\nTudo confere, fora as lacunas acima.');
    return;
  }
  console.error(`\n${problems.length} problema(s):\n${problems.map((problem) => `  ${problem}`).join('\n')}`);
  process.exitCode = 1;
}

main();
