/** @vitest-environment jsdom */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  transfer: vi.fn(),
  context: { context: { type: 'user', id: 1 } },
}));
vi.mock('@/context/finance-context', () => ({ useFinanceContext: () => mocks.context }));
vi.mock('@/lib/api/client-fetch', () => ({ clientFetchFromApi: mocks.fetch }));
vi.mock('@/lib/api/wallets', () => ({ createWalletTransfer: mocks.transfer }));

import CreditCardPaymentDialog from '@/components/credit-cards/CreditCardPaymentDialog';
import WalletForm from '@/components/WalletForm';
import WalletBalanceDialog from '@/components/wallets/WalletBalanceDialog';
import WalletTransferDialog from '@/components/wallets/WalletTransferDialog';

const context = { type: 'user', id: 1 } as never;
const noop = () => {};

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true, addEventListener: noop, removeEventListener: noop,
  }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  mocks.fetch.mockResolvedValue({});
  mocks.transfer.mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const amountInput = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
const sentAmount = () => JSON.parse(mocks.fetch.mock.calls[0][1].body).amount;

describe('WalletBalanceDialog', () => {
  const open = (variant: 'funding' | 'credit' | 'goal', currentAmount: number) =>
    render(
      <WalletBalanceDialog
        open onOpenChange={noop} walletId={1} walletName="Cuenta" currentAmount={currentAmount}
        context={context} onSuccess={noop} variant={variant} creditLimit={5000}
      />,
    );

  it('offers a negative balance only on cash and debit', async () => {
    open('funding', 100);
    fireEvent.click(screen.getByRole('switch', { name: 'Saldo negativo' }));
    save();
    await waitFor(() => expect(sentAmount()).toBe(-100));
    cleanup();
    for (const variant of ['goal', 'credit'] as const) {
      open(variant, 100);
      expect(screen.queryByRole('switch')).toBeNull();
      expect(amountInput(variant === 'credit' ? 'Nueva deuda utilizada' : 'Nuevo saldo').value).toBe('100');
      cleanup();
    }
  });

  it('keeps an existing negative balance as it was', async () => {
    open('funding', -80);
    expect(screen.getByRole('switch', { name: 'Saldo negativo' }).getAttribute('aria-checked')).toBe('true');
    save();
    await waitFor(() => expect(sentAmount()).toBe(-80));
  });

  it('never proposes a debt for a card with money in favor', () => {
    open('credit', -150);
    expect(amountInput('Nueva deuda utilizada').value).toBe('');
    expect(screen.getByText(/Tienes \$150\.00 a favor/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Guardar' }).disabled).toBe(true);
  });
});

describe('WalletForm with a balance below zero', () => {
  it.each([
    ['CASH', {}],
    ['CREDIT_CARD', { credit_limit: 5000, cutoff_day: 15, due_day: 5 }],
    ['GOAL', { goal_amount: 500, goal_due_date: '2027-12-01' }],
  ] as const)('renames a %s without sending its balance', async (type, extra) => {
    const onSave = vi.fn<(values: { name: string; amount?: number }) => Promise<void>>().mockResolvedValue();
    render(
      <WalletForm
        open onOpenChange={noop} onSave={onSave} mode="edit" allowedTypes={[type]}
        defaultValues={{ name: 'Vieja', type, amount: -150, ...extra }}
      />,
    );
    fireEvent.change(screen.getByDisplayValue('Vieja'), { target: { value: 'Nueva' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][0].name).toBe('Nueva');
    expect(onSave.mock.calls[0][0].amount).toBeUndefined();
  });
});

describe('Ahorrar (WalletTransferDialog into a goal)', () => {
  const goal = { id: 9, name: 'Viaje', type: 'GOAL' as const, amount: 0, active: true };
  const debit = { id: 3, name: 'BBVA', type: 'DEBIT_CARD' as const, amount: 1000, active: true };
  const open = (wallets: (typeof goal | typeof debit)[]) =>
    render(
      <WalletTransferDialog
        open onOpenChange={noop} wallets={wallets as never} defaultToWalletId={9}
        context={context} onSuccess={noop}
      />,
    );

  it('sends one transfer from the account to the goal', async () => {
    open([goal, debit]);
    fireEvent.change(amountInput('Monto a transferir'), { target: { value: '250' } });
    fireEvent.click(screen.getByRole('button', { name: 'Transferir' }));
    await waitFor(() => expect(mocks.transfer).toHaveBeenCalledOnce());
    expect(mocks.transfer.mock.calls[0][0]).toMatchObject({ from_wallet_id: 3, to_wallet_id: 9, amount: 250 });
  });

  it('says what is missing when no other account can give the money', () => {
    open([goal, { ...debit, active: false }]);
    expect(screen.getByText(/Para ahorrar en Viaje necesitas otra cuenta/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Transferir' }).disabled).toBe(true);
  });
});

describe('amounts below zero inside a sentence', () => {
  // Without the word joiner, Safari leaves the minus on the line above.
  const whole = (amount: string) => `-\u2060$${amount}`;
  const debit = { id: 3, name: 'BBVA', type: 'DEBIT_CARD' as const, amount: -100, active: true };
  const cash = { id: 4, name: 'Efectivo', type: 'CASH' as const, amount: 0, active: true };

  it('transfer: the warning and the confirmation', async () => {
    render(
      <WalletTransferDialog
        open onOpenChange={noop} wallets={[debit, cash] as never} defaultFromWalletId={3} defaultToWalletId={4}
        context={context} onSuccess={noop}
      />,
    );
    fireEvent.change(amountInput('Monto a transferir'), { target: { value: '250' } });
    expect(document.body.textContent).toContain(`BBVA tiene ${whole('100.00')} y quedará en ${whole('350.00')}.`);
    fireEvent.click(screen.getByRole('button', { name: 'Transferir' }));
    await waitFor(() =>
      expect(document.body.textContent).toContain(`BBVA tiene ${whole('100.00')} y se descontarán $250.00.`),
    );
  });

  it('card payment: the wallet that does not have enough', async () => {
    Element.prototype.scrollIntoView = noop;
    render(
      <CreditCardPaymentDialog
        open onOpenChange={noop} prefillAmount={250} recordedDebt={1000} submitting={false} error={null}
        fundingWalletOptions={[debit] as never} onConfirm={async () => {}}
      />,
    );
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    fireEvent.keyDown(await screen.findByRole('option'), { key: 'Enter' });
    expect(document.body.textContent).toContain(`BBVA tiene ${whole('100.00')}. Baja el monto`);
  });
});
