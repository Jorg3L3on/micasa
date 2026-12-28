'use client';

import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog';
import { IncomeFormFields } from '@/components/incomes/IncomeFormFields';
import {
  FormAmountHero,
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OVERLAY_SECONDARY_BUTTON_CLASS,
  OverlayErrorBanner,
  OverlayHint,
} from '@/components/overlay/overlay-form';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import { HouseTransferDialogs } from '@/components/transfers/HouseTransferDialogs';
import { Button } from '@/components/ui/button';
import { Form, FormField } from '@/components/ui/form';
import { useFinanceContext } from '@/context/finance-context';
import { isGoalWalletType, isTransferableWalletType } from '@/domain/payment-method';
import { clientFetchFromApi } from '@/lib/api/client-fetch';
import { deleteIncome, editIncome, getIncomeDetail } from '@/lib/api/incomes';
import { getPaymentMethodOptions } from '@/lib/api/wallets';
import { userFacingErrorMessage } from '@/lib/user-facing-error';
import { wholeAmount } from '@/lib/money';
import { cn, formatCurrency } from '@/lib/utils';
import {
  editIncomeFormSchema,
  type EditIncomeFormValues,
  type EditIncomePayload,
} from '@/schemas/income.schema';
import type { CategoryOption, PaymentMethodOption } from '@/types/catalog';
import type { IncomeDetailDto } from '@/types/income';

export type IncomeDialogStep = 'edit' | 'delete';

type IncomeDialogsProps = {
  incomeId: number;
  /** Null while the last overlay closes. */
  step: IncomeDialogStep | null;
  onStepChange: (step: IncomeDialogStep | null) => void;
  /** After an edit or a delete was saved. */
  onChanged: () => void;
};

type Loaded = {
  income: IncomeDetailDto;
  wallets: PaymentMethodOption[];
  categories: CategoryOption[];
};

const toFormValues = (income: IncomeDetailDto): EditIncomeFormValues => ({
  name: income.name,
  amount: income.amount,
  date: income.date,
  walletId: income.wallet?.id ?? 0,
  categoryId: income.categoryId ?? 0,
});

/** Only what changed, so an untouched field is never rewritten. */
const changedFields = (
  before: EditIncomeFormValues,
  after: EditIncomeFormValues,
): EditIncomePayload => ({
  ...(after.name !== before.name ? { source: after.name } : {}),
  ...(after.amount !== before.amount ? { amount: after.amount } : {}),
  ...(after.date !== before.date ? { received_at: after.date } : {}),
  ...(after.walletId !== before.walletId && after.walletId > 0
    ? { wallet_id: after.walletId }
    : {}),
  ...(after.categoryId !== before.categoryId && after.categoryId > 0
    ? { category_id: after.categoryId }
    : {}),
});

export const incomeDeleteCopy = (income: IncomeDetailDto): string => {
  if (!income.credited || income.wallet == null) {
    return 'El ingreso se borra. No se había sumado a una billetera, así que ningún saldo cambia. No se puede deshacer.';
  }
  const { name, amount } = income.wallet;
  return `El ingreso se borra y se resta de ${name}: su saldo pasa de ${wholeAmount(amount)} a ${wholeAmount(amount - income.amount)}. No se puede deshacer.`;
};

/** Edit form and delete confirmation of one income, for every list that shows incomes. */
export const IncomeDialogs = ({
  incomeId,
  step,
  onStepChange,
  onChanged,
}: IncomeDialogsProps) => {
  const { context } = useFinanceContext();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  /** The transfer behind a locked income, once the person asks to see it. */
  const [shownTransferId, setShownTransferId] = useState<number | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);
  const form = useForm<EditIncomeFormValues>({
    resolver: zodResolver(editIncomeFormSchema),
    defaultValues: { name: '', amount: 0, date: '', walletId: 0, categoryId: 0 },
  });

  const forget = () => {
    setLoaded(null);
    setLoadError(null);
    setError(null);
  };
  const isOpen = step != null;
  const [wasOpen, setWasOpen] = useState(false);
  if (isOpen !== wasOpen) {
    // Cleared on opening, not on closing: the sheet keeps its content while it slides away.
    setWasOpen(isOpen);
    if (isOpen) forget();
  }

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const fetchIncome = async () => {
      try {
        const [income, options, categories] = await Promise.all([
          getIncomeDetail(incomeId, context),
          getPaymentMethodOptions(context),
          clientFetchFromApi<CategoryOption[]>('/api/categories?kind=income', undefined, context),
        ]);
        if (cancelled) return;
        const wallets = options.filter(
          ({ type }) => isTransferableWalletType(type) && !isGoalWalletType(type),
        );
        // An archived wallet is not offered, but the income still shows where it is.
        if (income.wallet && !wallets.some(({ id }) => id === income.wallet?.id)) {
          wallets.unshift(income.wallet);
        }
        form.reset(toFormValues(income));
        setLoaded({ income, wallets, categories });
      } catch (err) {
        if (!cancelled) setLoadError(userFacingErrorMessage(err, 'No se pudo cargar el ingreso.'));
      }
    };
    void fetchIncome();
    return () => {
      cancelled = true;
    };
  }, [attempt, context, form, incomeId, isOpen]);

  const retry = () => {
    forget();
    setAttempt((count) => count + 1);
  };

  const income = loaded?.income ?? null;
  const locked = income?.lockedReason ?? null;
  const transferId = income?.transferId ?? null;
  const isSaving = form.formState.isSubmitting;

  const showTransfer = () => {
    setShownTransferId(transferId);
    setTransferOpen(true);
    onStepChange(null);
  };

  const goTo = (next: IncomeDialogStep | null) => {
    setError(null);
    onStepChange(next);
  };

  const run = async (write: () => Promise<unknown>, done: string, fallback: string) => {
    setError(null);
    try {
      await write();
    } catch (err) {
      console.error(fallback, err);
      setError(userFacingErrorMessage(err, fallback));
      return;
    }
    toast.success(done);
    onStepChange(null);
    onChanged();
  };

  const handleSave = async (values: EditIncomeFormValues) => {
    if (income == null) return;
    const changes = changedFields(toFormValues(income), values);
    if (Object.keys(changes).length === 0) {
      goTo(null);
      return;
    }
    await run(
      () => editIncome(incomeId, changes, context),
      'Ingreso actualizado.',
      'No se pudo actualizar el ingreso.',
    );
  };

  const handleDelete = () =>
    run(
      () => deleteIncome(incomeId, context),
      'Ingreso eliminado.',
      'No se pudo eliminar el ingreso.',
    );

  const balanceHint = useMemo(() => {
    if (income == null) return null;
    return income.credited
      ? 'Si cambias el monto o la billetera, los saldos se ajustan. Con otra fecha, el ingreso pasa a la quincena de ese día.'
      : 'Este ingreso aún no se suma a una billetera: editarlo no cambia ningún saldo. Con otra fecha, pasa a la quincena de ese día.';
  }, [income]);

  return (
    <>
      <ResponsiveOverlay
        open={step === 'edit'}
        onOpenChange={(open) => {
          if (!open) goTo(null);
        }}
        title="Modificar ingreso"
        description={income ? `Cambia los datos de ${income.name}.` : 'Cambia los datos del ingreso.'}
        busy={isSaving}
      >
        {({ handleSelectOpenChange }) => (
          <Form {...form}>
            <form onSubmit={form.handleSubmit(handleSave)} className="flex flex-col gap-3">
              {loadError ? <OverlayErrorBanner>{loadError}</OverlayErrorBanner> : null}
              {error ? <OverlayErrorBanner>{error}</OverlayErrorBanner> : null}
              {locked ? (
                <OverlayHint role="status">{locked}</OverlayHint>
              ) : loadError ? null : (
                <>
                  <FormField
                    control={form.control}
                    name="amount"
                    render={({ field }) => (
                      <FormAmountHero value={field.value} onChange={field.onChange} />
                    )}
                  />
                  <IncomeFormFields
                    form={form}
                    wallets={loaded?.wallets ?? []}
                    categories={loaded?.categories ?? []}
                    loading={loaded == null}
                    loadFailed={false}
                    onSelectOpenChange={handleSelectOpenChange}
                  />
                  {balanceHint ? <OverlayHint>{balanceHint}</OverlayHint> : null}
                </>
              )}
              {loadError ? (
                <Button
                  type="button"
                  className={OVERLAY_PRIMARY_BUTTON_CLASS}
                  onClick={retry}
                >
                  Reintentar
                </Button>
              ) : locked ? (
                <Button
                  type="button"
                  className={OVERLAY_PRIMARY_BUTTON_CLASS}
                  onClick={transferId != null ? showTransfer : () => goTo(null)}
                >
                  {transferId != null ? 'Ver la transferencia' : 'Entendido'}
                </Button>
              ) : (
                <>
                  <Button
                    type="submit"
                    disabled={loaded == null || isSaving}
                    aria-busy={isSaving}
                    className={OVERLAY_PRIMARY_BUTTON_CLASS}
                  >
                    {isSaving ? 'Guardando…' : loaded == null ? 'Cargando…' : 'Guardar'}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={loaded == null || isSaving}
                    className={cn(
                      OVERLAY_SECONDARY_BUTTON_CLASS,
                      'text-destructive hover:text-destructive',
                    )}
                    onClick={() => goTo('delete')}
                  >
                    <Trash2 aria-hidden />
                    Eliminar ingreso
                  </Button>
                </>
              )}
            </form>
          </Form>
        )}
      </ResponsiveOverlay>

      <ConfirmDeleteDialog
        open={step === 'delete'}
        onOpenChange={(open) => {
          if (!open) goTo(null);
        }}
        onConfirm={loadError ? retry : transferId != null ? showTransfer : handleDelete}
        title="Eliminar ingreso"
        description={
          locked ??
          (income
            ? incomeDeleteCopy(income)
            : loadError
              ? 'Falta saber cómo cambiaría el saldo antes de eliminarlo.'
              : 'Revisando cómo cambia el saldo…')
        }
        itemName={income ? `${income.name} · ${formatCurrency(income.amount)}` : undefined}
        error={error ?? loadError}
        confirmLabel={
          loadError ? 'Reintentar' : transferId != null ? 'Ver la transferencia' : 'Eliminar'
        }
        loadingLabel={loadError ? 'Cargando…' : undefined}
        tone={loadError || transferId != null ? 'default' : 'destructive'}
        confirmDisabled={(locked != null && transferId == null) || (income == null && loadError == null)}
      />

      {shownTransferId != null ? (
        <HouseTransferDialogs
          transferId={shownTransferId}
          open={step == null && transferOpen}
          onClose={() => setTransferOpen(false)}
          onChanged={onChanged}
        />
      ) : null}
    </>
  );
};
