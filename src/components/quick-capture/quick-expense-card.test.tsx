/** @vitest-environment jsdom */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  wallets: vi.fn(),
  context: { context: { type: 'user', id: 1 } },
}));
vi.mock('@/context/finance-context', () => ({ useFinanceContext: () => mocks.context }));
vi.mock('@/lib/api/wallets', () => ({ getPaymentMethodOptions: mocks.wallets }));
vi.mock('@/lib/api/client-fetch', () => ({
  clientFetchFromApi: vi.fn(async () => [{ id: 5, name: 'Súper', kind: 'EXPENSE' }]),
}));

import { QuickExpenseSheet } from '@/components/quick-capture/QuickExpenseSheet';

const card = { id: 8, name: 'Nu', type: 'CREDIT_CARD', amount: 1000, credit_limit: 5000 };
const cash = { id: 3, name: 'Efectivo', type: 'CASH', amount: 900 };

beforeEach(() => {
  const noop = () => {};
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: noop, removeEventListener: noop }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = noop;
  Element.prototype.hasPointerCapture = () => false;
  mocks.wallets.mockResolvedValue([cash, card]);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const choose = async (name: RegExp) => {
  const trigger = await screen.findByRole('combobox', { name: 'Billetera o tarjeta' });
  await waitFor(() => expect(trigger.hasAttribute('disabled')).toBe(false));
  trigger.focus();
  await userEvent.keyboard('{Enter}');
  await userEvent.click(await screen.findByRole('option', { name }));
};
const isOn = (name: string) => screen.getByRole('switch', { name }).getAttribute('aria-checked') === 'true';

describe('QuickExpenseSheet with a card', () => {
  it('turns on the charge and names the toggle after the card debt', async () => {
    render(<QuickExpenseSheet open onOpenChange={() => {}} onSave={async () => {}} />);
    await choose(/Nu/);
    expect(isOn('¿Ya se cargó a la tarjeta?')).toBe(true);
    expect(isOn('Sumar a la deuda de la tarjeta')).toBe(true);
    expect(screen.queryByRole('switch', { name: 'Descontar de la billetera' })).toBeNull();
    fireEvent.click(screen.getByRole('switch', { name: 'Sumar a la deuda de la tarjeta' }));
    expect(screen.getByText(/La deuda ya está al día/)).toBeTruthy();
  });

  it('keeps cash as it was: planned until marked as paid', async () => {
    render(<QuickExpenseSheet open onOpenChange={() => {}} onSave={async () => {}} />);
    await choose(/Efectivo/);
    expect(isOn('¿Ya se pagó?')).toBe(false);
    fireEvent.click(screen.getByRole('switch', { name: '¿Ya se pagó?' }));
    expect(isOn('Descontar de la billetera')).toBe(true);
  });

  it('shows the reason when the card has no credit left', async () => {
    render(
      <QuickExpenseSheet
        open onOpenChange={() => {}} onSave={async () => {}}
        error="El gasto supera el crédito disponible"
      />,
    );
    expect(await screen.findByText('El gasto supera el crédito disponible')).toBeTruthy();
  });
});
