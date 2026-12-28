/** @vitest-environment jsdom */

import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TransactionsPageRow } from '@/types/transactions-page';

const mocks = vi.hoisted(() => ({
  remove: vi.fn(),
  update: vi.fn(),
  context: { context: { type: 'house', id: 1 } },
}));
vi.mock('@/context/finance-context', () => ({ useFinanceContext: () => mocks.context }));
vi.mock('@/lib/api/transactions', () => ({
  deleteTransaction: mocks.remove,
  updateExpenseAmount: mocks.update,
}));

import {
  TransactionDetail,
  type TransactionDetailStep,
} from '@/components/transactions/TransactionDetail';

const row: TransactionsPageRow = {
  id: 7,
  date: '2026-12-18',
  description: 'Transporte',
  amount: 210,
  category: 'Comida',
  categoryIcon: null,
  paymentMethod: 'Efectivo',
  type: 'expense',
  movesWallet: true,
};

const onChanged = vi.fn();
const Harness = ({ value }: { value: TransactionsPageRow }) => {
  const [step, setStep] = useState<TransactionDetailStep | null>('view');
  return (
    <TransactionDetail row={value} step={step} onStepChange={setStep} onChanged={onChanged} />
  );
};
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('TransactionDetail', () => {
  it('shows an income without edit or delete', () => {
    render(<Harness value={{ ...row, type: 'income', category: '' }} />);
    expect(screen.getByRole('dialog', { name: 'Ingreso' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Editar' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Eliminar' })).toBeNull();
    expect(screen.queryByText('Categoría')).toBeNull();
  });

  it('asks before deleting an expense, then reloads the list', async () => {
    mocks.remove.mockResolvedValue(undefined);
    render(<Harness value={row} />);
    press('Eliminar');
    expect(mocks.remove).not.toHaveBeenCalled();
    await screen.findByRole('dialog', { name: 'Eliminar gasto' });
    press('Eliminar');
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(mocks.remove).toHaveBeenCalledWith(7, mocks.context.context);
  });

  it('says the balance changes only when deleting really moves it', async () => {
    render(<Harness value={row} />);
    press('Eliminar');
    expect(await screen.findAllByText(/el saldo de su billetera se ajusta/)).not.toHaveLength(0);
    cleanup();
    render(<Harness value={{ ...row, movesWallet: false }} />);
    press('Eliminar');
    expect(await screen.findAllByText(/ningún saldo cambia/)).not.toHaveLength(0);
    expect(screen.queryByText(/se ajusta/)).toBeNull();
  });

  it('keeps the confirm open with the reason when the server refuses', async () => {
    mocks.remove.mockRejectedValue(new Error('Este gasto viene de un préstamo.'));
    render(<Harness value={row} />);
    press('Eliminar');
    await screen.findByRole('dialog', { name: 'Eliminar gasto' });
    press('Eliminar');
    expect(await screen.findByText('Este gasto viene de un préstamo.')).toBeTruthy();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('edits without sending a wallet', async () => {
    mocks.update.mockResolvedValue(undefined);
    render(<Harness value={row} />);
    press('Editar');
    await screen.findByRole('dialog', { name: 'Modificar gasto' });
    press('Guardar');
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(mocks.update.mock.calls[0][1]).toEqual({
      amount: 210,
      description: 'Transporte',
      payment_date: '2026-12-18',
    });
  });
});
