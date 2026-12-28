/** @vitest-environment jsdom */

import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TransactionsPageRow } from '@/types/transactions-page';

const mocks = vi.hoisted(() => ({
  remove: vi.fn(),
  update: vi.fn(),
  context: { context: { type: 'house', id: 1 } },
  income: vi.fn(),
  editIncome: vi.fn(),
  deleteIncome: vi.fn(),
  wallets: vi.fn(),
  transfer: vi.fn(),
}));
vi.mock('@/lib/api/incomes', () => ({
  getIncomeDetail: mocks.income,
  editIncome: mocks.editIncome,
  deleteIncome: mocks.deleteIncome,
}));
vi.mock('@/lib/api/house-transfers', () => ({ getHouseTransfer: mocks.transfer }));
vi.mock('@/lib/api/wallets', () => ({ getPaymentMethodOptions: mocks.wallets }));
vi.mock('@/lib/api/client-fetch', () => ({
  clientFetchFromApi: vi.fn(async () => [{ id: 5, name: 'Sueldo', kind: 'INCOME' }]),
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
  transferId: null,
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
  describe('income', () => {
    const incomeRow: TransactionsPageRow = { ...row, type: 'income', category: '', description: 'Nómina' };
    const bbva = { id: 3, name: 'BBVA', type: 'DEBIT_CARD', amount: 1500, provider_icon_key: null };
    const detail = {
      id: 7, name: 'Nómina', amount: 500, date: '2026-12-18', categoryId: 5,
      wallet: bbva, credited: true, lockedReason: null, transferId: null,
    };
    beforeEach(() => {
      vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
      mocks.income.mockResolvedValue(detail);
      mocks.wallets.mockResolvedValue([bbva, { ...bbva, id: 9, name: 'Meta', type: 'GOAL' }]);
    });
    const ready = (name: string) =>
      waitFor(() => {
        const button = screen.getByRole<HTMLButtonElement>('button', { name });
        expect(button.disabled).toBe(false);
      });

    it('deletes only after confirming, and says how the balance changes', async () => {
      mocks.deleteIncome.mockResolvedValue(undefined);
      render(<Harness value={incomeRow} />);
      press('Eliminar');
      await screen.findByRole('dialog', { name: 'Eliminar ingreso' });
      expect(
        await screen.findAllByText(/BBVA: su saldo pasa de \$1,500\.00 a \$1,000\.00/),
      ).not.toHaveLength(0);
      expect(mocks.deleteIncome).not.toHaveBeenCalled();
      press('Eliminar');
      await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
      expect(mocks.deleteIncome).toHaveBeenCalledWith(7, mocks.context.context);
    });

    it('deletes nothing when the confirmation is closed', async () => {
      render(<Harness value={incomeRow} />);
      press('Eliminar');
      await screen.findByRole('dialog', { name: 'Eliminar ingreso' });
      await ready('Eliminar');
      press('Cancelar');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(mocks.deleteIncome).not.toHaveBeenCalled();
      expect(onChanged).not.toHaveBeenCalled();
    });

    it('says no balance changes for an income that was never credited', async () => {
      mocks.income.mockResolvedValue({ ...detail, credited: false });
      render(<Harness value={incomeRow} />);
      press('Eliminar');
      expect(await screen.findAllByText(/ningún saldo cambia/)).not.toHaveLength(0);
    });

    it('keeps the confirmation open with the reason when the server refuses', async () => {
      mocks.deleteIncome.mockRejectedValue(new Error('El ingreso cambió.'));
      render(<Harness value={incomeRow} />);
      press('Eliminar');
      await screen.findByRole('dialog', { name: 'Eliminar ingreso' });
      await ready('Eliminar');
      press('Eliminar');
      expect(await screen.findByText('El ingreso cambió.')).toBeTruthy();
      expect(onChanged).not.toHaveBeenCalled();
    });

    it('explains a linked income instead of offering to delete it', async () => {
      mocks.income.mockResolvedValue({ ...detail, lockedReason: 'Viene de una transferencia.' });
      render(<Harness value={incomeRow} />);
      press('Eliminar');
      expect(await screen.findAllByText('Viene de una transferencia.')).not.toHaveLength(0);
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Eliminar' }).disabled).toBe(true);
    });

    it.each(['Editar', 'Eliminar'])('%s on a locked transfer income leads to the transfer', async (action) => {
      mocks.income.mockResolvedValue({ ...detail, lockedReason: 'Viene de una transferencia.', transferId: 4 });
      mocks.transfer.mockRejectedValue(new Error('Transferencia cargada.'));
      render(<Harness value={incomeRow} />);
      press(action);
      await ready('Ver la transferencia');
      press('Ver la transferencia');
      expect(await screen.findByText('Transferencia cargada.')).toBeTruthy();
      expect(mocks.transfer).toHaveBeenCalledWith(4, mocks.context.context);
      expect(mocks.deleteIncome).not.toHaveBeenCalled();
    });

    it('saves only the fields that changed', async () => {
      mocks.editIncome.mockResolvedValue(undefined);
      render(<Harness value={incomeRow} />);
      press('Editar');
      await screen.findByRole('dialog', { name: 'Modificar ingreso' });
      await ready('Guardar');
      fireEvent.change(screen.getByPlaceholderText('Ej. sueldo, reembolso'), {
        target: { value: 'Aguinaldo' },
      });
      press('Guardar');
      await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
      expect(mocks.editIncome).toHaveBeenCalledWith(7, { source: 'Aguinaldo' }, mocks.context.context);
    });
  });

  it('half of a house transfer opens the transfer, not the expense', async () => {
    mocks.transfer.mockRejectedValue(new Error('Transferencia cargada.'));
    render(<Harness value={{ ...row, transferId: 4 }} />);
    expect(await screen.findByText('Transferencia cargada.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Eliminar' })).toBeNull();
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
