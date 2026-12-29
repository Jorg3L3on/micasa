/** @vitest-environment jsdom */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  finance: { context: { type: 'user', id: 1 } as { type: string; id: number } },
  shell: { houses: [] as { id: number; name: string }[] },
  create: vi.fn(),
  wallets: vi.fn(),
  success: vi.fn(),
  openHouseTransfer: vi.fn(),
}));
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { id: '1' } } }) }));
vi.mock('@/context/finance-context', () => ({ useFinanceContext: () => mocks.finance }));
vi.mock('@/context/app-shell-context', () => ({ useAppShell: () => mocks.shell }));
vi.mock('@/lib/api/wallets', () => ({ getPaymentMethodOptions: mocks.wallets }));
vi.mock('@/lib/api/house-transfers', () => ({ createHouseTransfer: mocks.create }));
vi.mock('@/components/transfers/HouseTransferDialogs', () => ({ HouseTransferDialogs: () => null }));
vi.mock('@/components/quick-capture/QuickCaptureHost', () => ({
  useOptionalQuickCapture: () => ({ openHouseTransfer: mocks.openHouseTransfer }),
}));
vi.mock('sonner', () => ({ toast: { success: mocks.success } }));

import { QuickCaptureMenuItems } from '@/components/quick-capture/QuickCaptureMenuItems';
import { HouseTransferCreate } from '@/components/transfers/HouseTransferCreate';
import { DropdownMenu, DropdownMenuContent } from '@/components/ui/dropdown-menu';
import { todayCalendarDate } from '@/lib/calendar-dates';

const CASA = { id: 9, name: 'Casa' };
const PLAYA = { id: 10, name: 'Playa' };
const onClose = vi.fn();
const onChanged = vi.fn();

const open = () =>
  render(<HouseTransferCreate open session={1} onClose={onClose} onChanged={onChanged} />);
const typeAmount = async (value: string) =>
  fireEvent.change(await screen.findByRole('textbox', { name: /monto/i }), { target: { value } });
const saveButton = () => screen.getByRole('button', { name: 'Guardar' }) as HTMLButtonElement;
const ready = () => waitFor(() => expect(saveButton().disabled).toBe(false));

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true, addEventListener: () => {}, removeEventListener: () => {},
  }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.finance.context = { type: 'user', id: 1 };
  mocks.shell.houses = [CASA];
  mocks.create.mockResolvedValue({ id: 4 });
  mocks.wallets.mockImplementation(async ({ type }: { type: string }) =>
    type === 'user'
      ? [{ id: 7, name: 'BBVA', type: 'DEBIT_CARD', amount: 1000 }, { id: 3, name: 'Viaje', type: 'GOAL', amount: 10 }]
      : [{ id: 8, name: 'Banco', type: 'DEBIT_CARD', amount: 100 }],
  );
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('HouseTransferCreate', () => {
  it('says how each balance changes and saves both sides, dated today', async () => {
    open();
    await ready();
    await typeAmount('300');
    expect(
      await screen.findByText('BBVA pierde $300.00: pasa de $1,000.00 a $700.00. Banco recibe $300.00: pasa de $100.00 a $400.00.'),
    ).toBeTruthy();
    expect(screen.queryByLabelText('Casa')).toBeNull();
    fireEvent.click(saveButton());
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(mocks.create).toHaveBeenCalledWith({
      amount: 300, user_id: 1, house_id: 9, user_wallet_id: 7, house_wallet_id: 8,
      date: todayCalendarDate(), note: '', submission_id: expect.any(String),
    });
    expect(onClose).toHaveBeenCalledOnce();
    expect(mocks.success.mock.calls[0][1].action.label).toBe('Ver');
  });

  it('a double tap sends it once, also while the sheet closes', async () => {
    open();
    await ready();
    await typeAmount('300');
    const button = saveButton();
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    await ready();
    fireEvent.click(button);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.create).toHaveBeenCalledOnce();
  });

  it('keeps what was typed after a failure and retries as the same form', async () => {
    mocks.create.mockRejectedValueOnce(new Error('No se pudo conectar.'));
    open();
    await ready();
    await typeAmount('300');
    fireEvent.click(saveButton());
    expect(await screen.findByText('No se pudo conectar.')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    await ready();
    fireEvent.click(saveButton());
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(mocks.create.mock.calls[1][0]).toEqual(mocks.create.mock.calls[0][0]);
  });

  it('warns when the balance is not enough, and still saves', async () => {
    open();
    await ready();
    await typeAmount('1500');
    expect(await screen.findByText(/BBVA no tiene saldo suficiente y quedará en -\u2060\$500\.00/)).toBeTruthy();
    fireEvent.click(saveButton());
    await waitFor(() => expect(mocks.create).toHaveBeenCalledOnce());
  });

  it('with several houses, starts in the one on screen and otherwise waits for a choice', async () => {
    mocks.shell.houses = [CASA, PLAYA];
    open();
    expect((await screen.findByLabelText('Casa')).textContent).toBe('Elige la casa');
    expect(saveButton().disabled).toBe(true);
    cleanup();
    mocks.finance.context = { type: 'house', id: 10 };
    open();
    await ready();
    expect(screen.getByLabelText('Casa').textContent).toBe('Playa');
    expect(mocks.wallets).toHaveBeenCalledWith({ type: 'house', id: 10 });
  });

  it('saves it as pending when the house has no wallet', async () => {
    mocks.wallets.mockImplementation(async ({ type }: { type: string }) =>
      type === 'user' ? [{ id: 7, name: 'BBVA', type: 'CASH', amount: 1000 }] : [],
    );
    open();
    await ready();
    expect(screen.getByText(/Casa no tiene una billetera activa.*queda pendiente/)).toBeTruthy();
    await typeAmount('300');
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ house_wallet_id: null })),
    );
  });

  it('cannot save without a personal wallet, and says why', async () => {
    mocks.wallets.mockResolvedValue([]);
    open();
    expect(await screen.findByText(/No tienes una billetera activa/)).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
  });

  it('asks for the wallet when there are several', async () => {
    mocks.wallets.mockResolvedValue([
      { id: 7, name: 'BBVA', type: 'CASH', amount: 1 }, { id: 5, name: 'Caja', type: 'CASH', amount: 1 },
    ]);
    open();
    await ready();
    await typeAmount('300');
    fireEvent.click(saveButton());
    expect(await screen.findByText('Elige de qué billetera sale el dinero.')).toBeTruthy();
    expect(mocks.create).not.toHaveBeenCalled();
  });
});

describe('the "+" menu', () => {
  const menu = () =>
    render(<DropdownMenu open><DropdownMenuContent><QuickCaptureMenuItems /></DropdownMenuContent></DropdownMenu>);

  it('offers the transfer to who has a house', () => {
    menu();
    fireEvent.click(screen.getByText('Transferencia a la casa'));
    expect(mocks.openHouseTransfer).toHaveBeenCalledOnce();
  });

  it('hides it from who has none', () => {
    mocks.shell.houses = [];
    menu();
    expect(screen.getByText('Gasto')).toBeTruthy();
    expect(screen.queryByText('Transferencia a la casa')).toBeNull();
  });
});
