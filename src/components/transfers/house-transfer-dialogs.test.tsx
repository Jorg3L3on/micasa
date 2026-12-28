/** @vitest-environment jsdom */

import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HouseTransferDetailDto } from '@/types/house-transfer';

const mocks = vi.hoisted(() => ({
  context: { context: { type: 'user', id: 1 } },
  get: vi.fn(),
  correct: vi.fn(),
  undo: vi.fn(),
  receive: vi.fn(),
  wallets: vi.fn(),
}));
vi.mock('@/context/finance-context', () => ({ useFinanceContext: () => mocks.context }));
vi.mock('@/lib/api/wallets', () => ({ getPaymentMethodOptions: mocks.wallets }));
vi.mock('@/lib/api/house-transfers', () => ({
  getHouseTransfer: mocks.get,
  correctHouseTransfer: mocks.correct,
  undoHouseTransfer: mocks.undo,
  receiveHouseTransfer: mocks.receive,
}));

import { HouseTransferDialogs } from '@/components/transfers/HouseTransferDialogs';
import {
  transferBalanceChanges,
  transferNegativeWarnings,
  undoTransferCopy,
} from '@/components/transfers/house-transfer-copy';

const transfer: HouseTransferDetailDto = {
  id: 4, amount: 300, date: '2026-12-18', note: 'Renta', userName: 'Ana', userId: 1, houseId: 9,
  houseName: 'Casa', version: 'v1', canChange: true, canReceive: false, lockedReason: null,
  personal: { walletId: 7, walletName: 'BBVA', balance: 700 },
  house: { walletId: 8, walletName: 'Banco', balance: 100 },
};
const pending = { ...transfer, canReceive: true, house: null };

describe('transfer copy', () => {
  it('never lets a line break fall between the minus and its amount', () => {
    const below = { ...transfer, amount: 1500 };
    const texts = [
      undoTransferCopy(transfer),
      ...transferBalanceChanges(transfer, below),
      ...transferNegativeWarnings(transfer, below),
    ].join(' ');
    expect(texts).toContain('-\u2060$500.00');
    expect(texts).not.toMatch(/-\$/);
  });

  it('says how much each wallet moves, also below zero', () => {
    expect(undoTransferCopy(transfer)).toBe(
      'Se borran tu gasto y el ingreso de Casa. BBVA recibe $300.00: pasa de $700.00 a $1,000.00. Banco pierde $300.00: pasa de $100.00 a -\u2060$200.00. No se puede recuperar.',
    );
  });

  it('says which balance stays when the money never moved', () => {
    expect(transferBalanceChanges({ ...pending, personal: null }, { amount: 0, personal: null, house: null })).toEqual([
      expect.stringMatching(/^Tu saldo no cambia/),
      expect.stringMatching(/^El saldo de la casa no cambia/),
    ]);
    expect(transferBalanceChanges(transfer, transfer)).toEqual([]);
  });

  it('moves the whole amount between the old and the new wallet, and warns only below zero', () => {
    const target = {
      amount: 200,
      personal: { walletId: 1, walletName: 'Nómina', balance: 150 },
      house: transfer.house,
    };
    expect(transferBalanceChanges(transfer, target)).toEqual([
      'BBVA recibe $300.00: pasa de $700.00 a $1,000.00.',
      'Nómina pierde $200.00: pasa de $150.00 a -\u2060$50.00.',
      'Banco pierde $100.00: pasa de $100.00 a $0.00.',
    ]);
    expect(transferNegativeWarnings(transfer, target)).toEqual([
      'Nómina no tiene saldo suficiente y quedará en -\u2060$50.00. Puedes guardar de todos modos.',
    ]);
    expect(transferNegativeWarnings(transfer, { ...transfer, amount: 1000 })).toEqual([]);
  });
});

describe('HouseTransferDialogs', () => {
  const onChanged = vi.fn();
  const Harness = () => {
    const [open, setOpen] = useState(true);
    return (
      <HouseTransferDialogs
        transferId={4}
        open={open}
        onClose={() => setOpen(false)}
        onChanged={onChanged}
      />
    );
  };
  const press = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));

  beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({
      matches: true, addEventListener: () => {}, removeEventListener: () => {},
    }));
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.get.mockResolvedValue(transfer);
    mocks.wallets.mockResolvedValue([
      { id: 5, name: 'Caja', type: 'CASH', amount: 50 },
      { id: 6, name: 'Viaje', type: 'GOAL', amount: 10 },
    ]);
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('undoes only after confirming, with the version it showed', async () => {
    mocks.undo.mockResolvedValue(undefined);
    render(<Harness />);
    await press('Deshacer');
    await screen.findByRole('dialog', { name: 'Deshacer transferencia' });
    expect(screen.getAllByText(/BBVA recibe \$300\.00/)).not.toHaveLength(0);
    expect(mocks.undo).not.toHaveBeenCalled();
    await press('Deshacer');
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(mocks.undo).toHaveBeenCalledWith(4, 'v1', mocks.context.context);
  });

  it('stays open with the reason when the server refuses', async () => {
    mocks.undo.mockRejectedValue(new Error('La transferencia cambió.'));
    render(<Harness />);
    await press('Deshacer');
    await screen.findByRole('dialog', { name: 'Deshacer transferencia' });
    await press('Deshacer');
    expect(await screen.findByText('La transferencia cambió.')).toBeTruthy();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('corrects only what changed', async () => {
    mocks.correct.mockResolvedValue(undefined);
    render(<Harness />);
    await press('Corregir');
    fireEvent.change(await screen.findByPlaceholderText('Ej. renta, súper'), { target: { value: 'Luz' } });
    await press('Guardar');
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(mocks.correct).toHaveBeenCalledWith(4, { version: 'v1', note: 'Luz' }, mocks.context.context);
  });

  it('warns when the amount is more than the balance, and still saves it', async () => {
    mocks.correct.mockResolvedValue(undefined);
    render(<Harness />);
    await press('Corregir');
    fireEvent.change(await screen.findByRole('textbox', { name: /monto/i }), { target: { value: '1500' } });
    expect(await screen.findByText(/BBVA no tiene saldo suficiente y quedará en -\u2060\$500\.00/)).toBeTruthy();
    await press('Guardar');
    await waitFor(() => expect(mocks.correct).toHaveBeenCalledWith(4, { version: 'v1', amount: 1500 }, mocks.context.context));
  });

  it('offers the cash and debit wallets of each side, with the ones it has already chosen', async () => {
    render(<Harness />);
    await press('Corregir');
    expect((await screen.findByLabelText('Sale de')).textContent).toContain('BBVA');
    expect(screen.getByLabelText('Entra a').textContent).toContain('Banco');
    expect(mocks.wallets.mock.calls).toEqual([[{ type: 'house', id: 9 }], [{ type: 'user', id: 1 }]]);
  });

  it('receives in a wallet of the house, goals left out', async () => {
    mocks.get.mockResolvedValue(pending);
    mocks.receive.mockResolvedValue(undefined);
    render(<Harness />);
    await press('Recibir en la casa');
    // The only cash or debit wallet is already chosen.
    expect(await screen.findByText(/Caja pasa de \$50\.00 a \$350\.00/)).toBeTruthy();
    expect(mocks.wallets).toHaveBeenCalledWith({ type: 'house', id: 9 });
    await press('Recibir');
    await waitFor(() => expect(mocks.receive).toHaveBeenCalledWith(4, 5, mocks.context.context));
  });

  it('offers nothing to who did not make it, and says why', async () => {
    mocks.get.mockResolvedValue({ ...transfer, canChange: false, personal: null, lockedReason: 'La hizo Ana.' });
    render(<Harness />);
    expect(await screen.findByText('La hizo Ana.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Corregir' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Deshacer' })).toBeNull();
  });

  it('can retry when it does not load', async () => {
    mocks.get.mockRejectedValueOnce(new Error('Sin conexión.'));
    render(<Harness />);
    await screen.findByText('Sin conexión.');
    await press('Reintentar');
    expect(await screen.findByRole('button', { name: 'Corregir' })).toBeTruthy();
  });
});
