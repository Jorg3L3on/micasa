import { describe, expect, it } from 'vitest';
import { walletErrorMessage } from '@/components/wallets/wallet-error-copy';

describe('walletErrorMessage', () => {
  const show = (message: string) => walletErrorMessage(new Error(message), 'No se pudo guardar');

  it('hides texts in English', () => {
    expect(show('Failed to delete Wallet')).toBe('No se pudo guardar');
    expect(show('Validation error')).toBe('No se pudo guardar');
  });

  it('keeps messages already written in Spanish', () => {
    expect(show('Saldo insuficiente en la meta')).toBe('Saldo insuficiente en la meta');
  });

  it('keeps the advice of the screen when the server fails', () => {
    const error = Object.assign(new Error('No se pudo eliminar la billetera'), { status: 500 });
    expect(walletErrorMessage(error, 'Desactívala desde Editar')).toBe('Desactívala desde Editar');
  });

  it('falls back when there is no message', () => {
    expect(walletErrorMessage(null, 'No se pudo guardar')).toBe('No se pudo guardar');
  });
});
