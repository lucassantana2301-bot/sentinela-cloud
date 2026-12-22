import { expect, it } from 'vitest';
import type { Finding, Severity } from '@sentinela/core';
import { diffFindings, securityScore } from '@sentinela/core';

const finding = (id: string, severity: Severity): Finding => ({
  id, severity, ruleId: 'r', title: 't', detail: 'd', remediation: 'c', nistControls: [], lgpdArticles: [],
  resource: { provider: 'gcp', kind: 'project', id: 'p', name: 'p' },
});

it('desconta o peso de cada gravidade e não passa de zero', () => {
  expect(securityScore([])).toBe(100);
  expect(securityScore([finding('a', 'critica'), finding('b', 'alta'), finding('c', 'media'), finding('d', 'baixa')])).toBe(65);
  expect(securityScore(Array.from({ length: 9 }, (_, i) => finding(String(i), 'critica')))).toBe(0);
});

it('separa achados novos dos corrigidos', () => {
  const diff = diffFindings([finding('a', 'alta'), finding('b', 'alta')], [finding('b', 'alta'), finding('c', 'alta')]);
  expect(diff.opened.map((f) => f.id)).toEqual(['c']);
  expect(diff.fixed.map((f) => f.id)).toEqual(['a']);
});
