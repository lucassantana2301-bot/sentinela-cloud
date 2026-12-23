import type { AttackPath, Finding } from '@sentinela/core/browser';
import { describe, expect, it } from 'vitest';
import { stateOf } from '../components/attack-map/path-state';
import { findingOf, longPath } from './fixture';

const ssh = findingOf('SEN-NET-002', 'libera-ssh');
const project = '//projeto';
const about = (finding: Finding, id: string): Finding => ({ ...finding, resource: { ...finding.resource, id } });
const role = about(findingOf('SEN-IAM-003', 'papel'), project);
const second = about(findingOf('SEN-IAM-003', 'outro-papel'), project);
const acting = about(findingOf('SEN-IAM-005', 'agir-por-outra'), project);
const all = [ssh, role, second, acting];
const byId = new Map(all.map((finding) => [finding.id, finding]));
const { whole, start } = longPath([ssh], [role]);
const cut = (path: AttackPath, ...fixed: Finding[]) => stateOf(path, new Set(fixed.map((f) => f.id)), byId);

describe('onde a simulação interrompe o caminho', () => {
  it('corrigida só a identidade, o caminho encurta: a linha ainda chega à máquina', () => {
    const state = cut(whole, role);
    expect(state.left).toBe(start);
    expect(state.cutAt).toBeGreaterThanOrEqual(start.steps.length - 1);
  });

  it('corrigida a entrada, fecha de vez', () => {
    expect(cut(whole, ssh).left).toBeNull();
    expect(cut(whole, ssh).cutAt).not.toBeNull();
  });

  it('um grupo só interrompe inteiro', () => {
    const path = { ...whole, brokenBy: [], brokenByTogether: [[role.id, second.id]] };
    expect(cut(path, role)).toMatchObject({ cutAt: null, left: null });
    expect(cut(path, role, second).cutAt).not.toBeNull();
  });

  it('com duas contas seguidas, tirar o papel que deixa agir pela outra corta entre as duas', () => {
    const [internet, firewall, machine, account, target] = whole.steps;
    if (!internet || !firewall || !machine || !account || !target) throw new Error('caminho curto demais');
    const steps = [internet, firewall, machine, account, { ...account, label: 'chefe@example.com' }, { ...target, resourceId: project }];
    const path = { ...whole, steps, brokenBy: [acting.id, role.id] };
    expect(cut(path, acting).cutAt).toBe(3);
    expect(cut(path, role).cutAt).toBe(4);
  });
});
