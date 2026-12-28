'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Form, FormControl, FormField } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ToggleField } from '@/components/ui/toggle';
import {
  quickExpenseSchema,
  type QuickExpenseFormValues,
} from '@/schemas/transaction.schema';
import { formatMonthInPhrase, todayCalendarDate } from '@/lib/calendar-dates';
import { getCalendarFortnightRefForYmd } from '@/lib/fortnight-calendar';
import { isCreditOrStoreCardWalletType } from '@/domain/payment-method';
import { paidExpenseExceedsWalletBalance } from '@/lib/finance/expense-wallet-balance';
import { InsufficientWalletExpenseDialog } from '@/components/expenses/insufficient-wallet-expense';
import { formatCurrency } from '@/lib/utils';
import { walletOptionAmount } from '@/lib/ui/wallet-option-amount';
import { CategoryGroupedSelect } from '@/components/categories/CategoryGroupedSelect';
import { WalletIdentity } from '@/components/wallets/WalletIdentity';
import {
  CatalogErrorNotice,
  CatalogRetryButton,
  DraftNotice,
  NoWalletNotice,
} from '@/components/quick-capture/QuickFormNotices';
import { useQuickCatalogs, useQuickDraft } from '@/components/quick-capture/use-quick-form';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import {
  DateStepper,
  FieldClearButton,
  FormAmountRow,
  FormGroupedRow,
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OVERLAY_ROW_INPUT_CLASS,
  OVERLAY_ROW_TRIGGER_CLASS,
  OverlayErrorBanner,
  OverlayHint,
} from '@/components/overlay/overlay-form';

type QuickExpenseSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (values: QuickExpenseFormValues) => Promise<void>;
  error?: string | null;
};

const emptyValues = (): QuickExpenseFormValues => ({
  name: '',
  categoryId: 0,
  amount: 0,
  paymentMethodId: null,
  date: todayCalendarDate(),
  isPaid: false,
  applyWalletDelta: true,
});

function fortnightPreviewLabel(dateStr: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return 'Quincena según la fecha';
  const { year, month, period } = getCalendarFortnightRefForYmd(dateStr);
  const periodLabel =
    period === 'FIRST' ? '1ª quincena' : '2ª quincena';
  return `Va a: ${periodLabel} · ${formatMonthInPhrase(month, year)}`;
}

export function QuickExpenseSheet({
  open,
  onOpenChange,
  onSave,
  error,
}: QuickExpenseSheetProps) {
  const [submitting, setSubmitting] = useState(false);
  const {
    loading,
    failed,
    retry,
    categories,
    wallets: expenseWallets,
    withoutWallets,
  } = useQuickCatalogs(open, '/api/categories', { includeCards: true });

  const form = useForm<QuickExpenseFormValues>({
    resolver: zodResolver(quickExpenseSchema) as never,
    defaultValues: emptyValues(),
  });

  const isPaid = form.watch('isPaid');
  const applyWalletDelta = form.watch('applyWalletDelta');
  const dateValue = form.watch('date');
  const selectedWalletId = form.watch('paymentMethodId');
  const selectedAmount = form.watch('amount');
  const [confirmWithoutDelta, setConfirmWithoutDelta] = useState(false);
  const acceptWithoutDeltaRef = useRef(false);
  const preview = useMemo(
    () => fortnightPreviewLabel(dateValue || todayCalendarDate()),
    [dateValue],
  );

  const draft = useQuickDraft(form, open, emptyValues);

  useEffect(() => {
    if (!open || loading) return;
    const current = form.getValues('paymentMethodId');
    if (current != null && current > 0) return;
    if (expenseWallets.length !== 1) return;
    form.setValue('paymentMethodId', expenseWallets[0].id, {
      shouldValidate: true,
    });
  }, [open, loading, expenseWallets, form, draft.restored]);

  const selectedWallet = useMemo(
    () => expenseWallets.find((pm) => pm.id === Number(selectedWalletId)),
    [expenseWallets, selectedWalletId],
  );
  const isCardSelected = isCreditOrStoreCardWalletType(selectedWallet?.type);
  const fundingBalance = Number(selectedWallet?.amount ?? 0);
  const exceedsFundingBalance =
    Boolean(applyWalletDelta) &&
    paidExpenseExceedsWalletBalance({
      walletType: selectedWallet?.type,
      balance: fundingBalance,
      amount: Number(selectedAmount || 0),
      isPaid: Boolean(isPaid),
    });

  const handleSubmit = form.handleSubmit(async (values) => {
    if (exceedsFundingBalance && !acceptWithoutDeltaRef.current) {
      setConfirmWithoutDelta(true);
      return;
    }
    acceptWithoutDeltaRef.current = false;
    try {
      setSubmitting(true);
      await onSave({
        ...values,
        applyWalletDelta: exceedsFundingBalance ? false : values.applyWalletDelta,
      });
      draft.markSaved();
    } catch {
      // The host shows it through `error`.
    } finally {
      // Closed on a failure too, or it would cover the message.
      setConfirmWithoutDelta(false);
      setSubmitting(false);
    }
  });

  return (
    <>
    <ResponsiveOverlay
      open={open}
      onOpenChange={onOpenChange}
      title="Agregar gasto"
      description="La fecha elige la quincena. Puedes planificar o marcar como pagado."
      busy={submitting}
    >
      {({ handleSelectOpenChange }) => (
        <Form {...form}>
          <form onSubmit={handleSubmit} className="flex flex-col gap-3">
            <OverlayHint role="status">{preview}</OverlayHint>

            {draft.restored ? <DraftNotice onStartOver={draft.startOver} /> : null}
            {failed ? <CatalogErrorNotice /> : null}
            {error ? <OverlayErrorBanner>{error}</OverlayErrorBanner> : null}

            <div className={OVERLAY_GROUPED_CARD_CLASS}>
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormGroupedRow label="Nombre">
                    <div className="flex items-center gap-1">
                      <FormControl>
                        <Input
                          placeholder="Ej. doctor, Oxxo"
                          autoCapitalize="sentences"
                          autoComplete="off"
                          enterKeyHint="done"
                          spellCheck
                          disabled={loading || submitting}
                          className={OVERLAY_ROW_INPUT_CLASS}
                          {...field}
                        />
                      </FormControl>
                      {field.value ? (
                        <FieldClearButton
                          label="Borrar nombre"
                          onClear={() => field.onChange('')}
                        />
                      ) : null}
                    </div>
                  </FormGroupedRow>
                )}
              />

              <FormField
                control={form.control}
                name="amount"
                render={({ field }) => (
                  <FormAmountRow
                    value={field.value}
                    onChange={field.onChange}
                  />
                )}
              />

              <FormField
                control={form.control}
                name="date"
                render={({ field }) => (
                  <FormGroupedRow label="Fecha">
                    <DateStepper
                      value={field.value}
                      onChange={field.onChange}
                    />
                  </FormGroupedRow>
                )}
              />

              <FormField
                control={form.control}
                name="paymentMethodId"
                render={({ field }) => {
                  const selected = expenseWallets.find(
                    (pm) => pm.id === Number(field.value),
                  );
                  return (
                    <FormGroupedRow label="Billetera">
                      <Select
                        value={field.value ? String(field.value) : undefined}
                        onOpenChange={handleSelectOpenChange}
                        onValueChange={(value) => {
                          if (!value) return;
                          const id = parseInt(value, 10);
                          field.onChange(id);
                          // A card is charged at the moment of buying, as in Agregar movimiento.
                          const type = expenseWallets.find((pm) => pm.id === id)?.type;
                          if (isCreditOrStoreCardWalletType(type)) form.setValue('isPaid', true);
                        }}
                        disabled={loading || submitting}
                      >
                        <FormControl>
                          <SelectTrigger
                            className={OVERLAY_ROW_TRIGGER_CLASS}
                            aria-label="Billetera o tarjeta"
                          >
                            <SelectValue placeholder="Selecciona">
                              {selected ? (
                                <WalletIdentity
                                  name={selected.name}
                                  providerIconKey={selected.provider_icon_key}
                                  iconClassName="h-8 w-8 rounded-lg"
                                />
                              ) : null}
                            </SelectValue>
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {expenseWallets.map((pm) => (
                            <SelectItem key={pm.id} value={String(pm.id)}>
                              <span className="flex items-center justify-between gap-3">
                                <WalletIdentity
                                  name={pm.name}
                                  providerIconKey={pm.provider_icon_key}
                                  iconClassName="h-5 w-5 rounded-md"
                                />
                                <span className="font-sans text-xs tabular-nums text-muted-foreground">
                                  {walletOptionAmount(pm)}
                                </span>
                              </span>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </FormGroupedRow>
                  );
                }}
              />

              <FormField
                control={form.control}
                name="categoryId"
                render={({ field }) => (
                  <FormGroupedRow label="Categoría">
                    <CategoryGroupedSelect
                      categories={categories}
                      value={field.value ? Number(field.value) : undefined}
                      onValueChange={field.onChange}
                      onOpenChange={handleSelectOpenChange}
                      disabled={loading || submitting}
                      includeCategoryId={
                        field.value ? Number(field.value) : null
                      }
                      placeholder="Selecciona"
                      ariaLabel="Categoría"
                      triggerClassName={OVERLAY_ROW_TRIGGER_CLASS}
                    />
                  </FormGroupedRow>
                )}
              />
            </div>

            {withoutWallets ? <NoWalletNotice /> : null}

            <ToggleField
              layout="row"
              className="px-3"
              label={isCardSelected ? '¿Ya se cargó a la tarjeta?' : '¿Ya se pagó?'}
              helper={
                isCardSelected
                  ? isPaid
                    ? 'Se registra como compra de la tarjeta en esa fecha'
                    : 'Queda planificado en esa quincena; la deuda no cambia hasta marcarlo pagado'
                  : isPaid
                    ? 'Se registra como pagado en esa fecha'
                    : 'Queda planificado en esa quincena; la billetera no se mueve hasta pagarlo'
              }
              checked={Boolean(isPaid)}
              onCheckedChange={(checked) => form.setValue('isPaid', checked)}
              disabled={loading || submitting}
            />

            {isPaid ? (
              <ToggleField
                layout="row"
                className="px-3"
                label={isCardSelected ? 'Sumar a la deuda de la tarjeta' : 'Descontar de la billetera'}
                helper={
                  isCardSelected
                    ? applyWalletDelta
                      ? 'Se sumará a lo que debes en la tarjeta. Apaga esto si la deuda ya incluye la compra.'
                      : 'La deuda ya está al día: solo se registra el gasto.'
                    : exceedsFundingBalance && selectedWallet
                    ? `${selectedWallet.name} tiene ${formatCurrency(fundingBalance)}. El gasto supera el saldo, así que se registra sin descontarlo.`
                    : applyWalletDelta
                    ? 'Se restará del saldo. Apaga esto si el saldo ya incluye el pago.'
                    : 'El saldo ya está al día: solo se registra el gasto.'
                }
                checked={Boolean(applyWalletDelta) && !exceedsFundingBalance}
                onCheckedChange={(checked) =>
                  form.setValue('applyWalletDelta', checked)
                }
                disabled={loading || submitting || exceedsFundingBalance}
              />
            ) : null}

            <Button
              type="submit"
              disabled={submitting || loading || failed}
              className={OVERLAY_PRIMARY_BUTTON_CLASS}
            >
              {submitting ? 'Guardando…' : 'Guardar'}
            </Button>
            {failed ? <CatalogRetryButton onRetry={retry} /> : null}
          </form>
        </Form>
      )}
    </ResponsiveOverlay>
    <InsufficientWalletExpenseDialog
      open={confirmWithoutDelta}
      onOpenChange={setConfirmWithoutDelta}
      walletName={selectedWallet?.name ?? 'La billetera'}
      balance={fundingBalance}
      amount={Number(selectedAmount || 0)}
      busy={submitting}
      onAccept={() => {
        acceptWithoutDeltaRef.current = true;
        void handleSubmit();
      }}
    />
    </>
  );
}
