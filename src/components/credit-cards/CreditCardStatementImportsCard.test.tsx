/** @vitest-environment jsdom */

import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CreditCardStatementImportListItem } from '@/types/catalog';
import { CreditCardStatementImportsCard } from './CreditCardStatementImportsCard';

const row = (
  id: number,
  extra: Partial<CreditCardStatementImportListItem> = {},
): CreditCardStatementImportListItem => ({
  id,
  provider: 'CA_DEPARTAMENTAL',
  created_at: '2026-03-12T18:00:00.000Z',
  period_start: '2026-02-11T18:00:00.000Z',
  period_end: '2026-03-10T18:00:00.000Z',
  account_number: null,
  statement_issue_date: null,
  payment_due_date: null,
  total_due: 1208.3,
  minimum_payment: null,
  file_name: 'estado.pdf',
  has_file: true,
  expense_count: 2,
  debt_recorded: true,
  debt_synced: true,
  parse_warnings: [],
  ...extra,
});

const setup = (imports: CreditCardStatementImportListItem[]) => {
  const onDownload = vi.fn();
  const onRollback = vi.fn();
  const view = render(
    <CreditCardStatementImportsCard imports={imports} onDownload={onDownload} onRollback={onRollback} />,
  );
  return { ...view, onDownload, onRollback, user: userEvent.setup() };
};

afterEach(cleanup);

describe('CreditCardStatementImportsCard', () => {
  it('shows nothing on a card that never had an import', () => {
    expect(setup([]).container.innerHTML).toBe('');
  });

  it('downloads and undoes the import of its own row', async () => {
    const { user, onDownload, onRollback } = setup([row(7)]);
    await user.click(screen.getByRole('button', { name: /^Descargar PDF/ }));
    await user.click(screen.getByRole('button', { name: /^Revertir importación/ }));
    expect(onDownload).toHaveBeenCalledWith(7);
    expect(onRollback).toHaveBeenCalledWith(7);
  });

  it('can still be undone when the PDF was not kept', () => {
    setup([row(7, { has_file: false, file_name: null })]);
    expect(screen.queryByRole('button', { name: /^Descargar PDF/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^Revertir importación/ })).toBeTruthy();
  });

  it('reaches every import, however old', async () => {
    const { user } = setup(Array.from({ length: 6 }, (_, i) => row(i + 1)));
    expect(screen.getAllByRole('listitem')).toHaveLength(4);
    await user.click(screen.getByRole('button', { name: 'Ver 2 más' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(6);
  });
});
