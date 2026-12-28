'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useWatch, type UseFormReturn } from 'react-hook-form';
import { Plus, Trash2 } from 'lucide-react';
import { CategoryGroupedSelect } from '@/components/categories/CategoryGroupedSelect';
import {
  DateStepper,
  FormAmountRow,
  FormGroupedRow,
  GroupedRow,
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_ROW_INPUT_CLASS,
  OVERLAY_ROW_NUMBER_INPUT_CLASS,
  OVERLAY_ROW_TRIGGER_CLASS,
  OverlayErrorBanner,
  OverlayHint,
  OverlaySectionLabel,
} from '@/components/overlay/overlay-form';
import { Button } from '@/components/ui/button';
import { CurrencyInput } from '@/components/ui/currency-input';
import { FormControl, FormField, FormItem } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleField } from '@/components/ui/toggle';
import { WalletIdentity } from '@/components/wallets/WalletIdentity';
import { clientFetchFromApi } from '@/lib/api/client-fetch';
import { addCalendarDays, todayCalendarDate } from '@/lib/calendar-dates';
import { allocationOverlapMessage } from '@/lib/finance/budget-allocation-overlap';
import { formatCurrency } from '@/lib/utils';
import {
  ANY_WALLET_LABEL,
  BUDGET_FREQUENCIES,
  BUDGET_FREQUENCY_LABELS,
  isWalletSelectionMissing,
  selectValueToWalletId,
  step1Schema,
  walletIdToSelectValue,
  type AllocationInput,
  type Step1Input,
} from '@/schemas/budget.schema';
import type { CategoryOption, WalletListItem } from '@/types/catalog';
import type { FinanceContextType } from '@/types/finance-context';

const NAME_MAX = 25;
const DEFAULT_CUSTOM_DAYS = 14;

/** The shared schema lets $0 through; a budget of $0 cannot be split. */
export const budgetBasicsSchema = step1Schema.refine((value) => value.allocated_amount > 0, {
  path: ['allocated_amount'],
  message: 'Escribe un monto mayor a cero',
});

/** Name, amount and frequency. Render inside `<Form {...form}>`. */
export const BudgetBasicsFields = ({
  form,
  onSelectOpenChange,
}: {
  form: UseFormReturn<Step1Input>;
  onSelectOpenChange: (open: boolean) => void;
}) => {
  const frequency = useWatch({ control: form.control, name: 'frequency' });
  const isCustom = frequency === 'CUSTOM';

  const handleFrequencyChange = (next: string) => {
    form.setValue('frequency', next as Step1Input['frequency'], { shouldDirty: true });
    if (next !== 'CUSTOM') return;
    form.setValue('recurrent', false);
    const start = form.getValues('start_date') || todayCalendarDate();
    form.setValue('start_date', start);
    if (!form.getValues('end_date')) {
      form.setValue('end_date', addCalendarDays(start, DEFAULT_CUSTOM_DAYS));
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className={OVERLAY_GROUPED_CARD_CLASS}>
        <FormField
          control={form.control}
          name="name"
          render={({ field }) => (
            <FormGroupedRow label="Nombre">
              <div className="flex items-center gap-2">
                <FormControl>
                  <Input
                    placeholder="Ej. Supermercado"
                    maxLength={NAME_MAX}
                    className={OVERLAY_ROW_INPUT_CLASS}
                    autoCapitalize="sentences"
                    autoComplete="off"
                    enterKeyHint="next"
                    {...field}
                  />
                </FormControl>
                {field.value.length >= NAME_MAX - 5 ? (
                  <span className="shrink-0 text-caption tabular-nums text-muted-foreground">
                    {field.value.length} de {NAME_MAX}
                  </span>
                ) : null}
              </div>
            </FormGroupedRow>
          )}
        />
        <FormField
          control={form.control}
          name="allocated_amount"
          render={({ field }) => (
            <FormAmountRow label="Monto" value={field.value} onChange={field.onChange} />
          )}
        />
        <FormField
          control={form.control}
          name="frequency"
          render={({ field }) => (
            <FormGroupedRow label="Frecuencia">
              <Select
                value={field.value}
                onValueChange={handleFrequencyChange}
                onOpenChange={onSelectOpenChange}
              >
                <FormControl>
                  <SelectTrigger
                    className={OVERLAY_ROW_TRIGGER_CLASS}
                    aria-label="Frecuencia del presupuesto"
                  >
                    <SelectValue placeholder="Selecciona" />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  {BUDGET_FREQUENCIES.map((option) => (
                    <SelectItem key={option} value={option}>
                      {BUDGET_FREQUENCY_LABELS[option]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormGroupedRow>
          )}
        />
        {isCustom
          ? (
            [
              ['start_date', 'Inicio', 'Fecha de inicio'],
              ['end_date', 'Fin', 'Fecha de fin'],
            ] as const
          ).map(([name, label, ariaLabel]) => (
            <FormField
              key={name}
              control={form.control}
              name={name}
              render={({ field }) => (
                <FormGroupedRow label={label}>
                  <DateStepper
                    label={ariaLabel}
                    showIcon={false}
                    value={field.value || todayCalendarDate()}
                    onChange={field.onChange}
                  />
                </FormGroupedRow>
              )}
            />
          ))
          : null}
      </div>

      {!isCustom ? (
        <FormField
          control={form.control}
          name="recurrent"
          render={({ field }) => (
            <FormItem className="space-y-0">
              <ToggleField
                layout="row"
                className="px-3"
                label="Recurrente"
                helper="Se repite cada periodo"
                checked={Boolean(field.value)}
                onCheckedChange={field.onChange}
                aria-label="Presupuesto recurrente"
              />
            </FormItem>
          )}
        />
      ) : null}
    </div>
  );
};

export type AllocationDraft = {
  key: number;
  /** 0 = not chosen yet, null = any wallet. */
  wallet_id: number | null;
  category_id: number;
  amount: number;
};

let nextDraftKey = 1;

export const createAllocationDraft = (
  values: Partial<Omit<AllocationDraft, 'key'>> = {},
): AllocationDraft => ({
  wallet_id: 0,
  category_id: 0,
  amount: 0,
  ...values,
  key: nextDraftKey++,
});

const isIncomplete = (row: AllocationDraft) =>
  isWalletSelectionMissing(row.wallet_id) || row.category_id <= 0;

const sumOf = (rows: AllocationDraft[]) => rows.reduce((sum, row) => sum + row.amount, 0);

/** A single allocation always takes the whole budget. */
export const resolveAllocations = (rows: AllocationDraft[], total: number): AllocationInput[] =>
  rows.map((row) => ({
    wallet_id: row.wallet_id,
    category_id: row.category_id,
    amount: rows.length === 1 ? total : row.amount,
  }));

/** First problem that stops the split from being saved, or null. */
export const findAllocationProblem = (
  rows: AllocationDraft[],
  total: number,
  categories: CategoryOption[],
): string | null => {
  if (rows.some(isIncomplete)) return 'Elige billetera y categoría en cada asignación.';
  const overlap = allocationOverlapMessage(
    rows.map(({ wallet_id, category_id }) => ({ wallet_id, category_id })),
    new Map(categories.map((category) => [category.id, category.parentId ?? null])),
  );
  if (overlap) return overlap;
  if (rows.length === 1) return null;
  if (rows.some((row) => row.amount <= 0)) return 'Escribe un monto en cada asignación.';
  const missing = total - sumOf(rows);
  if (Math.abs(missing) < 0.01) return null;
  return missing > 0
    ? `Faltan ${formatCurrency(missing)} por repartir.`
    : `Te pasaste por ${formatCurrency(-missing)}. Baja una asignación o sube el monto.`;
};

/** Wallets and categories of the allocation rows, loaded each time the overlay opens. */
export const useBudgetOptions = (open: boolean, context: FinanceContextType) => {
  const [wallets, setWallets] = useState<WalletListItem[]>([]);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    Promise.all([
      clientFetchFromApi<WalletListItem[]>('/api/wallets', undefined, context),
      clientFetchFromApi<CategoryOption[]>('/api/categories', undefined, context),
    ])
      .then(([walletRows, categoryRows]) => {
        if (cancelled) return;
        setWallets(walletRows);
        setCategories(categoryRows);
        setStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [open, context, attempt]);

  const retry = useCallback(() => {
    setStatus('loading');
    setAttempt((current) => current + 1);
  }, []);

  return { wallets, categories, status, retry };
};

export type BudgetOptions = ReturnType<typeof useBudgetOptions>;

/** Where the budget applies: one grouped card per allocation. */
export const BudgetAllocationFields = ({
  rows,
  onChange,
  total,
  options,
  onSelectOpenChange,
}: {
  rows: AllocationDraft[];
  onChange: (rows: AllocationDraft[]) => void;
  total: number;
  options: BudgetOptions;
  onSelectOpenChange: (open: boolean) => void;
}) => {
  const usedWalletIds = useMemo(() => new Set(rows.map((row) => row.wallet_id)), [rows]);
  // An inactive wallet stays in the list while this budget still uses it.
  const wallets = options.wallets.filter(
    (wallet) => wallet.active || usedWalletIds.has(wallet.id),
  );
  const isSplit = rows.length > 1;
  const missing = total - sumOf(rows);

  const update = (key: number, patch: Partial<AllocationDraft>) =>
    onChange(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  if (options.status === 'loading') {
    return (
      <div aria-busy="true" aria-label="Cargando opciones">
        <Skeleton className="h-28 w-full rounded-xl" />
      </div>
    );
  }

  if (options.status === 'error') {
    return (
      <OverlayErrorBanner>
        <p>No se pudieron cargar tus billeteras y categorías.</p>
        <Button type="button" variant="outline" className="mt-2 h-11 md:h-9" onClick={options.retry}>
          Reintentar
        </Button>
      </OverlayErrorBanner>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {rows.map((row, index) => (
        <div key={row.key} className="flex flex-col gap-1.5">
          {isSplit ? (
            <div className="flex items-center justify-between">
              <OverlaySectionLabel>Asignación {index + 1}</OverlaySectionLabel>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="-my-2 size-11 text-destructive hover:text-destructive"
                onClick={() => onChange(rows.filter((other) => other.key !== row.key))}
                aria-label={`Quitar asignación ${index + 1}`}
              >
                <Trash2 className="size-4" aria-hidden />
              </Button>
            </div>
          ) : null}
          <div className={OVERLAY_GROUPED_CARD_CLASS}>
            <GroupedRow label="Billetera">
              <Select
                value={walletIdToSelectValue(row.wallet_id)}
                onValueChange={(value) => update(row.key, { wallet_id: selectValueToWalletId(value) })}
                onOpenChange={onSelectOpenChange}
              >
                <SelectTrigger
                  className={OVERLAY_ROW_TRIGGER_CLASS}
                  aria-label={`Billetera de la asignación ${index + 1}`}
                >
                  <SelectValue placeholder="Elige una billetera" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={walletIdToSelectValue(null)}>{ANY_WALLET_LABEL}</SelectItem>
                  {wallets.map((wallet) => (
                    <SelectItem key={wallet.id} value={String(wallet.id)}>
                      <WalletIdentity
                        name={wallet.name}
                        providerIconKey={wallet.provider_icon_key}
                        iconClassName="size-5 rounded-md"
                      />
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </GroupedRow>
            <GroupedRow label="Categoría">
              <CategoryGroupedSelect
                categories={options.categories}
                value={row.category_id > 0 ? row.category_id : undefined}
                onValueChange={(category_id) => update(row.key, { category_id })}
                onOpenChange={onSelectOpenChange}
                includeCategoryId={row.category_id > 0 ? row.category_id : null}
                triggerClassName={OVERLAY_ROW_TRIGGER_CLASS}
                placeholder="Elige una categoría"
                ariaLabel={`Categoría de la asignación ${index + 1}`}
              />
            </GroupedRow>
            {isSplit ? (
              <GroupedRow label="Monto">
                <CurrencyInput
                  hideSymbol
                  value={row.amount}
                  onChange={(amount) => update(row.key, { amount })}
                  className={OVERLAY_ROW_NUMBER_INPUT_CLASS}
                  placeholder="0.00"
                  enterKeyHint="done"
                  aria-label={`Monto de la asignación ${index + 1}`}
                />
              </GroupedRow>
            ) : null}
          </div>
        </div>
      ))}

      <Button
        type="button"
        variant="outline"
        className="h-11 w-full rounded-xl md:h-9"
        onClick={() =>
          onChange([
            // The first row held the whole budget; make its amount explicit before splitting.
            ...(isSplit ? rows : rows.map((row) => ({ ...row, amount: total }))),
            createAllocationDraft({ amount: isSplit ? Math.max(missing, 0) : 0 }),
          ])
        }
      >
        <Plus className="size-4" aria-hidden data-icon="inline-start" />
        Agregar asignación
      </Button>

      {isSplit ? (
        <OverlayHint role="status">
          Repartido {formatCurrency(sumOf(rows))} de {formatCurrency(total)}
          {Math.abs(missing) < 0.01
            ? '.'
            : missing > 0
              ? `. Faltan ${formatCurrency(missing)}.`
              : `. Te pasaste por ${formatCurrency(-missing)}.`}
        </OverlayHint>
      ) : (
        <OverlayHint>
          Todo el monto va a esta categoría. Agrega otra para repartirlo.
        </OverlayHint>
      )}
    </div>
  );
};
