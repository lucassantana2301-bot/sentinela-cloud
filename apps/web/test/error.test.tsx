// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import PanelError from '../app/error';

afterEach(cleanup);

it('a página de falha fala português, tranquiliza e deixa recomeçar', () => {
  const reset = vi.fn();
  render(<PanelError reset={reset} />);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('O painel parou por um erro nosso.');
  expect(screen.getByText(/Nada mudou na sua nuvem e nenhum dado saiu deste navegador/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Recomeçar' }));
  expect(reset).toHaveBeenCalledOnce();
});
