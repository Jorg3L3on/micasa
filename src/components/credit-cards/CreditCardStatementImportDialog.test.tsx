// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import CreditCardStatementImportDialog from './CreditCardStatementImportDialog';

afterEach(cleanup);

it('skips duplicates unless the user turns it off', async () => {
  window.matchMedia ??= vi.fn(() => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  render(
    <CreditCardStatementImportDialog
      open
      onOpenChange={vi.fn()}
      creditCardId={1}
      context={{ type: 'user', id: 1 } as never}
      categoryOptions={[]}
      statementImports={[]}
      walletProviderIconKey={null}
      walletName="Tarjeta"
      currentDebt={0}
      onSuccess={vi.fn()}
      onDownloadImport={vi.fn()}
      onRollbackClick={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: /Opciones/ }));
  const option = await screen.findByRole('switch', { name: 'Omitir duplicados' });
  expect(option.getAttribute('aria-checked')).toBe('true');
});
