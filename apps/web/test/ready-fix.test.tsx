// @vitest-environment jsdom
import type { Finding } from '@sentinela/core/browser';
import { REMEDIATION_NOTICE, remediationForFinding } from '@sentinela/core/browser';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReadyFix } from '../components/ready-fix';
import { findingOf } from './fixture';
import { installBrowserStandIns, list, renderPanel } from './render-panel';

installBrowserStandIns();
afterEach(() => vi.unstubAllGlobals());

const onProject = (finding: Finding): Finding => ({ ...finding, resource: { ...finding.resource, id: '//cloudresourcemanager.googleapis.com/projects/minha-loja', name: 'minha-loja' } });
const service = { ...onProject(findingOf('SEN-IAM-003', 'papel')), detail: 'serviceAccount:robo@minha-loja.iam.gserviceaccount.com tem o papel roles/editor, que dá controle amplo sobre minha-loja.' };
const logs = onProject(findingOf('SEN-LOG-001', 'registro'));

function open(finding: Finding) {
  cleanup();
  const { container } = render(<ReadyFix finding={finding} scope="projects/minha-loja" />);
  const details = container.querySelector('details');
  if (details === null) throw new Error('sem conserto');
  details.open = true;
  fireEvent(details, new Event('toggle'));
  const fix = remediationForFinding(finding);
  if (fix === undefined) throw new Error('o motor não tem conserto');
  return { container, fix, text: container.textContent ?? '' };
}

describe('conserto pronto', () => {
  it('mostra o aviso geral, o sinal de invasão e o risco antes do primeiro comando', () => {
    const { fix, text } = open(service);
    const order = [REMEDIATION_NOTICE, fix.ifCompromised, fix.risk, fix.gcloud[0]?.command, fix.verify.expected, fix.undo.note].map((part) => text.indexOf(part ?? '?'));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('só fala de invasão e de custo quando o motor fala', () => {
    open(service);
    expect(screen.queryByText('Pode ter custo')).toBeNull();
    const { fix } = open(logs);
    expect(screen.queryByText('Se há sinal de invasão')).toBeNull();
    expect(screen.getByText(fix.cost ?? '?')).toBeTruthy();
  });

  it('não monta nada enquanto está fechado', () => {
    const { container } = render(<ReadyFix finding={service} scope="projects/minha-loja" />);
    expect(container.querySelector('pre')).toBeNull();
  });

  it('copia um passo por vez, só o comando, e o texto inteiro leva o aviso e o risco', async () => {
    const write = vi.fn<(text: string) => Promise<void>>().mockResolvedValue();
    vi.stubGlobal('navigator', { clipboard: { writeText: write } });
    const { fix } = open(service);
    const copy = (name: string) => act(async () => void fireEvent.click(screen.getByRole('button', { name })));
    await copy('Copiar o passo 2');
    expect(write).toHaveBeenLastCalledWith(fix.gcloud[1]?.command);
    await copy('Copiar tudo em texto');
    const [all = ''] = write.mock.lastCall ?? [];
    for (const part of [REMEDIATION_NOTICE, fix.ifCompromised, fix.risk, fix.undo.note, fix.verify.command]) expect(all).toContain(part);
    expect(all.indexOf(fix.risk)).toBeLessThan(all.indexOf(fix.gcloud[0]?.command ?? '?'));
  });

  it('com o número do projeto no recurso, mira o projeto da tela e pede para conferir', () => {
    const vm = { ...findingOf('SEN-VM-002', 'vm-site'), resource: { provider: 'gcp' as const, kind: 'instance' as const, id: '//compute.googleapis.com/projects/999999999999/zones/us-central1-a/instances/vm-site', name: 'vm-site' } };
    const { container } = open(vm);
    expect(screen.getByRole('heading', { name: 'Confira o projeto' })).toBeTruthy();
    const commands = [...container.querySelectorAll('pre')].map((block) => block.textContent).join('\n');
    expect(commands).toContain('minha-loja');
    expect(commands).not.toContain('999999999999');
    open(service);
    expect(screen.queryByRole('heading', { name: 'Confira o projeto' })).toBeNull();
  });

  it('troca para o Terraform', () => {
    const { container, fix } = open(service);
    fireEvent.click(screen.getByRole('button', { name: 'Terraform' }));
    expect(container.textContent).toContain(fix.terraform.note);
    expect(container.textContent).not.toContain(fix.gcloud[1]?.note);
  });

  it('está em cada achado da lista', () => {
    renderPanel();
    expect(within(list()).getAllByText('Conserto pronto')).toHaveLength(6);
  });
});
