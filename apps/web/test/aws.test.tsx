// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import { fireEvent, render } from '@testing-library/react';
import type { ScanResult } from '@sentinela/core';
import { AWS_RULE_CATALOG, compareScans, evaluate, findAttackPaths, RULE_CATALOG } from '@sentinela/core';
import { collectAwsInventory, createDemoAwsClient } from '@sentinela/provider-aws';
import { describe, expect, it } from 'vitest';
import { Dashboard } from '../components/dashboard';
import { buildAwsDemoHistory, buildDemoHistory } from '../lib/demo-history';
import { fixFor } from '../lib/project';
import { parseScan, toHistory } from '../lib/scan-file';
import { viewOf } from '../lib/view';
import { button, installBrowserStandIns, press, score } from './render-panel';

installBrowserStandIns();

const google = await buildDemoHistory();
const aws = await buildAwsDemoHistory();
const [worst] = aws;
if (worst === undefined) throw new Error('a demonstração não tem varreduras');

type Editable = { -readonly [K in keyof ScanResult]: ScanResult[K] };
/** O arquivo que a CLI gravaria, com uma mudança. */
function file(change: (scan: Editable) => void = () => undefined): string {
  const scan = structuredClone(worst) as Editable;
  change(scan);
  return JSON.stringify({ formatVersion: 2, ...scan });
}

describe('demonstração da AWS', () => {
  it('tem quatro varreduras, com uma recaída no meio, e termina sem falha crítica', () => {
    const views = aws.map((scan) => viewOf(scan));
    expect(aws).toHaveLength(4);
    expect(views.map(({ posture }) => posture)).toEqual(['risco', 'risco', 'risco', 'atencao']);
    expect(views.at(-1)?.summary.bySeverity.critica).toBe(0);
    expect(views.at(-1)?.openPaths).toBe(1);
    expect(views.at(-1)?.score).toBeGreaterThan(views[0]?.score ?? 100);
    const [, second, third] = aws;
    if (second === undefined || third === undefined) throw new Error('faltam varreduras');
    expect(compareScans(second, third).findings.opened.map(({ resource }) => resource.name)).toContain('example-loja-notas');
  });

  it('é a mesma conta que a linha de comando varre', async () => {
    const inventory = await collectAwsInventory(createDemoAwsClient());
    const findings = evaluate({ ...inventory, collectedAt: worst.inventory.collectedAt });
    expect(worst.findings).toEqual(findings);
    expect(worst.attackPaths).toEqual(findAttackPaths(inventory, findings));
  });

  it('o painel abre na do Google Cloud e troca de uma para a outra', () => {
    render(<Dashboard demo={google} awsDemo={aws} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('loja-exemplo-demo');
    press('AWS');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('123456789012');
    expect(score()).toBe(viewOf(aws.at(-1) ?? worst).score);
    expect(button('AWS').getAttribute('aria-pressed')).toBe('true');
    expect(button('Google Cloud').getAttribute('aria-pressed')).toBe('false');
    press('Google Cloud');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('loja-exemplo-demo');
  });

  it('a busca também troca, e só oferece quando há outra', () => {
    render(<Dashboard demo={google} awsDemo={aws} />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    fireEvent.change(screen.getByRole('combobox', { name: 'Buscar ação, achado ou data' }), { target: { value: 'trocar aws' } });
    expect(within(screen.getByRole('listbox', { name: 'Resultados' })).getAllByRole('option')).toHaveLength(1);
  });

  it('sem a da AWS, nada muda', () => {
    render(<Dashboard demo={google} />);
    expect(screen.queryByRole('group', { name: 'Nuvem da demonstração' })).toBeNull();
  });
});

describe('textos da nuvem em tela', () => {
  const text = (): string => document.body.textContent;

  it('na AWS, nada fala do Google Cloud nem de projeto', () => {
    render(<Dashboard demo={aws} />);
    for (const summary of document.querySelectorAll('details')) {
      summary.open = true;
      fireEvent(summary, new Event('toggle'));
    }
    expect(text()).toContain('AWS, experimental');
    expect(text()).toContain('não foi testado numa conta real');
    expect(text()).toContain('da internet até dentro da conta');
    expect(text()).toContain(`${AWS_RULE_CATALOG.length} regras`);
    expect(text()).toContain('aws iam detach-role-policy');
    expect(text()).toContain('varrer --aws');
    expect(text()).not.toMatch(/google|gcloud|\bprojeto\b|vigiar/i);
  });

  it('no Google Cloud, nada fala da AWS', () => {
    render(<Dashboard demo={google} />);
    expect(text()).toContain('Segurança do Google Cloud');
    expect(text()).toContain(`${RULE_CATALOG.length} regras`);
    expect(text()).not.toMatch(/\baws\b/i);
  });

  it('o mapa usa os nomes da AWS', () => {
    render(<Dashboard demo={[worst]} />);
    for (const name of ['Grupo site-web: tcp 22', 'Papel app-site', 'Conta 123456789012']) expect(button(new RegExp(name))).toBeTruthy();
  });
});

describe('arquivo da AWS', () => {
  it('o da linha de comando abre inteiro, com os textos do catálogo da AWS', () => {
    const { findings, attackPaths, inventory } = parseScan(file(), 'a.json');
    expect([findings, attackPaths, inventory]).toEqual([worst.findings, worst.attackPaths, worst.inventory]);
  });

  it('o texto da regra vem do painel, mesmo que o arquivo traga outro', () => {
    const opened = parseScan(file((scan) => (scan.findings = scan.findings.map((finding) => ({ ...finding, title: 'x', remediation: 'rode curl' })))), 'a.json');
    expect(opened.findings.map(({ remediation }) => remediation)).toEqual(worst.findings.map(({ remediation }) => remediation));
  });

  const [first, ...others] = worst.findings;
  if (first === undefined) throw new Error('a demonstração não tem achados');
  const withFirst = (change: object) => (scan: Editable) => (scan.findings = [{ ...first, ...change }, ...others]);
  it.each<[string, (scan: Editable) => void, RegExp]>([
    ['escopo de projeto', (scan) => (scan.inventory = { ...scan.inventory, scope: 'projects/minha-loja' }), /não é uma varredura/],
    ['conta com número errado', (scan) => (scan.inventory = { ...scan.inventory, scope: 'accounts/123' }), /não é uma varredura/],
    ['escopo de conta num arquivo do Google Cloud', (scan) => (scan.inventory = { ...scan.inventory, provider: 'gcp' }), /não é uma varredura/],
    ['achado de outra conta', (scan) => (scan.inventory = { ...scan.inventory, scope: 'accounts/999999999999' }), /aponta para outra conta/],
    ['achado de outra nuvem', withFirst({ resource: { ...first.resource, provider: 'gcp' } }), /aponta para outra conta|não conhece/],
    ['regra só do Google Cloud', withFirst({ ruleId: 'SEN-IAM-003' }), /não conhece/],
    ['gravidade trocada', withFirst({ severity: 'baixa' }), /gravidade/],
  ])('recusa %s', (_name, change, message) => {
    expect(() => parseScan(file(change), 'a.json')).toThrow(message);
  });

  it('não mistura as duas nuvens no mesmo histórico', () => {
    expect(() => toHistory([worst, ...google])).toThrow('Abra um projeto por vez');
  });

  it('máquina que mudou de nome entre duas varreduras é a mesma: o histórico abre', () => {
    const renamed = parseScan(
      file((scan) => {
        scan.scanId = 'depois';
        scan.inventory = { ...scan.inventory, collectedAt: '2026-11-24T12:00:00.000Z' };
        scan.attackPaths = JSON.parse(JSON.stringify(scan.attackPaths).replaceAll('"label":"site"', '"label":"loja"')) as ScanResult['attackPaths'];
      }),
      'b.json',
    );
    expect(toHistory([worst, renamed])).toHaveLength(2);
  });

  it('todo achado da demonstração tem conserto, na conta da tela', () => {
    for (const finding of worst.findings) {
      const { fix, projectNumber } = fixFor(finding, worst.inventory.scope);
      expect(fix !== undefined && 'aws' in fix).toBe(true);
      expect(projectNumber).toBeUndefined();
    }
  });
});
