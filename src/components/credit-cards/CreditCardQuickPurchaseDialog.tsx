'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { GlassInset } from '@/components/glass/GlassInset';
import { Money } from '@/components/money';
import { ToggleField } from '@/components/ui/toggle';
import type { FinanceContextType } from '@/types/finance-context';
import type {
  CategoryOption,
  CreditCardInstallmentPlanItem,
  CreditCardListItem,
} from '@/types/catalog';
import {
  findLookalikeInstallment,
  lookalikeInstallmentMessage,
} from '@/lib/finance/card-installment-lookalike';
import { clientFetchFromApi } from '@/lib/api/client-fetch';
import {
  createCreditCardPurchase,
  listCreditCardInstallmentPlans,
} from '@/lib/api/credit-cards';
import { Skeleton } from '@/components/ui/skeleton';
import { todayCalendarDate } from '@/lib/calendar-dates';
import { getCalendarFortnightRefForYmd } from '@/lib/fortnight-calendar';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import {
  AmountRow,
  DateStepper,
  GroupedRow,
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_GROUPED_LABEL_CLASS,
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OVERLAY_ROW_NUMBER_INPUT_CLASS,
  OVERLAY_ROW_INPUT_CLASS,
  OVERLAY_ROW_TRIGGER_CLASS,
  OverlayErrorBanner,
  OverlayHint,
  OverlaySectionLabel,
} from '@/components/overlay/overlay-form';
import { cn } from '@/lib/utils';
import { CategoryGroupedSelect } from '@/components/categories/CategoryGroupedSelect';

type FortnightPeriod = 'FIRST' | 'SECOND';

type FortnightCatalogItem = {
  id: number;
  name: string;
  year: number;
  month: number;
  period: FortnightPeriod;
  active: boolean;
};

const MONTH_SHORT_ES = [
  'Ene',
  'Feb',
  'Mar',
  'Abr',
  'May',
  'Jun',
  'Jul',
  'Ago',
  'Sep',
  'Oct',
  'Nov',
  'Dic',
] as const;

const fortnightSortKey = (f: FortnightCatalogItem): number =>
  f.year * 1000 + f.month * 10 + (f.period === 'FIRST' ? 0 : 1);

const sortFortnights = (
  items: FortnightCatalogItem[],
): FortnightCatalogItem[] =>
  [...items].sort((a, b) => fortnightSortKey(a) - fortnightSortKey(b));

const findFortnightForDate = (
  items: FortnightCatalogItem[],
  ymd: string,
): FortnightCatalogItem | undefined => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return undefined;
  const { year, month, period } = getCalendarFortnightRefForYmd(ymd);
  return items.find(
    (f) => f.year === year && f.month === month && f.period === period,
  );
};

const findFortnightByParts = (
  items: FortnightCatalogItem[],
  year: number,
  month: number,
  period: FortnightPeriod,
): FortnightCatalogItem | undefined =>
  items.find(
    (f) => f.year === year && f.month === month && f.period === period,
  );

const shiftMonth = (
  year: number,
  month: number,
  delta: number,
): { year: number; month: number } => {
  const idx = year * 12 + (month - 1) + delta;
  return { year: Math.floor(idx / 12), month: (idx % 12) + 1 };
};

type PurchaseField = 'amount' | 'fortnight' | 'category' | 'description' | 'installments';

/** Rows carry this id so a failed save can bring the first one into view. */
const fieldRowId = (field: PurchaseField) => `qp-row-${field}`;

const FieldError = ({ children }: { children: string }) => (
  <p role="alert" className="px-3 pb-2 text-xs text-destructive">
    {children}
  </p>
);

const PERIOD_OPTIONS = [
  { value: 'FIRST', label: '1ª quincena' },
  { value: 'SECOND', label: '2ª quincena' },
] as const;

function FortnightMonthStepper({
  year,
  month,
  catalog,
  selectedPeriod,
  onYearMonthChange,
  onPickPeriod,
}: {
  year: number;
  month: number;
  catalog: FortnightCatalogItem[];
  selectedPeriod: FortnightPeriod | null;
  onYearMonthChange: (year: number, month: number) => void;
  onPickPeriod: (period: FortnightPeriod) => void;
}) {
  const first = findFortnightByParts(catalog, year, month, 'FIRST');
  const second = findFortnightByParts(catalog, year, month, 'SECOND');

  return (
    <div className="flex flex-col gap-2 py-1">
      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-11 shrink-0 md:size-9"
          aria-label="Mes anterior"
          onClick={() => {
            const next = shiftMonth(year, month, -1);
            onYearMonthChange(next.year, next.month);
          }}
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <p className="min-w-0 flex-1 truncate text-center text-sm font-medium capitalize text-primary-text">
          {MONTH_SHORT_ES[month - 1]} {year}
        </p>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-11 shrink-0 md:size-9"
          aria-label="Mes siguiente"
          onClick={() => {
            const next = shiftMonth(year, month, 1);
            onYearMonthChange(next.year, next.month);
          }}
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {PERIOD_OPTIONS.map(({ value, label }) => (
          <Button
            key={value}
            type="button"
            variant="outline"
            className={cn(
              'h-11 rounded-lg px-1 text-xs text-muted-foreground md:h-9',
              selectedPeriod === value && 'border-primary/40 bg-primary/15 text-foreground',
            )}
            disabled={value === 'FIRST' ? !first : !second}
            aria-pressed={selectedPeriod === value}
            onClick={() => onPickPeriod(value)}
          >
            {label}
          </Button>
        ))}
      </div>
      {!first && !second ? (
        <p className="text-caption text-muted-foreground">
          No hay quincenas creadas para este mes.
        </p>
      ) : null}
    </div>
  );
}

export type CreditCardQuickPurchaseDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  creditCardId: number;
  context: FinanceContextType;
  onSuccess: () => void | Promise<void>;
  /** From estado de cuenta; avoids an extra fetch when already loaded */
  availableCredit?: number | null;
  creditLimit?: number | null;
  /**
   * When true (e.g. debt was just adjusted to the corte), default the
   * “Ya está en el saldo” toggle ON so catch-up purchases stay ledger-only.
   */
  defaultAlreadyInCardBalance?: boolean;
};

const CreditCardQuickPurchaseDialog = ({
  open,
  onOpenChange,
  creditCardId,
  context,
  onSuccess,
  availableCredit: availableCreditProp,
  creditLimit: creditLimitProp,
  defaultAlreadyInCardBalance = false,
}: CreditCardQuickPurchaseDialogProps) => {
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [plans, setPlans] = useState<CreditCardInstallmentPlanItem[]>([]);
  const [fortnights, setFortnights] = useState<FortnightCatalogItem[]>([]);
  const [fetchedAvailable, setFetchedAvailable] = useState<number | null>(null);
  const [fetchedLimit, setFetchedLimit] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<{ field: PurchaseField; message: string } | null>(
    null,
  );
  const [fortnightId, setFortnightId] = useState('');
  const [fortnightManualOverride, setFortnightManualOverride] = useState(false);
  const [pickerYear, setPickerYear] = useState(() => {
    const [y] = todayCalendarDate().split('-').map(Number);
    return y;
  });
  const [pickerMonth, setPickerMonth] = useState(() => {
    const [, m] = todayCalendarDate().split('-').map(Number);
    return m;
  });
  const [categoryId, setCategoryId] = useState('');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [paymentDate, setPaymentDate] = useState(todayCalendarDate());
  const [installmentCurrent, setInstallmentCurrent] = useState('');
  const [installmentTotal, setInstallmentTotal] = useState('');
  const [alreadyInCardBalance, setAlreadyInCardBalance] = useState(false);

  const syncFortnightFromDate = useCallback(
    (ymd: string, catalog: FortnightCatalogItem[]) => {
      const match = findFortnightForDate(catalog, ymd);
      if (match) {
        setFortnightId(String(match.id));
        return;
      }
      const fallback =
        catalog.find((f) => f.active) ?? sortFortnights(catalog).at(-1);
      setFortnightId(fallback ? String(fallback.id) : '');
    },
    [],
  );

  const loadCatalog = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const needCardFetch =
        availableCreditProp === undefined && creditLimitProp === undefined;
      const cardPromise = needCardFetch
        ? clientFetchFromApi<CreditCardListItem>(
            `/api/credit-cards/${creditCardId}`,
            undefined,
            context,
          )
        : Promise.resolve(null);

      const [cats, fts, cardRow, cardPlans] = await Promise.all([
        clientFetchFromApi<CategoryOption[]>('/api/categories', undefined, context),
        clientFetchFromApi<FortnightCatalogItem[]>(
          '/api/fortnights',
          undefined,
          context,
        ),
        cardPromise,
        // Only feeds a warning: the purchase can be saved without it.
        listCreditCardInstallmentPlans(creditCardId, context).catch(() => ({ items: [] })),
      ]);
      setPlans(cardPlans.items);
      setCategories(cats);
      setFortnights(fts);
      if (cardRow) {
        setFetchedAvailable(cardRow.available_credit ?? null);
        setFetchedLimit(cardRow.credit_limit ?? null);
      } else {
        setFetchedAvailable(null);
        setFetchedLimit(null);
      }
      const date = todayCalendarDate();
      setFortnightManualOverride(false);
      syncFortnightFromDate(date, fts);
      const match = findFortnightForDate(fts, date);
      if (match) {
        setPickerYear(match.year);
        setPickerMonth(match.month);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Error al cargar datos',
      );
    } finally {
      setLoading(false);
    }
  }, [
    availableCreditProp,
    context,
    creditCardId,
    creditLimitProp,
    syncFortnightFromDate,
  ]);

  useEffect(() => {
    if (open) {
      setDescription('');
      setAmount('');
      setPaymentDate(todayCalendarDate());
      setInstallmentCurrent('');
      setInstallmentTotal('');
      setCategoryId('');
      setAlreadyInCardBalance(defaultAlreadyInCardBalance);
      setFortnightManualOverride(false);
      setError(null);
      setFieldError(null);
      void loadCatalog();
    }
  }, [open, loadCatalog, defaultAlreadyInCardBalance]);

  const dateMatchedFortnight = useMemo(
    () => findFortnightForDate(fortnights, paymentDate),
    [fortnights, paymentDate],
  );

  const selectedFortnight = useMemo(
    () => fortnights.find((f) => String(f.id) === fortnightId),
    [fortnights, fortnightId],
  );

  const selectedPeriodInPicker: FortnightPeriod | null =
    selectedFortnight &&
    selectedFortnight.year === pickerYear &&
    selectedFortnight.month === pickerMonth
      ? selectedFortnight.period
      : null;

  const fortnightMismatchesDate = Boolean(
    fortnightManualOverride &&
      dateMatchedFortnight &&
      String(dateMatchedFortnight.id) !== fortnightId,
  );

  const handlePaymentDateChange = (next: string) => {
    setPaymentDate(next);
    setFortnightManualOverride(false);
    syncFortnightFromDate(next, fortnights);
    const match = findFortnightForDate(fortnights, next);
    if (match) {
      setPickerYear(match.year);
      setPickerMonth(match.month);
    }
  };

  const handlePickPeriod = (period: FortnightPeriod) => {
    const match = findFortnightByParts(
      fortnights,
      pickerYear,
      pickerMonth,
      period,
    );
    if (!match) {
      toast.error('Esa quincena no existe aún');
      return;
    }
    setFortnightManualOverride(true);
    setFortnightId(String(match.id));
  };

  const resolvedLimit =
    creditLimitProp !== undefined ? creditLimitProp : fetchedLimit;
  const resolvedAvailable =
    availableCreditProp !== undefined ? availableCreditProp : fetchedAvailable;

  const numAmountPreview = Number(amount);
  const purchasePreview =
    Number.isFinite(numAmountPreview) && numAmountPreview > 0
      ? numAmountPreview
      : 0;
  const remainingAvailable =
    resolvedAvailable != null ? resolvedAvailable - purchasePreview : null;
  const lookalikePlan = installmentCurrent.trim()
    ? findLookalikeInstallment(
        {
          monthlyAmount: purchasePreview,
          totalInstallments: Number.parseInt(installmentTotal.trim(), 10),
        },
        plans.map((plan) => ({
          name: plan.name,
          monthlyAmount: plan.installmentAmount,
          totalInstallments: plan.totalInstallments,
        })),
      )
    : null;
  const duplicateWarning = lookalikePlan ? lookalikeInstallmentMessage(lookalikePlan, 'plan') : null;
  const exceedsCreditLimit =
    !alreadyInCardBalance &&
    resolvedLimit != null &&
    resolvedAvailable != null &&
    purchasePreview > 0 &&
    purchasePreview > resolvedAvailable;

  /** Marks the row, brings it into view and focuses its control. */
  const failField = (field: PurchaseField, message: string) => {
    setFieldError({ field, message });
    const row = document.getElementById(fieldRowId(field));
    row?.scrollIntoView({ block: 'center' });
    row?.querySelector<HTMLElement>('input, button')?.focus({ preventScroll: true });
  };

  const errorOf = (field: PurchaseField) =>
    fieldError?.field === field ? <FieldError>{fieldError.message}</FieldError> : null;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setFieldError(null);
    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      failField('amount', 'Indica un monto mayor a 0');
      return;
    }
    if (!fortnightId) {
      failField('fortnight', 'Elige una quincena');
      return;
    }
    if (!categoryId) {
      failField('category', 'Elige una categoría');
      return;
    }
    if (!description.trim()) {
      failField('description', 'Escribe una descripción');
      return;
    }
    const instCurTrim = installmentCurrent.trim();
    const instTotTrim = installmentTotal.trim();
    if (instCurTrim || instTotTrim) {
      const cur = Number.parseInt(instCurTrim, 10);
      const tot = Number.parseInt(instTotTrim, 10);
      if (
        !Number.isFinite(cur) ||
        !Number.isFinite(tot) ||
        cur < 1 ||
        tot < 1 ||
        cur > tot
      ) {
        failField(
          'installments',
          'Llena las dos: la cuota actual no puede pasar del total.',
        );
        return;
      }
    }
    if (exceedsCreditLimit) {
      failField('amount', 'El monto supera el crédito disponible.');
      return;
    }

    try {
      setSubmitting(true);
      const installmentPayload =
        installmentCurrent.trim() && installmentTotal.trim()
          ? {
              credit_installment_current: Number.parseInt(
                installmentCurrent.trim(),
                10,
              ),
              credit_installment_total: Number.parseInt(
                installmentTotal.trim(),
                10,
              ),
            }
          : {};

      await createCreditCardPurchase(
        creditCardId,
        {
          fortnight_id: Number(fortnightId),
          category_id: Number(categoryId),
          description: description.trim(),
          amount: numAmount,
          payment_date: paymentDate,
          already_in_card_balance: alreadyInCardBalance,
          ...installmentPayload,
        },
        context,
      );
      toast.success(
        alreadyInCardBalance
          ? 'Compra registrada sin cambiar la deuda'
          : 'Compra registrada',
      );
      onOpenChange(false);
      await onSuccess();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Error al registrar la compra',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const a11yDescription = alreadyInCardBalance
    ? 'El movimiento aparece en el ciclo; la deuda y el disponible no cambian.'
    : 'Registra un gasto pagado con esta tarjeta. Se aplicará al saldo de la tarjeta y a la quincena elegida.';

  const renderFormBody = (
    handleSelectOpenChange: (nextOpen: boolean) => void,
  ) => (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="flex flex-col gap-4"
      noValidate
    >
      {!alreadyInCardBalance &&
        resolvedLimit != null &&
        remainingAvailable != null && (
          <GlassInset role="status" aria-label="Crédito disponible">
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="text-muted-foreground">Crédito disponible</span>
              <Money
                value={remainingAvailable}
                tone="neutral"
                className={cn(exceedsCreditLimit && 'text-status-overdue')}
              />
            </div>
            {exceedsCreditLimit ? (
              <p className="mt-1 text-xs text-status-overdue">
                Este monto supera el límite disponible. Baja el monto o registra un pago primero.
              </p>
            ) : null}
          </GlassInset>
        )}

      {loading ? (
        <div
          className="space-y-3"
          aria-busy="true"
          aria-label="Cargando formulario"
        >
          <Skeleton className="h-28 w-full rounded-xl" />
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-14 w-full rounded-xl" />
        </div>
      ) : (
        <>
          <div className={OVERLAY_GROUPED_CARD_CLASS}>
            <div id={fieldRowId('amount')}>
              <AmountRow
                id="qp-amount"
                value={Number(amount) || 0}
                onChange={(val) => setAmount(val === 0 ? '' : String(val))}
                ariaLabel="Monto de la compra"
              />
              {errorOf('amount')}
            </div>

            <GroupedRow label="Fecha">
              <DateStepper
                value={paymentDate}
                onChange={handlePaymentDateChange}
                label="Fecha de la compra"
              />
            </GroupedRow>

            <div id={fieldRowId('fortnight')}>
              <div className="flex items-start gap-3 px-3 py-1.5">
                <span className={cn(OVERLAY_GROUPED_LABEL_CLASS, 'pt-4')}>Quincena</span>
                <div className="min-w-0 flex-1 space-y-1">
                  <FortnightMonthStepper
                    year={pickerYear}
                    month={pickerMonth}
                    catalog={fortnights}
                    selectedPeriod={selectedPeriodInPicker}
                    onYearMonthChange={(y, m) => {
                      setPickerYear(y);
                      setPickerMonth(m);
                    }}
                    onPickPeriod={handlePickPeriod}
                  />
                  {fortnightMismatchesDate ? (
                    <p className="text-caption leading-snug text-status-pending">
                      No coincide con la fecha
                      {dateMatchedFortnight
                        ? ` (${dateMatchedFortnight.name})`
                        : ''}
                      .
                    </p>
                  ) : null}
                </div>
              </div>
              {errorOf('fortnight')}
            </div>

            <div id={fieldRowId('category')}>
              <GroupedRow label="Categoría">
                <CategoryGroupedSelect
                  categories={categories}
                  value={categoryId ? Number(categoryId) : undefined}
                  onValueChange={(id) => setCategoryId(String(id))}
                  onOpenChange={handleSelectOpenChange}
                  includeCategoryId={categoryId ? Number(categoryId) : null}
                  triggerClassName={OVERLAY_ROW_TRIGGER_CLASS}
                  placeholder="Selecciona"
                  ariaLabel="Categoría del gasto"
                />
              </GroupedRow>
              {errorOf('category')}
            </div>

            <div id={fieldRowId('description')}>
              <GroupedRow label="Descripción" htmlFor="qp-desc" labelWidth="wide">
                <Input
                  id="qp-desc"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  aria-label="Descripción de la compra"
                  autoCapitalize="sentences"
                  autoComplete="off"
                  className={OVERLAY_ROW_INPUT_CLASS}
                />
              </GroupedRow>
              {errorOf('description')}
            </div>
          </div>

          <div className="space-y-1.5">
            <OverlaySectionLabel>Cuotas (opcional)</OverlaySectionLabel>
            <div id={fieldRowId('installments')} className={OVERLAY_GROUPED_CARD_CLASS}>
              <GroupedRow label="Actual" htmlFor="qp-installment-cur">
                <Input
                  id="qp-installment-cur"
                  type="number"
                  min={1}
                  step={1}
                  inputMode="numeric"
                  placeholder="ej. 11"
                  value={installmentCurrent}
                  onChange={(e) => setInstallmentCurrent(e.target.value)}
                  aria-label="Número de cuota actual (compra en varios meses)"
                  className={OVERLAY_ROW_NUMBER_INPUT_CLASS}
                />
              </GroupedRow>
              <GroupedRow label="Total" htmlFor="qp-installment-tot">
                <Input
                  id="qp-installment-tot"
                  type="number"
                  min={1}
                  step={1}
                  inputMode="numeric"
                  placeholder="ej. 15"
                  value={installmentTotal}
                  onChange={(e) => setInstallmentTotal(e.target.value)}
                  aria-label="Total de cuotas del plan"
                  className={OVERLAY_ROW_NUMBER_INPUT_CLASS}
                />
              </GroupedRow>
              {errorOf('installments')}
            </div>
            {duplicateWarning ? (
              <p role="status" className="px-1 text-xs leading-snug text-status-pending">
                {duplicateWarning}
              </p>
            ) : null}
            <OverlayHint>
              Si llenas las dos, la compra va en el estado de cuenta de la
              tarjeta y no en la planeación por quincena.
            </OverlayHint>
          </div>

          <ToggleField
            label="Ya está en el saldo"
            helper="Actívalo si ya ajustaste la deuda al corte: la compra se guarda sin volver a subirla."
            checked={alreadyInCardBalance}
            onCheckedChange={setAlreadyInCardBalance}
            layout="row"
            className="px-3"
          />
        </>
      )}

      {error ? <OverlayErrorBanner>{error}</OverlayErrorBanner> : null}

      <Button
        type="submit"
        disabled={submitting || loading || exceedsCreditLimit}
        className={OVERLAY_PRIMARY_BUTTON_CLASS}
      >
        {submitting ? 'Guardando…' : 'Agregar compra'}
      </Button>
    </form>
  );

  return (
    <ResponsiveOverlay
      open={open}
      onOpenChange={onOpenChange}
      title="Agregar compra"
      description={a11yDescription}
      busy={submitting}
    >
      {({ handleSelectOpenChange }) =>
        open ? renderFormBody(handleSelectOpenChange) : null
      }
    </ResponsiveOverlay>
  );
};

export default CreditCardQuickPurchaseDialog;
