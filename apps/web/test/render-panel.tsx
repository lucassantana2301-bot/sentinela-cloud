import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, vi } from 'vitest';
import { Dashboard } from '../components/dashboard';
import type { PanelScan } from '../lib/scan-file';
import { findingOf, pathOf, scanOf } from './fixture';

export const bucket = findingOf('SEN-STO-001', 'fotos');
export const ssh = findingOf('SEN-NET-002', 'libera-ssh');
export const identity = findingOf('SEN-VM-001', 'vm-site');
export const publicIp = findingOf('SEN-NET-003', 'vm-site');
export const backup = findingOf('SEN-SQL-003', 'pedidos');
export const boot = findingOf('SEN-VM-003', 'vm-site');

const toProject = pathOf('projeto', 'critica', [ssh, identity]);
const toPhotos = pathOf('fotos', 'alta', [bucket]);

/** Três varreduras de um projeto que melhora: 27, 47 e 57 pontos. */
export const SCANS: readonly PanelScan[] = [
  scanOf('s1', '2026-11-02T12:00:00.000Z', [bucket, findingOf('SEN-SQL-001', 'pedidos'), ssh, findingOf('SEN-NET-002', 'libera-rdp'), identity, publicIp, backup, boot], [toProject, toPhotos]),
  scanOf('s2', '2026-11-09T12:00:00.000Z', [bucket, ssh, findingOf('SEN-NET-002', 'libera-rdp'), identity, publicIp, backup, boot], [toProject, toPhotos]),
  scanOf('s3', '2026-11-16T12:00:00.000Z', [bucket, ssh, identity, publicIp, backup, boot], [toProject, toPhotos]),
];

/** O jsdom não tem estas partes do navegador. */
export function installBrowserStandIns(): void {
  beforeAll(() => {
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function close() {
      this.open = false;
      this.dispatchEvent(new Event('close'));
    };
    Element.prototype.scrollIntoView = () => undefined;
    window.scrollTo = () => undefined;
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });
}

export function renderPanel(scans: readonly PanelScan[] = SCANS): void {
  render(<Dashboard demo={scans} />);
}

/** O valor final, que vai no título para leitor de tela no mesmo instante; o número grande ainda está andando. */
export const score = (): number => Number(/: (?:na simulação, )?(\d+) de 100/.exec(screen.getByRole('heading', { level: 1 }).textContent ?? '')?.[1]);

export const button = (name: string | RegExp): HTMLElement => screen.getByRole('button', { name });
export const press = (name: string | RegExp): void => void fireEvent.click(button(name));

export const list = (): HTMLElement => screen.getByRole('region', { name: 'O que corrigir primeiro' });
export const titles = (): (string | null)[] =>
  within(list())
    .queryAllByRole('heading', { level: 3 })
    .filter((heading) => heading.closest('li') !== null)
    .map((heading) => heading.textContent);
export function rowOf(title: string): HTMLElement {
  const row = within(list()).getByRole('heading', { level: 3, name: (name) => name.startsWith(title) }).closest('li');
  if (row === null) throw new Error(`achado fora da lista: ${title}`);
  return row;
}
/** Marca ou desmarca a correção de um achado na lista. */
export const mark = (title: string): void => void fireEvent.click(within(rowOf(title)).getByRole('checkbox'));
