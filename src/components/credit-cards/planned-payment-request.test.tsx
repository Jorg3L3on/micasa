/** @vitest-environment jsdom */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/context/finance-context', () => ({
  useFinanceContext: () => ({ context: { type: 'house', id: 1 } }),
}));
vi.mock('@/components/planner/EditCardPaymentPlanDialog', () => ({
  EditCardPaymentPlanDialog: (props: {
    open: boolean;
    fortnightLabel: string;
    onOpenChange: (open: boolean) => void;
  }) =>
    props.open ? (
      <button onClick={() => props.onOpenChange(false)}>Cerrar {props.fortnightLabel}</button>
    ) : null,
}));

import { CreditCardPlannedPaymentSection } from '@/components/credit-cards/CreditCardPlannedPaymentSection';
import type { CreditCardPaymentPlanView } from '@/types/catalog';

const item = {
  fortnightId: 7,
  fortnightLabel: 'Q7',
  period: 'FIRST',
  month: 12,
  year: 2026,
  plannerStatus: 'falta_dato',
  statementDueDate: '2026-12-10',
  outstandingBalance: 100,
  effectiveAmount: 0,
  paymentsAppliedToStatement: 0,
} as unknown as CreditCardPaymentPlanView;

afterEach(cleanup);

describe('Capturar asked from the card hero', () => {
  it('opens the dialog, tells the parent once, and can be asked again', () => {
    const handled = vi.fn();
    const section = (request: number | null) => (
      <CreditCardPlannedPaymentSection
        walletId={1}
        items={[item]}
        requestedCaptureFortnightId={request}
        onRequestedCaptureHandled={handled}
      />
    );
    const view = render(section(null));
    expect(screen.queryByText('Cerrar Q7')).toBeNull();

    view.rerender(section(7));
    expect(screen.queryByText('Cerrar Q7')).not.toBeNull();
    expect(handled).toHaveBeenCalledTimes(1);

    view.rerender(section(null));
    fireEvent.click(screen.getByText('Cerrar Q7'));
    expect(screen.queryByText('Cerrar Q7')).toBeNull();

    view.rerender(section(7));
    expect(screen.queryByText('Cerrar Q7')).not.toBeNull();
    expect(handled).toHaveBeenCalledTimes(2);
  });
});
