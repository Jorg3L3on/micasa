'use client';

import { useState } from 'react';
import { ErrorBanner } from '@/components/error-banner';
import {
  useDialogSubmit,
  useLoanDialogs,
} from '@/components/loans/dialogs/loan-dialogs-context';
import {
  GroupedRow,
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OVERLAY_ROW_INPUT_CLASS,
  OVERLAY_ROW_NUMBER_INPUT_CLASS,
  OVERLAY_ROW_TEXTAREA_CLASS,
  OVERLAY_ROW_TRIGGER_CLASS,
  OverlayHint,
} from '@/components/overlay/overlay-form';
import { useOverlaySelectOpenChange } from '@/components/overlay/responsive-overlay';
import { Button } from '@/components/ui/button';
import { CurrencyInput } from '@/components/ui/currency-input';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { updateLoan } from '@/lib/api/loans';
import { isPayrollLoan } from '@/lib/finance/loans-overview';
import type { LoanListItem } from '@/types/loans';

const NONE = 'none';

type PickOption = { id: number; name: string };

const PickRow = ({
  label,
  ariaLabel,
  value,
  onChange,
  options,
  noneLabel,
}: {
  label: string;
  ariaLabel: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly PickOption[];
  noneLabel?: string;
}) => {
  const handleSelectOpenChange = useOverlaySelectOpenChange();
  return (
    <GroupedRow label={label} labelWidth="wide">
      <Select value={value} onOpenChange={handleSelectOpenChange} onValueChange={onChange}>
        <SelectTrigger aria-label={ariaLabel} className={OVERLAY_ROW_TRIGGER_CLASS}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {noneLabel ? <SelectItem value={NONE}>{noneLabel}</SelectItem> : null}
          {options.map((option) => (
            <SelectItem key={option.id} value={String(option.id)}>
              {option.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </GroupedRow>
  );
};

/** What can change without touching installments or dates. */
export const LoanEditForm = ({ loan }: { loan: LoanListItem }) => {
  const { lenders, wallets, incomeTemplates, context, finish } = useLoanDialogs();
  const { submitting, error, submit } = useDialogSubmit();
  const payroll = isPayrollLoan(loan);
  const [name, setName] = useState(loan.name);
  const [lenderId, setLenderId] = useState(loan.lenderId ? String(loan.lenderId) : NONE);
  const [principal, setPrincipal] = useState(loan.principalAmount);
  const [walletId, setWalletId] = useState(
    loan.linkedWalletId ? String(loan.linkedWalletId) : NONE,
  );
  const [incomeId, setIncomeId] = useState(
    loan.incomeTemplateId ? String(loan.incomeTemplateId) : NONE,
  );
  const [notes, setNotes] = useState(loan.notes ?? '');
  const ready = name.trim() !== '' && principal > 0;
  const toId = (value: string) => (value === NONE ? null : Number(value));

  const handleSubmit = () =>
    submit(async () => {
      await updateLoan(
        loan.id,
        {
          name: name.trim(),
          ...(lenderId !== NONE && Number(lenderId) !== loan.lenderId
            ? { lenderId: Number(lenderId) }
            : {}),
          ...(principal !== loan.principalAmount ? { principalAmount: principal } : {}),
          linkedWalletId: toId(walletId),
          ...(payroll ? { incomeTemplateId: toId(incomeId) } : {}),
          notes: notes.trim() || null,
        },
        context,
      );
      await finish('Cambios guardados', 'back');
    });

  return (
    <form
      className="flex flex-col gap-3"
      aria-busy={submitting}
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) void handleSubmit();
      }}
    >
      <div className={OVERLAY_GROUPED_CARD_CLASS}>
        <GroupedRow label="Nombre" htmlFor="loan-edit-name" labelWidth="wide">
          <Input
            id="loan-edit-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            aria-invalid={name.trim() === ''}
            className={OVERLAY_ROW_INPUT_CLASS}
          />
        </GroupedRow>
        <PickRow
          label="Prestamista"
          ariaLabel="Prestamista"
          value={lenderId}
          onChange={setLenderId}
          options={lenders}
          noneLabel={loan.lenderId == null ? 'Sin prestamista' : undefined}
        />
        <GroupedRow label="Te prestaron" htmlFor="loan-edit-principal" labelWidth="wide">
          <CurrencyInput
            id="loan-edit-principal"
            hideSymbol
            grouped
            value={principal}
            onChange={setPrincipal}
            placeholder="0.00"
            aria-invalid={!(principal > 0)}
            className={OVERLAY_ROW_NUMBER_INPUT_CLASS}
          />
        </GroupedRow>
        <PickRow
          label="Billetera relacionada"
          ariaLabel="Billetera relacionada"
          value={walletId}
          onChange={setWalletId}
          options={wallets}
          noneLabel="Ninguna"
        />
        {payroll ? (
          <PickRow
            label="Ingreso relacionado"
            ariaLabel="Ingreso del que se descuenta"
            value={incomeId}
            onChange={setIncomeId}
            options={incomeTemplates}
            noneLabel="Ninguno"
          />
        ) : null}
        <GroupedRow label="Notas" htmlFor="loan-edit-notes" labelWidth="wide">
          <Textarea
            id="loan-edit-notes"
            value={notes}
            maxLength={500}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Opcional"
            rows={1}
            className={OVERLAY_ROW_TEXTAREA_CLASS}
          />
        </GroupedRow>
      </div>
      <OverlayHint>
        Las cuotas y sus fechas no cambian. Lo que te prestaron sirve para calcular intereses y
        cuánto ahorras al liquidar.
      </OverlayHint>
      {error ? <ErrorBanner>{error}</ErrorBanner> : null}
      <Button
        type="submit"
        className={OVERLAY_PRIMARY_BUTTON_CLASS}
        disabled={submitting || !ready}
      >
        {submitting ? 'Guardando…' : 'Guardar cambios'}
      </Button>
    </form>
  );
};
