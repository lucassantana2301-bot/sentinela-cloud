import type { AttackPath } from '@sentinela/core/browser';
import { isTargetOpen, pathAfterFixes, pathsAfterFixes, SEVERITIES } from '@sentinela/core/browser';
import { describe, expect, it } from 'vitest';
import { buildDemoHistory } from '../lib/demo-history';
import { bestPlan, planFirst } from '../lib/plan';
import { findingOf, longPath, pathOf } from './fixture';

const bucket = findingOf('SEN-STO-001', 'fotos');
const database = findingOf('SEN-SQL-001', 'pedidos');
const ssh = findingOf('SEN-NET-002', 'ssh');
const identity = findingOf('SEN-IAM-003', 'projeto');
const publicIp = findingOf('SEN-NET-003', 'site');
const logs = findingOf('SEN-LOG-001', 'projeto');
const boot = findingOf('SEN-VM-003', 'site');
const owner = { ...findingOf('SEN-IAM-002', 'dona'), detail: 'user:dona@example.com tem o papel roles/owner, que dá controle amplo sobre projeto.' };
const editor = { ...findingOf('SEN-IAM-002', 'editor'), detail: 'user:editor@example.com tem o papel roles/editor, que dá controle amplo sobre projeto.' };

const chosen = (...args: Parameters<typeof bestPlan>) => bestPlan(...args).map((step) => step.finding);

describe('melhor plano', () => {
  it('prefere o achado que interrompe caminhos ao de maior peso', () => {
    const paths = [pathOf('a', 'alta', [ssh, publicIp])];
    expect(chosen([bucket, ssh, publicIp], paths)).toEqual([ssh, bucket, publicIp]);
  });

  it('começa pelo caminho crítico, mesmo quando outro achado interrompe mais caminhos', () => {
    const paths = [pathOf('a', 'media', [ssh]), pathOf('b', 'media', [ssh]), pathOf('c', 'critica', [publicIp])];
    expect(chosen([ssh, publicIp], paths)).toEqual([publicIp, ssh]);
  });

  it('entre caminhos da mesma gravidade, escolhe quem interrompe mais de uma vez', () => {
    const paths = [pathOf('a', 'critica', [bucket]), pathOf('b', 'critica', [ssh, identity]), pathOf('c', 'critica', [identity])];
    expect(chosen([bucket, ssh, identity], paths, { size: 2 })).toEqual([identity, bucket]);
  });

  it('depois que os caminhos acabam, segue pelo maior peso', () => {
    expect(chosen([ssh, publicIp, database, logs, boot], [pathOf('a', 'alta', [ssh])])).toEqual([ssh, database, publicIp]);
  });

  it('não conta de novo um caminho que a correção anterior já fechou', () => {
    const paths = [pathOf('a', 'critica', [identity, publicIp]), pathOf('b', 'alta', [boot])];
    expect(chosen([identity, publicIp, boot], paths, { size: 2 })).toEqual([identity, boot]);
  });

  it('continua a partir do que já foi marcado, sem indicar de novo', () => {
    const paths = [pathOf('a', 'critica', [identity]), pathOf('b', 'alta', [ssh])];
    expect(chosen([identity, ssh, boot], paths, { fixedIds: new Set([identity.id]) })).toEqual([ssh, boot]);
  });

  it('nunca manda tirar um dono do projeto, mas pode trocar um editor', () => {
    expect(chosen([owner, editor, boot], [])).toEqual([editor, boot]);
    expect(chosen([owner], [])).toEqual([]);
  });

  it('em nenhuma varredura da demonstração o plano manda tirar quem é dono', async () => {
    const plans = (await buildDemoHistory()).map((scan) => bestPlan(scan.findings, scan.attackPaths));
    expect(plans.flat().length).toBeGreaterThan(0);
    expect(plans.flat().filter(({ finding }) => finding.detail.includes('roles/owner'))).toEqual([]);
  });

  it('trata roles/admin como dono, e não se engana com um papel de nome parecido', () => {
    const admin = { ...owner, detail: owner.detail.replace('roles/owner', 'roles/admin') };
    const similar = { ...owner, detail: owner.detail.replace('roles/owner', 'roles/owner.leitura') };
    expect(chosen([admin, boot], [])).toEqual([boot]);
    expect(chosen([similar, boot], [])).toEqual([similar, boot]);
  });

  it('não promete fechar o caminho quando a máquina continua exposta, e ainda indica fechar a entrada', () => {
    const [first, second] = bestPlan([identity, ssh], [longPath([ssh], [identity]).whole, pathOf('x', 'critica', [identity])]);
    expect(first).toMatchObject({ finding: identity, reason: 'Interrompe os 2 caminhos de uma vez. Em 1 deles, a máquina continua exposta.' });
    expect(second).toMatchObject({ finding: ssh, reason: 'Interrompe o último caminho aberto: “Até a máquina”.' });
  });

  it('entre duas que interrompem o mesmo caminho, prefere a que o fecha de vez', () => {
    expect(chosen([identity, ssh], [longPath([ssh], [identity]).whole], { size: 1 })).toEqual([ssh]);
    expect(bestPlan([identity], [longPath([ssh], [identity]).whole])[0]?.reason).toBe(
      'Interrompe o único caminho aberto: “Até o projeto”. O projeto fica protegido, mas a máquina continua exposta.',
    );
  });

  it('dá a mesma resposta que simular os achados um por um', () => {
    // Sorteio com semente: a conta rápida precisa bater com a do motor em qualquer mistura de grupos e trechos curtos.
    let seed = 7;
    const roll = (max: number) => (seed = (seed * 48_271) % 2_147_483_647) % max;
    const rules = ['SEN-NET-002', 'SEN-NET-003', 'SEN-IAM-003', 'SEN-VM-003', 'SEN-STO-001'] as const;
    for (let round = 0; round < 60; round += 1) {
      const findings = Array.from({ length: 8 }, (_, i) => findingOf(rules[roll(rules.length)] ?? 'SEN-NET-002', `r${i}`));
      const some = (max: number) => Array.from({ length: roll(max + 1) }, () => findings[roll(findings.length)]?.id ?? '');
      const paths = Array.from({ length: 6 }, (_, i): AttackPath => {
        const make = (id: string): AttackPath => ({ ...pathOf(id, SEVERITIES[roll(4)] ?? 'alta', []), brokenBy: some(2), brokenByTogether: Array.from({ length: roll(3) }, () => some(3)) });
        return roll(2) === 0 ? make(`p${i}`) : { ...make(`p${i}`), shorter: make(`c${i}`) };
      });
      const fixed = new Set<string>();
      for (const step of bestPlan(findings, paths, { size: 4 })) {
        const open = pathsAfterFixes(paths, fixed);
        const after = new Set([...fixed, step.finding.id]);
        expect(step.breaks).toEqual(open.filter((path) => !isTargetOpen(path, after)));
        const most = Math.max(...findings.filter((f) => !fixed.has(f.id)).map((f) => open.filter((path) => path.severity === 'critica' && !isTargetOpen(path, new Set([...fixed, f.id]))).length));
        expect(step.breaks.filter((path) => path.severity === 'critica')).toHaveLength(most);
        const left = step.breaks.filter((path) => pathAfterFixes(path, after) !== undefined).length;
        expect(step.reason.includes('máquina continua exposta')).toBe(left > 0);
        fixed.add(step.finding.id);
      }
    }
  });

  it('leva junto as correções que só resolvem em grupo', () => {
    const other = findingOf('SEN-IAM-003', 'outro-papel');
    const path = { ...pathOf('a', 'critica', []), brokenByTogether: [[identity.id, other.id]] };
    const [first, second] = bestPlan([database, identity, other], [path]);
    expect(first).toMatchObject({ finding: identity, breaks: [], reason: 'Sozinha não interrompe caminho. Junto com outra correção, sim.' });
    expect(second).toMatchObject({ finding: other, breaks: [path] });
  });

  it('põe a lista na ordem do plano e mantém o resto como estava', () => {
    const findings = [bucket, ssh, publicIp, boot];
    const plan = bestPlan(findings, [pathOf('a', 'alta', [publicIp])], { size: 1 });
    expect(planFirst(findings, plan)).toEqual([publicIp, bucket, ssh, boot]);
  });

  it('ignora um caminho sem achado correspondente em vez de travar nele', () => {
    const orphan = { ...pathOf('a', 'critica', []), brokenBy: ['nao-existe'] };
    expect(chosen([logs, boot], [orphan])).toEqual([logs, boot]);
  });

  it('para quando os achados acabam', () => {
    expect(bestPlan([], [])).toEqual([]);
    expect(chosen([boot], [])).toEqual([boot]);
  });

  it('explica cada escolha em uma frase', () => {
    const paths = [pathOf('a', 'critica', [identity]), pathOf('b', 'alta', [identity]), pathOf('c', 'alta', [ssh])];
    expect(bestPlan([identity, ssh, publicIp], paths).map((step) => step.reason)).toEqual([
      'Interrompe 2 dos 3 caminhos abertos.',
      'Interrompe o último caminho aberto: “Caminho c”.',
      'Dos que restam, é o que mais devolve pontos.',
    ]);
    expect(bestPlan([ssh], [pathOf('a', 'alta', [ssh])])[0]?.reason).toBe('Interrompe o único caminho aberto: “Caminho a”.');
    expect(bestPlan([ssh], [])[0]?.reason).toBe('É o achado que mais devolve pontos.');
  });
});
