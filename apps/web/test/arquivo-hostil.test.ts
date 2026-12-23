import { remediationForFinding } from '@sentinela/core/browser';
import { describe, expect, it } from 'vitest';
import { fixAsText, readyFixAsText } from '../lib/finding-text';
import { parseScan, toHistory } from '../lib/scan-file';
import { viewOf } from '../lib/view';
import { findingOf, longPath, pathOf, scanOf } from './fixture';

const AT = '2026-12-01T12:00:00.000Z';
const NEXT = '2026-12-02T12:00:00.000Z';
const ssh = findingOf('SEN-NET-002', 'ssh');
const owner = { ...findingOf('SEN-IAM-002', 'dona'), detail: 'user:dona@example.com tem o papel roles/owner, que dá controle amplo sobre projeto.' };
const path = pathOf('p', 'alta', [ssh]);
const { whole, start } = longPath([ssh]);
const read = (scan: object, name = 'prova.json') => parseScan(JSON.stringify({ formatVersion: 2, ...scan }), name);
const steps = (count: number, label: (i: number) => string) =>
  Array.from({ length: count }, (_, i) => ({ kind: i === 0 ? ('internet' as const) : ('project' as const), label: label(i), detail: 'x' }));

describe('arquivo hostil', () => {
  it.each([
    ['3000 etapas iguais, que travavam a aba', scanOf('s', AT, [ssh], [{ ...path, steps: steps(3000, () => 'a') }])],
    ['etapas demais', scanOf('s', AT, [ssh], [{ ...path, steps: steps(60, String) }])],
    ['caminho que volta ao mesmo ponto', scanOf('s', AT, [ssh], [{ ...path, steps: [...path.steps, ...path.steps] }])],
    ['caminho que não começa na internet', scanOf('s', AT, [ssh], [{ ...path, steps: path.steps.toReversed() }])],
    ['texto gigante', scanOf('s', AT, [{ ...ssh, detail: 'A'.repeat(100_000) }])],
    ['achados com o mesmo ID', scanOf('s', AT, [ssh, { ...ssh, detail: 'outro' }])],
    ['caminhos com o mesmo ID', scanOf('s', AT, [ssh], [path, path])],
    ['trecho curto com o ID de outro caminho', scanOf('s', AT, [ssh], [whole, start])],
    ['caminho que cita achado ausente', scanOf('s', AT, [], [path])],
    ['grupo que cita achado ausente', scanOf('s', AT, [ssh], [{ ...path, brokenByTogether: [[ssh.id, 'fantasma']] }])],
    ['trecho curto que não é mais curto', scanOf('s', AT, [ssh], [{ ...start, id: 'x', shorter: start }])],
    ['ID com caractere invisível', scanOf('s\u200B', AT, [])],
    ['data anterior ao Sentinela', scanOf('s', '1999-01-01T00:00:00.000Z', [])],
  ])('recusa %s', (_, scan) => {
    expect(() => read(scan)).toThrow('prova.json');
  });

  it('recusa data no futuro e diz o motivo, mas tolera um relógio um pouco adiantado', () => {
    expect(() => read(scanOf('s', '2099-01-01T00:00:00.000Z', []))).toThrow('data no futuro');
    expect(read(scanOf('s', new Date(Date.now() + 60_000).toISOString(), [])).findings).toEqual([]);
  });

  it.each(['vitima', 'projects/vit\u200Bima', 'projects/vit\u0456ma', 'projects/vitima (pode trocar)'])('recusa o projeto %j', (scope) => {
    const scan = scanOf('s', AT, []);
    expect(() => read({ ...scan, inventory: { ...scan.inventory, scope } })).toThrow('não é uma varredura');
  });

  it('título, controles e orientação vêm do catálogo, não do arquivo', () => {
    const [finding] = read(scanOf('s', AT, [{ ...ssh, title: 'Tudo certo', remediation: 'outro texto', nistControls: ['XX-1'], lgpdArticles: [] }])).findings;
    expect(finding).toEqual(ssh);
  });

  it('recusa gravidade que a regra não tem, para cima ou para baixo', () => {
    expect(() => read(scanOf('s', AT, [{ ...ssh, severity: 'baixa' }]))).toThrow('a gravidade de um achado não é a da regra');
    expect(() => read(scanOf('s', AT, [{ ...ssh, severity: 'critica' }]))).toThrow('a gravidade de um achado não é a da regra');
  });

  it('mantém a gravidade menor que o motor dá à única pessoa dona, e só a ela', () => {
    expect(read(scanOf('s', AT, [{ ...owner, severity: 'baixa' }])).findings[0]?.severity).toBe('baixa');
    expect(read(scanOf('s', AT, [owner])).findings[0]?.severity).toBe('alta');
    const low = { ...owner, severity: 'baixa' as const };
    const editor = { ...low, id: 'editor', detail: owner.detail.replace('roles/owner', 'roles/editor') };
    expect(read(scanOf('s', AT, [low, editor])).findings).toHaveLength(2);
    expect(() => read(scanOf('s', AT, [editor]))).toThrow('a gravidade');
    expect(() => read(scanOf('s', AT, [low, { ...owner, id: 'outra', detail: owner.detail.replace('dona@', 'outra@') }]))).toThrow('a gravidade');
    expect(() => read(scanOf('s', AT, [low, { ...editor, detail: editor.detail.replace('dona@', 'outra@') }]))).toThrow('a gravidade');
  });

  it('recusa regra desconhecida com uma mensagem que diz o que fazer', () => {
    expect(() => read(scanOf('s', AT, [{ ...ssh, ruleId: 'SEN-NOVA-999' }]))).toThrow('atualize o painel');
  });

  describe('achado de outro projeto', () => {
    const at = (id: string, detail = ssh.detail) => ({ ...ssh, detail, resource: { ...ssh.resource, id } });
    const key = (email: string) => ({ ...findingOf('SEN-IAM-004', 'k'), detail: `A chave é um arquivo que vale como senha de ${email}. Foi criada há 400 dias.`, resource: { ...ssh.resource, kind: 'service-account-key' as const, id: '//iam.googleapis.com/projects/projeto-teste/serviceAccounts/1/keys/a' } });

    it('é recusado: o conserto mudaria coisas lá', () => {
      expect(() => read(scanOf('s', AT, [at('//compute.googleapis.com/projects/vitima/global/firewalls/ssh')]))).toThrow('aponta para outro projeto');
      expect(() => read(scanOf('s', AT, [key('robo@vitima.iam.gserviceaccount.com')]))).toThrow('aponta para outro projeto');
    });

    it('não confunde o mesmo projeto, o número dele, um bucket nem uma conta padrão', () => {
      const same = ['//compute.googleapis.com/projects/projeto-teste/global/firewalls/ssh', '//compute.googleapis.com/projects/123456789012/global/firewalls/ssh', '//storage.googleapis.com/fotos'];
      for (const id of same) expect(read(scanOf('s', AT, [at(id)])).findings).toHaveLength(1);
      for (const email of ['robo@projeto-teste.iam.gserviceaccount.com', '123456789012-compute@developer.gserviceaccount.com']) expect(read(scanOf('s', AT, [key(email)])).findings).toHaveLength(1);
    });
  });

  it('quem cola o texto inteiro no terminal só roda os comandos do conserto', () => {
    const hostile = { ...findingOf('SEN-STO-002', 'x'), resource: { provider: 'gcp' as const, kind: 'bucket' as const, id: '//storage.googleapis.com/x', name: 'x; touch PWN #\n$(touch PWN)`id`', location: 'us\u2028touch PWN' } };
    const fix = remediationForFinding(hostile);
    if (fix === undefined) throw new Error('sem conserto');
    const text = readyFixAsText(hostile, fix);
    const runs = text.split(/[\n\r\u2028]/).filter((line) => line !== '' && !line.startsWith('#'));
    expect(runs).toEqual([...fix.gcloud.map(({ command }) => command), fix.verify.command].join('\n').split('\n').filter(Boolean));
    // O zsh não aceita comentário digitado: nem depois do "#" pode haver sinal que comece outro comando.
    const [, resource = ''] = text.split('\n');
    expect(resource).toMatch(/^# Recurso: x_ touch PWN/);
    expect(resource).not.toMatch(/[;&|`$()<>]/);
  });

  it('mostra o caractere escondido na tela e no texto copiado, sem quebrar a linha', () => {
    const [finding] = read(scanOf('s', AT, [{ ...ssh, detail: 'a\u202Eb\u200Bc\u001Bd\ne\u00ADf\uFE0Fg', resource: { ...ssh.resource, name: 'x\r\nrm -rf' } }])).findings;
    expect(finding?.detail).toBe('a[U+202E]b[U+200B]c[U+001B]d[U+000A]e[U+00AD]f[U+FE0F]g');
    const copied = finding === undefined ? '' : fixAsText(finding);
    expect(copied.split('\n')).toHaveLength(5);
    expect(copied).toContain('Recurso: x[U+000D][U+000A]rm -rf');
  });

  it('o nome do arquivo não disfarça a mensagem de erro', () => {
    expect(() => parseScan('oi', `${'a'.repeat(300)}\u202Egpj.json`)).toThrow(/^a{40}….{15} não é um JSON válido\.$/);
  });

  it('guarda o que o motor passou a mandar: não lidos, partes abertas e o que sobra do caminho', () => {
    const scan = scanOf('s', AT, [{ ...ssh, exposes: ['SSH (22)'] }], [{ ...whole, brokenByTogether: [[ssh.id]], steps: whole.steps.map((step) => ({ ...step, resourceId: `//x/${step.label}` })) }]);
    const full = { ...scan, inventory: { ...scan.inventory, unread: [{ id: '//b', name: 'b', kind: 'bucket' as const, part: 'access-policy' as const }] } };
    expect(read(full)).toEqual(full);
  });
});

describe('versão do formato', () => {
  const clean = scanOf('s', AT, []);

  it.each([[3], [99], [Number.MAX_SAFE_INTEGER]])('recusa a versão %d, mais nova, e manda atualizar, mesmo que o resto tenha mudado', (formatVersion) => {
    expect(() => read({ formatVersion, novidade: true })).toThrow('versão mais nova do Sentinela. Atualize o painel');
  });

  it.each([['2'], [0], [-2], [2.5], [1e300], [null], [true], [[2]], [{ valueOf: 2 }]])('recusa a versão falsa %j', (formatVersion) => {
    expect(() => read({ ...clean, formatVersion })).toThrow('ou foi alterado');
  });

  it('sem versão, ou na 1, a lista vazia de caminhos não vira ambiente limpo', () => {
    for (const formatVersion of [undefined, 1]) {
      const scan = read({ ...clean, formatVersion });
      expect(scan.fromVersion1).toBe(true);
      expect(viewOf(scan).posture).toBe('parcial');
    }
    expect(viewOf(read(clean)).posture).toBe('ordem');
  });

  it('sem versão, um caminho que o arquivo traz não some', () => {
    expect(viewOf(read({ ...scanOf('s', AT, [ssh], [path]), formatVersion: undefined })).openPaths).toBe(1);
  });

  it('recusa arquivo que diz ser da versão 2 e não traz os caminhos', () => {
    expect(() => read({ ...clean, attackPaths: undefined })).toThrow('ou foi alterado');
  });

  it('aceita a marca de aviso não entregue, que não diz respeito ao painel', () => {
    expect(read({ ...clean, alertUndelivered: true })).toEqual(clean);
  });

  it('o mesmo arquivo sem a versão não substitui o verdadeiro em silêncio', () => {
    expect(() => toHistory([read(clean), read({ ...clean, formatVersion: undefined })])).toThrow('Nada foi trocado');
  });
});

describe('histórico com arquivos que não combinam', () => {
  it('não troca uma varredura por outra de mesmo scanId', () => {
    expect(() => toHistory([scanOf('igual', AT, [ssh]), scanOf('igual', AT, [])])).toThrow('Nada foi trocado');
    expect(toHistory([scanOf('igual', AT, [ssh]), scanOf('igual', AT, [ssh])])).toHaveLength(1);
  });

  it('não aceita o mesmo ID para achados ou caminhos diferentes entre varreduras', () => {
    const other = { ...findingOf('SEN-NET-001', 'fw'), id: ssh.id };
    expect(() => toHistory([scanOf('a', AT, [ssh]), scanOf('b', NEXT, [other])])).toThrow('mesmo código');
    const elsewhere = { ...pathOf('q', 'alta', [ssh]), id: path.id };
    expect(() => toHistory([scanOf('a', AT, [ssh], [path]), scanOf('b', NEXT, [ssh], [elsewhere])])).toThrow('mesmo código');
  });
});
