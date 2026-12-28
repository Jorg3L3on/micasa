'use client';

import { useState } from 'react';
import { Plus } from 'lucide-react';
import { ErrorBanner } from '@/components/error-banner';
import { DialogTabs } from '@/components/loans/dialogs/loan-dialog-kit';
import {
  useDialogSubmit,
  useLoanDialogs,
} from '@/components/loans/dialogs/loan-dialogs-context';
import { LenderLogo, MONEY_CLASS } from '@/components/loans/loan-look';
import { monthYearLong } from '@/components/loans/loan-text';
import { PANEL_INSET_CLASS } from '@/components/monthly/monthly-panel-shell';
import {
  DateStepper,
  GroupedRow,
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OVERLAY_ROW_INPUT_CLASS,
  OVERLAY_ROW_NUMBER_INPUT_CLASS,
  OVERLAY_ROW_TRIGGER_CLASS,
  OverlayHint,
  OverlaySectionLabel,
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
import { createLoan } from '@/lib/api/loans';
import { createLender } from '@/lib/api/lenders';
import { formatDayMonth } from '@/lib/calendar-dates';
import { inferLenderProviderIconKey } from '@/lib/finance/lender-identity';
import {
  formatDateYmd,
  generateLoanPaymentSchedule,
  getLoanEndDate,
  parseYmdAsUtcDate,
} from '@/lib/finance/loan-schedule';
import { cn, formatCurrency } from '@/lib/utils';
import { createLoanSchema } from '@/schemas/loan.schema';
import type { LoanPaymentFrequencyValue } from '@/types/loans';

type LoanDraft = {
  /** A lender id, 'new' for "Otro", or empty. */
  lender: string;
  lenderName: string;
  name: string;
  principal: number;
  frequency: LoanPaymentFrequencyValue;
  payment: number;
  count: string;
  startDate: string;
  payroll: boolean;
  walletId: string;
  incomeTemplateId: string;
  notes: string;
};

type LoanDraftErrors = Partial<Record<keyof LoanDraft, string>>;

/** The second due date of a monthly loan that starts that day. */
const addOneMonth = (ymd: string): string => {
  const start = parseYmdAsUtcDate(ymd);
  return formatDateYmd(getLoanEndDate(start, 2, 'MONTHLY') ?? start);
};

const FieldError = ({ id, message }: { id: string; message?: string }) =>
  message ? (
    <p id={id} role="alert" className="px-3 py-2 text-xs text-destructive">
      {message}
    </p>
  ) : null;

const LenderTile = ({
  selected,
  onSelect,
  icon,
  label,
}: {
  selected: boolean;
  onSelect: () => void;
  icon: React.ReactNode;
  label: string;
}) => (
  <button
    type="button"
    aria-pressed={selected}
    onClick={onSelect}
    className={cn(
      'flex min-h-[4.5rem] min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl border bg-card px-2 py-2 text-xs font-medium transition-colors',
      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
      selected ? 'border-primary bg-primary/12 dark:bg-primary/20' : 'border-border/60 hover:bg-accent',
    )}
  >
    {icon}
    <span className="w-full truncate text-center">{label}</span>
  </button>
);

export const LoanCreateForm = ({ lenderId }: { lenderId?: number }) => {
  const { lenders, fundingWallets, incomeTemplates, context, todayYmd, finish } =
    useLoanDialogs();
  const { submitting, error, submit } = useDialogSubmit();
  const handleSelectOpenChange = useOverlaySelectOpenChange();
  const [draft, setDraft] = useState<LoanDraft>(() => ({
    lender: lenderId ? String(lenderId) : lenders.length === 0 ? 'new' : '',
    lenderName: '',
    name: '',
    principal: 0,
    frequency: 'MONTHLY',
    payment: 0,
    count: '',
    // Usually the first payment is a month after the loan.
    startDate: addOneMonth(todayYmd),
    payroll: false,
    walletId: '',
    incomeTemplateId: '',
    notes: '',
  }));
  const [errors, setErrors] = useState<LoanDraftErrors>({});
  const update = (change: Partial<LoanDraft>) => {
    setDraft((current) => ({ ...current, ...change }));
    setErrors((current) => {
      const next = { ...current };
      for (const key of Object.keys(change)) delete next[key as keyof LoanDraft];
      return next;
    });
  };

  const count = Number(draft.count);
  const validCount = Number.isInteger(count) && count > 0 && count <= 1200;
  const total = validCount ? Math.round(draft.payment * count * 100) / 100 : 0;
  const interest = Math.round((total - draft.principal) * 100) / 100;
  const start = parseYmdAsUtcDate(draft.startDate);
  const end = validCount ? getLoanEndDate(start, count, draft.frequency) : null;
  const firstDue = formatDateYmd(
    generateLoanPaymentSchedule({
      startDate: start,
      paymentAmount: 1,
      paymentCount: 1,
      frequency: draft.frequency,
    })[0]!.dueDate,
  );
  const selectedWallet = fundingWallets.find((row) => String(row.id) === draft.walletId);

  const validate = (): LoanDraftErrors => {
    const next: LoanDraftErrors = {};
    if (!draft.lender) next.lender = 'Elige quién te prestó.';
    if (draft.lender === 'new' && !draft.lenderName.trim()) {
      next.lenderName = 'Escribe el nombre de quien te prestó.';
    }
    if (!draft.name.trim()) next.name = 'Ponle un nombre al préstamo.';
    if (!(draft.payment > 0)) next.payment = 'Escribe cuánto pagas en cada cuota.';
    if (!validCount) next.count = 'Escribe cuántas cuotas son.';
    if (!draft.payroll && !draft.walletId) next.walletId = 'Elige de dónde sale el pago.';
    return next;
  };

  const handleSubmit = () => {
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    void submit(async () => {
      let targetId = Number(draft.lender);
      if (draft.lender === 'new') {
        const name = draft.lenderName.trim();
        const known = lenders.find((row) => row.name.toLowerCase() === name.toLowerCase());
        const providerIconKey = inferLenderProviderIconKey(name);
        targetId = (
          known ??
          (await createLender({ name, ...(providerIconKey ? { providerIconKey } : {}) }, context))
        ).id;
      }
      const parsed = createLoanSchema.safeParse({
        name: draft.name,
        lenderId: targetId,
        type: draft.payroll ? 'PAYROLL' : 'PERSONAL',
        // Without it there is no interest to show: it counts as the total.
        principalAmount: draft.principal > 0 ? draft.principal : total,
        paymentAmount: draft.payment,
        paymentCount: count,
        frequency: draft.frequency,
        startDate: draft.startDate,
        paymentSource: draft.payroll ? 'PAYROLL_DEDUCTION' : 'WALLET',
        sourceWalletId: draft.payroll ? null : draft.walletId,
        incomeTemplateId: draft.payroll ? draft.incomeTemplateId || null : null,
        notes: draft.notes.trim() || null,
      });
      if (!parsed.success) {
        throw new Error(parsed.error.issues[0]?.message ?? 'Revisa los datos del préstamo.');
      }
      await createLoan(parsed.data, context);
      await finish(`${parsed.data.name} agregado`);
    });
  };

  return (
    <form
      className="flex flex-col gap-3"
      aria-busy={submitting}
      onSubmit={(event) => {
        event.preventDefault();
        handleSubmit();
      }}
    >
      <OverlaySectionLabel>¿Quién te prestó?</OverlaySectionLabel>
      <div role="group" aria-label="Prestamista" className="grid grid-cols-3 gap-2">
        {lenders.map((lender) => (
          <LenderTile
            key={lender.id}
            selected={draft.lender === String(lender.id)}
            onSelect={() => update({ lender: String(lender.id) })}
            icon={<LenderLogo name={lender.name} providerIconKey={lender.providerIconKey} />}
            label={lender.name}
          />
        ))}
        <LenderTile
          selected={draft.lender === 'new'}
          onSelect={() => update({ lender: 'new' })}
          icon={
            <span className="grid size-8 place-items-center rounded-full bg-muted">
              <Plus aria-hidden className="size-4" />
            </span>
          }
          label="Otro"
        />
      </div>
      <FieldError id="loan-lender-error" message={errors.lender} />
      {draft.lender === 'new' ? (
        <div className={OVERLAY_GROUPED_CARD_CLASS}>
          <GroupedRow label="¿Quién?" htmlFor="loan-lender-name" labelWidth="wide">
            <Input
              id="loan-lender-name"
              value={draft.lenderName}
              onChange={(event) => update({ lenderName: event.target.value })}
              placeholder="Banco, tienda o persona"
              aria-invalid={Boolean(errors.lenderName)}
              aria-describedby="loan-lender-name-error"
              className={OVERLAY_ROW_INPUT_CLASS}
            />
          </GroupedRow>
          <FieldError id="loan-lender-name-error" message={errors.lenderName} />
        </div>
      ) : null}

      <div className={OVERLAY_GROUPED_CARD_CLASS}>
        <GroupedRow label="Nombre" htmlFor="loan-name" labelWidth="wide">
          <Input
            id="loan-name"
            value={draft.name}
            onChange={(event) => update({ name: event.target.value })}
            placeholder="Lavadora, auto…"
            aria-invalid={Boolean(errors.name)}
            aria-describedby="loan-name-error"
            className={OVERLAY_ROW_INPUT_CLASS}
          />
        </GroupedRow>
        <FieldError id="loan-name-error" message={errors.name} />
        <GroupedRow label="Te prestaron" htmlFor="loan-principal" labelWidth="wide">
          <CurrencyInput
            id="loan-principal"
            hideSymbol
            grouped
            value={draft.principal}
            onChange={(principal) => update({ principal })}
            placeholder="0.00"
            className={OVERLAY_ROW_NUMBER_INPUT_CLASS}
          />
        </GroupedRow>
      </div>

      <OverlaySectionLabel>¿Cómo lo pagas?</OverlaySectionLabel>
      <DialogTabs
        value={draft.frequency}
        onChange={(frequency) => update({ frequency })}
        ariaLabel="Cada cuánto pagas"
        options={[
          { value: 'WEEKLY', label: 'Semana' },
          { value: 'FORTNIGHTLY', label: 'Quincena' },
          { value: 'MONTHLY', label: 'Mes' },
        ]}
      />
      <div className={OVERLAY_GROUPED_CARD_CLASS}>
        <GroupedRow label="Cada cuota" htmlFor="loan-payment" labelWidth="wide">
          <CurrencyInput
            id="loan-payment"
            hideSymbol
            grouped
            value={draft.payment}
            onChange={(payment) => update({ payment })}
            placeholder="0.00"
            aria-invalid={Boolean(errors.payment)}
            aria-describedby="loan-payment-error"
            className={OVERLAY_ROW_NUMBER_INPUT_CLASS}
          />
        </GroupedRow>
        <FieldError id="loan-payment-error" message={errors.payment} />
        <GroupedRow label="Cuotas" htmlFor="loan-count" labelWidth="wide">
          <Input
            id="loan-count"
            inputMode="numeric"
            value={draft.count}
            onChange={(event) => update({ count: event.target.value.replace(/\D/g, '') })}
            placeholder="¿Cuántas son?"
            aria-invalid={Boolean(errors.count)}
            aria-describedby="loan-count-error"
            className={OVERLAY_ROW_NUMBER_INPUT_CLASS}
          />
        </GroupedRow>
        <FieldError id="loan-count-error" message={errors.count} />
        <GroupedRow label="Primer pago" labelWidth="wide">
          <DateStepper
            value={draft.startDate}
            onChange={(startDate) => update({ startDate })}
            label="Primer pago"
            showIcon={false}
          />
        </GroupedRow>
      </div>
      {firstDue !== draft.startDate ? (
        <OverlayHint>
          Por quincena, las cuotas caen el 1 y el 16. La primera será el {formatDayMonth(firstDue)}.
        </OverlayHint>
      ) : null}

      <DialogTabs
        value={draft.payroll ? 'payroll' : 'wallet'}
        onChange={(value) => update({ payroll: value === 'payroll' })}
        ariaLabel="De dónde sale el pago"
        options={[
          { value: 'wallet', label: 'De una billetera' },
          { value: 'payroll', label: 'De mi nómina' },
        ]}
      />
      <div className={OVERLAY_GROUPED_CARD_CLASS}>
        {draft.payroll ? (
          <GroupedRow label="Ingreso" labelWidth="wide">
            <Select
              value={draft.incomeTemplateId || 'none'}
              onOpenChange={handleSelectOpenChange}
              onValueChange={(value) =>
                update({ incomeTemplateId: value === 'none' ? '' : value })
              }
            >
              <SelectTrigger
                aria-label="Ingreso del que se descuenta"
                className={OVERLAY_ROW_TRIGGER_CLASS}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Sin ingreso relacionado</SelectItem>
                {incomeTemplates.map((template) => (
                  <SelectItem key={template.id} value={String(template.id)}>
                    {template.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </GroupedRow>
        ) : (
          <>
            <GroupedRow label="Sale de" labelWidth="wide">
              <Select
                value={draft.walletId || undefined}
                onOpenChange={handleSelectOpenChange}
                onValueChange={(walletId) => update({ walletId })}
              >
                <SelectTrigger
                  aria-label="Billetera de donde sale el pago"
                  aria-invalid={Boolean(errors.walletId)}
                  className={OVERLAY_ROW_TRIGGER_CLASS}
                >
                  <SelectValue placeholder="Elige una billetera">
                    {selectedWallet?.name}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {fundingWallets.map((wallet) => (
                    <SelectItem key={wallet.id} value={String(wallet.id)}>
                      {wallet.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </GroupedRow>
            <FieldError id="loan-wallet-error" message={errors.walletId} />
          </>
        )}
        <GroupedRow label="Nota" htmlFor="loan-notes" labelWidth="wide">
          <Input
            id="loan-notes"
            value={draft.notes}
            maxLength={500}
            onChange={(event) => update({ notes: event.target.value })}
            placeholder="Opcional"
            className={OVERLAY_ROW_INPUT_CLASS}
          />
        </GroupedRow>
      </div>

      {total > 0 ? (
        <div className={cn(PANEL_INSET_CLASS, 'px-3.5 py-3')} aria-live="polite">
          <p className="flex justify-between gap-3 text-sm font-semibold">
            <span>Pagarás en total</span>
            <span className={MONEY_CLASS}>{formatCurrency(total)}</span>
          </p>
          <p className="mt-1 flex flex-wrap justify-between gap-x-3 text-xs text-muted-foreground tabular-nums">
            <span>
              {!(draft.principal > 0)
                ? 'Escribe cuánto te prestaron para ver los intereses'
                : interest > 0
                  ? `${formatCurrency(interest)} de intereses`
                  : 'Sin intereses'}
            </span>
            {end ? <span>Terminas en {monthYearLong(formatDateYmd(end))}</span> : null}
          </p>
        </div>
      ) : null}

      {error ? <ErrorBanner>{error}</ErrorBanner> : null}
      <Button type="submit" className={OVERLAY_PRIMARY_BUTTON_CLASS} disabled={submitting}>
        {submitting ? 'Guardando…' : 'Agregar préstamo'}
      </Button>
    </form>
  );
};

/** Only the lender. Its first loan comes right after. */
export const LenderCreateForm = () => {
  const { lenders, context, refresh, replace } = useLoanDialogs();
  const { submitting, error, submit } = useDialogSubmit();
  const [name, setName] = useState('');
  const trimmed = name.trim();

  const handleSubmit = () =>
    submit(async () => {
      if (lenders.some((row) => row.name.toLowerCase() === trimmed.toLowerCase())) {
        throw new Error(`${trimmed} ya está en tu lista.`);
      }
      const providerIconKey = inferLenderProviderIconKey(trimmed);
      const lender = await createLender(
        { name: trimmed, ...(providerIconKey ? { providerIconKey } : {}) },
        context,
      );
      await refresh();
      replace({ kind: 'create', lenderId: lender.id });
    });

  return (
    <form
      className="flex flex-col gap-3"
      aria-busy={submitting}
      onSubmit={(event) => {
        event.preventDefault();
        if (trimmed) void handleSubmit();
      }}
    >
      <div className="flex justify-center py-2">
        {trimmed ? (
          <LenderLogo name={trimmed} className="size-20 text-2xl" iconClassName="size-9" />
        ) : (
          <span className="grid size-20 place-items-center rounded-full border border-dashed border-border text-muted-foreground">
            <Plus aria-hidden className="size-7" />
          </span>
        )}
      </div>
      <div className={OVERLAY_GROUPED_CARD_CLASS}>
        <GroupedRow label="Nombre" htmlFor="lender-name">
          <Input
            id="lender-name"
            value={name}
            maxLength={120}
            onChange={(event) => setName(event.target.value)}
            placeholder="Banco, tienda o persona"
            className={OVERLAY_ROW_INPUT_CLASS}
          />
        </GroupedRow>
      </div>
      <OverlayHint>
        Si es un banco o tienda conocida, MiCasa le pone su logo. Al guardar puedes agregar su
        primer préstamo.
      </OverlayHint>
      {error ? <ErrorBanner>{error}</ErrorBanner> : null}
      <Button
        type="submit"
        className={OVERLAY_PRIMARY_BUTTON_CLASS}
        disabled={submitting || !trimmed}
      >
        {submitting ? 'Guardando…' : 'Guardar y agregar préstamo'}
      </Button>
    </form>
  );
};
