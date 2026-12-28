'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ToggleField } from '@/components/ui/toggle';
import { todayCalendarDate } from '@/lib/calendar-dates';
import { formatCurrency } from '@/lib/utils';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import {
  AmountRow,
  DateStepper,
  GroupedRow,
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OVERLAY_ROW_INPUT_CLASS,
  OverlayErrorBanner,
  OverlayHint,
} from '@/components/overlay/overlay-form';
import { OverDebtReasonFields } from '@/components/credit-cards/over-debt-reason-field';
import {
  cardDebtExcess,
  type CardBankChargeReasonValue,
} from '@/components/credit-cards/over-debt-reason';

export type CreditCardExternalPaymentSubmitPayload = {
  mode: 'external';
  amount: number;
  paid_at: string;
  note: string | null;
  adjusts_debt: boolean;
  bank_charge?: { reason: CardBankChargeReasonValue };
};

export type CreditCardExternalPaymentDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Period obligation amount. Null leaves the field empty (missing corte). */
  prefillAmount: number | null;
  /** Recorded card debt. An amount above it asks for a bank charge reason. */
  recordedDebt: number;
  /** Reason saved on the payment plan, when one applies to this card. */
  initialBankChargeReason?: CardBankChargeReasonValue | null;
  submitting: boolean;
  error: string | null;
  onConfirm: (data: CreditCardExternalPaymentSubmitPayload) => Promise<void>;
};

export const CreditCardExternalPaymentDialog = ({
  open,
  onOpenChange,
  prefillAmount,
  recordedDebt,
  initialBankChargeReason = null,
  submitting,
  error,
  onConfirm,
}: CreditCardExternalPaymentDialogProps) => {
  const [amount, setAmount] = useState<number | null>(null);
  const [paidAt, setPaidAt] = useState(todayCalendarDate());
  /** Set when the user steps past today: a payment already made has no future day. */
  const [futureTried, setFutureTried] = useState(false);
  const [note, setNote] = useState('');
  const [adjustsDebt, setAdjustsDebt] = useState(true);
  const [bankChargeReason, setBankChargeReason] =
    useState<CardBankChargeReasonValue | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const excess = adjustsDebt ? cardDebtExcess(amount, recordedDebt) : 0;
  const reasonMissing = excess > 0 && bankChargeReason == null;

  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Reset form state each time the dialog opens.
    setAmount(prefillAmount);
    setPaidAt(todayCalendarDate());
    setFutureTried(false);
    setNote('');
    setAdjustsDebt(true);
    setBankChargeReason(initialBankChargeReason);
    setLocalError(null);
  }, [open, prefillAmount, initialBankChargeReason]);

  const handlePaidAtChange = (next: string) => {
    const today = todayCalendarDate();
    setFutureTried(next > today);
    setPaidAt(next > today ? today : next);
  };

  const handleSubmit = async () => {
    if (submitting) return;
    setLocalError(null);

    if (amount == null || !Number.isFinite(amount) || amount <= 0) {
      setLocalError('Ingresa un monto válido.');
      return;
    }

    if (excess > 0 && bankChargeReason == null) return;

    await onConfirm({
      mode: 'external',
      amount,
      paid_at: paidAt,
      note: note.trim() || null,
      adjusts_debt: adjustsDebt,
      ...(excess > 0 && bankChargeReason
        ? { bank_charge: { reason: bankChargeReason } }
        : {}),
    });
  };

  const displayError = localError ?? error;

  return (
    <ResponsiveOverlay
      open={open}
      onOpenChange={onOpenChange}
      title="Ya pagado"
      description="Marca el pago como realizado sin descontar una billetera de efectivo o débito."
      busy={submitting}
    >
      {({ handleSelectOpenChange }) => (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void handleSubmit();
        }}
        className="flex flex-col gap-3"
        aria-busy={submitting}
      >
        {prefillAmount != null && prefillAmount > 0 ? (
          <Button
            type="button"
            variant="outline"
            className="h-11 self-start rounded-xl"
            onClick={() => setAmount(prefillAmount)}
          >
            Toca pagar este corte ({formatCurrency(prefillAmount)})
          </Button>
        ) : null}

        <div className={OVERLAY_GROUPED_CARD_CLASS}>
          <AmountRow
            id="external-amount"
            value={amount}
            onChange={setAmount}
            ariaLabel="Monto del pago"
          />

          <GroupedRow label="Fecha">
            <DateStepper value={paidAt} onChange={handlePaidAtChange} />
          </GroupedRow>

          <GroupedRow label="Nota">
            <Input
              id="external-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Opcional"
              aria-label="Nota del pago"
              autoCapitalize="sentences"
              className={OVERLAY_ROW_INPUT_CLASS}
            />
          </GroupedRow>
        </div>

        {futureTried ? (
          <OverlayHint role="status">La fecha no puede pasar de hoy.</OverlayHint>
        ) : null}

        <OverDebtReasonFields
          excess={excess}
          reason={bankChargeReason}
          onReasonChange={setBankChargeReason}
          onSelectOpenChange={handleSelectOpenChange}
        />

        <ToggleField
          layout="row"
          className="px-3"
          label="La deuda ya está ajustada al corte"
          helper="Solo bitácora: registra el movimiento sin volver a bajar la deuda de la tarjeta."
          checked={!adjustsDebt}
          onCheckedChange={(checked) => setAdjustsDebt(!checked)}
          aria-label="La deuda ya está ajustada al corte"
        />

        {displayError ? (
          <OverlayErrorBanner>{displayError}</OverlayErrorBanner>
        ) : null}

        <Button
          type="submit"
          disabled={submitting || reasonMissing}
          aria-busy={submitting}
          className={OVERLAY_PRIMARY_BUTTON_CLASS}
        >
          {submitting ? 'Guardando…' : 'Registrar pago'}
        </Button>
      </form>
      )}
    </ResponsiveOverlay>
  );
};
