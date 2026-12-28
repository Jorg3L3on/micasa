import { describe, expect, it } from 'vitest';
import { coerceToCalendarDate, coerceToCalendarDayStart } from '@/lib/calendar-dates';
import {
  computeObligationBreakdownFromLedger,
  resolveCreditCardStatementWindow,
  type CardLedgerExpenseRow,
  type CardLedgerPaymentRow,
} from '@/lib/finance/credit-card-statement.service';

describe('computeObligationBreakdownFromLedger', () => {
  const asOf = new Date(Date.UTC(2026, 2, 10));
  const window = resolveCreditCardStatementWindow(asOf, 15, 20);
  const cardId = 42;

  it('matches statement purchases and applied payments', () => {
    const expenses: CardLedgerExpenseRow[] = [
      {
        wallet_id: cardId,
        amount: 100,
        effectiveAt: new Date(Date.UTC(2026, 0, 20)),
      },
      {
        wallet_id: cardId,
        amount: 50,
        effectiveAt: new Date(Date.UTC(2026, 1, 10)),
      },
    ];
    const payments: CardLedgerPaymentRow[] = [
      {
        credit_card_wallet_id: cardId,
        amount: 40,
        paid_at: new Date(Date.UTC(2026, 1, 18)),
      },
    ];

    const map = computeObligationBreakdownFromLedger(
      [cardId],
      window,
      expenses,
      payments,
    );
    const row = map.get(cardId)!;
    expect(row.last_statement_balance).toBe(150);
    expect(row.payments_applied_to_statement).toBe(40);
    expect(row.next_due_payment).toBe(110);
  });

  it('sums current cycle purchases separately', () => {
    const expenses: CardLedgerExpenseRow[] = [
      {
        wallet_id: cardId,
        amount: 200,
        effectiveAt: window.currentCycleStart,
      },
      {
        wallet_id: cardId,
        amount: 50,
        effectiveAt: window.currentCycleEnd,
      },
    ];
    const map = computeObligationBreakdownFromLedger(
      [cardId],
      window,
      expenses,
      [],
    );
    expect(map.get(cardId)!.current_cycle_purchases).toBe(250);
  });

  it('does not count same-UTC-day payment before cutoff instant toward statement', () => {
    const expenses: CardLedgerExpenseRow[] = [
      {
        wallet_id: cardId,
        amount: 200,
        effectiveAt: new Date(Date.UTC(2026, 0, 20)),
      },
    ];
    const payments: CardLedgerPaymentRow[] = [
      {
        credit_card_wallet_id: cardId,
        amount: 200,
        paid_at: new Date(Date.UTC(2026, 1, 15, 10, 0, 0, 0)),
      },
    ];

    const map = computeObligationBreakdownFromLedger(
      [cardId],
      window,
      expenses,
      payments,
    );
    const row = map.get(cardId)!;
    expect(row.last_statement_balance).toBe(200);
    expect(row.payments_applied_to_statement).toBe(0);
    expect(row.next_due_payment).toBe(200);
  });

  it('counts same-UTC-day payment after cutoff instant toward statement', () => {
    const expenses: CardLedgerExpenseRow[] = [
      {
        wallet_id: cardId,
        amount: 200,
        effectiveAt: new Date(Date.UTC(2026, 0, 20)),
      },
    ];
    const payments: CardLedgerPaymentRow[] = [
      {
        credit_card_wallet_id: cardId,
        amount: 200,
        paid_at: new Date(Date.UTC(2026, 1, 15, 14, 0, 0, 0)),
      },
    ];

    const map = computeObligationBreakdownFromLedger(
      [cardId],
      window,
      expenses,
      payments,
    );
    const row = map.get(cardId)!;
    expect(row.payments_applied_to_statement).toBe(200);
    expect(row.next_due_payment).toBe(0);
  });
});

describe('purchases on the edges of a cycle, by civil day', () => {
  // Corte 15: statement 16 ene – 15 feb, open cycle 16 feb – 15 mar.
  const window = resolveCreditCardStatementWindow(coerceToCalendarDate('2026-03-10'), 15, 20);

  describe.each([
    ['06:00 UTC', coerceToCalendarDayStart],
    ['12:00 UTC', coerceToCalendarDate],
  ])('stored at %s', (_hour, store) => {
    it.each([
      ['2026-01-15', 'none'],
      ['2026-01-16', 'statement'],
      ['2026-02-15', 'statement'],
      ['2026-02-16', 'cycle'],
      ['2026-03-15', 'cycle'],
      ['2026-03-16', 'none'],
    ])('%s counts in: %s', (ymd, bucket) => {
      const row = computeObligationBreakdownFromLedger(
        [42],
        window,
        [{ wallet_id: 42, amount: 100, effectiveAt: store(ymd) }],
        [],
      ).get(42)!;
      expect(row.last_statement_balance).toBe(bucket === 'statement' ? 100 : 0);
      expect(row.current_cycle_purchases).toBe(bucket === 'cycle' ? 100 : 0);
      expect(row.next_due_payment).toBe(bucket === 'statement' ? 100 : 0);
    });

    it('resolves the window of a purchase on, before and after the cutoff', () => {
      const endFor = (ymd: string) =>
        resolveCreditCardStatementWindow(store(ymd), 15, 20).statementEnd;
      expect(endFor('2026-03-14')).toEqual(coerceToCalendarDate('2026-02-15'));
      expect(endFor('2026-03-15')).toEqual(coerceToCalendarDate('2026-03-15'));
      expect(endFor('2026-03-16')).toEqual(coerceToCalendarDate('2026-03-15'));
    });
  });
});
