import { RULE_CATALOG } from '@sentinela/core/browser';
import { describe, expect, it } from 'vitest';
import { coverageOf } from '../lib/coverage';
import { VERSION_1_RULES } from '../lib/rules';
import { findingOf } from './fixture';

const ssh = findingOf('SEN-NET-002', 'ssh');
const rdp = findingOf('SEN-NET-002', 'rdp');
const noFixes: ReadonlySet<string> = new Set();

const cellOf = (rows: ReturnType<typeof coverageOf>, category: string, level: string) =>
  rows.find((r) => r.category === category)?.cells.find((c) => c.level === level);
const statusOf = (rows: ReturnType<typeof coverageOf>, id: string) =>
  rows.flatMap((r) => r.cells.flatMap((c) => c.checks)).find((c) => c.rule.id === id)?.status;

describe('matriz de cobertura', () => {
  it('coloca cada regra do catálogo em uma célula, uma única vez', () => {
    const ids = coverageOf({ findings: [] }, noFixes).flatMap((row) => row.cells.flatMap((cell) => cell.checks.map((c) => c.rule.id)));
    expect(ids.sort()).toEqual(RULE_CATALOG.map((r) => r.id).sort());
  });

  it('conta regras com problema, não achados', () => {
    const cell = cellOf(coverageOf({ findings: [ssh, rdp] }, noFixes), 'rede', 'basico');
    expect(cell?.failing).toBe(1);
    expect(cell?.checks.length).toBeGreaterThan(1);
  });

  it('só dá a regra por corrigida quando todos os achados dela foram marcados', () => {
    expect(statusOf(coverageOf({ findings: [ssh, rdp] }, new Set([ssh.id])), ssh.ruleId)).toBe('problema');
    expect(statusOf(coverageOf({ findings: [ssh, rdp] }, new Set([ssh.id, rdp.id])), ssh.ruleId)).toBe('simulada');
    expect(statusOf(coverageOf({ findings: [] }, noFixes), ssh.ruleId)).toBe('limpa');
  });

  it('a marca tem a cor do pior achado aberto, e não a do catálogo', () => {
    const owner = { ...findingOf('SEN-IAM-002', 'dona'), severity: 'baixa' as const };
    const editor = findingOf('SEN-IAM-002', 'editor');
    const severityOf = (rows: ReturnType<typeof coverageOf>) => rows.flatMap((r) => r.cells.flatMap((c) => c.checks)).find((c) => c.rule.id === owner.ruleId)?.severity;
    expect(severityOf(coverageOf({ findings: [owner] }, noFixes))).toBe('baixa');
    expect(severityOf(coverageOf({ findings: [owner, editor] }, noFixes))).toBe('alta');
    expect(severityOf(coverageOf({ findings: [owner, editor] }, new Set([editor.id])))).toBe('baixa');
  });

  it('num arquivo da versão 1, não dá por limpa uma regra que ainda não existia', () => {
    const old = coverageOf({ findings: [ssh], fromVersion1: true }, noFixes);
    const byStatus = (status: string) => old.flatMap((r) => r.cells.flatMap((c) => c.checks)).filter((c) => c.status === status).map((c) => c.rule.id);
    expect(byStatus('problema')).toEqual([ssh.ruleId]);
    expect([...byStatus('problema'), ...byStatus('limpa')].sort()).toEqual([...VERSION_1_RULES].sort());
    expect(byStatus('ausente')).toHaveLength(RULE_CATALOG.length - VERSION_1_RULES.size);
  });
});
