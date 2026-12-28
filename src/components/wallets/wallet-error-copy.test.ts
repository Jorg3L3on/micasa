import { describe, expect, it } from 'vitest';
import { walletErrorMessage } from '@/components/wallets/wallet-error-copy';

describe('walletErrorMessage', () => {
  const show = (message: string) => walletErrorMessage(new Error(message), 'No se pudo guardar');

  it('hides the English answers of the API', () => {
    expect(show('Failed to delete Wallet')).toBe('No se pudo guardar');
    expect(show('Validation error')).toBe('No se pudo guardar');
    expect(show('Wallet with this name already exists')).toContain('Ya existe');
  });

  it('keeps messages already written in Spanish', () => {
    expect(show('Saldo insuficiente en la meta')).toBe('Saldo insuficiente en la meta');
  });

  it('falls back when there is no message', () => {
    expect(walletErrorMessage(null, 'No se pudo guardar')).toBe('No se pudo guardar');
  });
});
