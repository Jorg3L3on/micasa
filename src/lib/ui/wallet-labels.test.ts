import { describe, expect, it } from 'vitest';
import { walletDetailHref } from '@/lib/ui/wallet-detail-href';
import { walletOptionAmount } from '@/lib/ui/wallet-option-amount';

describe('walletOptionAmount', () => {
  it('shows a balance as money and a card as debt', () => {
    expect(walletOptionAmount({ type: 'DEBIT_CARD', amount: 500 })).toBe('$500.00');
    expect(walletOptionAmount({ type: 'CREDIT_CARD', amount: 500 })).toBe('Debes $500.00');
    expect(walletOptionAmount({ type: 'DEPARTMENT_STORE_CARD', amount: 0 })).toBe('Sin deuda');
    expect(walletOptionAmount({ type: 'CREDIT_CARD', amount: -20 })).toBe('A favor $20.00');
  });
});

describe('walletDetailHref', () => {
  it('opens a card on its own page', () => {
    expect(walletDetailHref({ id: 3, type: 'CREDIT_CARD' }, '?ownerId=1')).toBe('/credit-cards/3?ownerId=1');
    expect(walletDetailHref({ id: 2, type: 'CASH' }, '')).toBe('/wallets/2');
  });
});
