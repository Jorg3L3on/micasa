'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { UseFormReturn } from 'react-hook-form';
import { useFinanceContext } from '@/context/finance-context';
import { isCreditOrStoreCardWalletType, isGoalWalletType } from '@/domain/payment-method';
import { clientFetchFromApi } from '@/lib/api/client-fetch';
import { getPaymentMethodOptions } from '@/lib/api/wallets';
import type { QuickExpenseFormValues, QuickIncomeFormValues } from '@/schemas/transaction.schema';
import type { CategoryOption, PaymentMethodOption } from '@/types/catalog';

/** Categories plus cash and debit wallets, read each time the sheet opens. */
export const useQuickCatalogs = (
  open: boolean,
  categoriesPath: string,
  /** Expenses can be charged to a card; incomes cannot land on one. */
  options: { includeCards?: boolean } = {},
) => {
  const includeCards = options.includeCards === true;
  const { context } = useFinanceContext();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodOption[] | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const fetchCatalogs = async () => {
      try {
        setLoading(true);
        setFailed(false);
        const [nextCategories, nextMethods] = await Promise.all([
          clientFetchFromApi<CategoryOption[]>(categoriesPath, undefined, context),
          getPaymentMethodOptions(context),
        ]);
        if (cancelled) return;
        setCategories(nextCategories);
        setPaymentMethods(nextMethods);
      } catch (error) {
        console.error('Error fetching quick capture catalogs:', error);
        if (!cancelled) setFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void fetchCatalogs();
    return () => {
      cancelled = true;
    };
  }, [open, context, categoriesPath, attempt]);

  const wallets = useMemo(
    () =>
      (paymentMethods ?? []).filter(
        (pm) =>
          !isGoalWalletType(pm.type) &&
          (pm.type === 'CASH' ||
            pm.type === 'DEBIT_CARD' ||
            (includeCards && isCreditOrStoreCardWalletType(pm.type))),
      ),
    [paymentMethods, includeCards],
  );

  return {
    loading,
    failed,
    retry: useCallback(() => setAttempt((now) => now + 1), []),
    categories,
    wallets,
    /** The answer arrived and there is nothing to pay from or deposit to. */
    withoutWallets: !loading && !failed && paymentMethods != null && wallets.length === 0,
  };
};

type QuickValues = QuickExpenseFormValues | QuickIncomeFormValues;

const hasDraft = (values: QuickValues) =>
  values.name.trim() !== '' || Number(values.amount) > 0 || Number(values.categoryId) > 0;

/**
 * What was typed survives a close (Escape, a drag, a tap outside) until it is saved.
 * Another owner starts empty: categories and wallets are not the same ones.
 */
export const useQuickDraft = <T extends QuickValues>(
  form: UseFormReturn<T>,
  open: boolean,
  emptyValues: () => T,
) => {
  const { context } = useFinanceContext();
  const ownerKey = `${context.type}:${context.id}`;
  const [session, setSession] = useState({ open, ownerKey, restored: false, saved: false });

  if (session.open !== open || (open && session.ownerKey !== ownerKey)) {
    setSession(
      open
        ? {
            open,
            ownerKey,
            restored:
              !session.saved && session.ownerKey === ownerKey && hasDraft(form.getValues()),
            saved: false,
          }
        : { ...session, open },
    );
  }

  const { restored } = session;
  useEffect(() => {
    if (!open) return;
    if (restored) form.clearErrors();
    else form.reset(emptyValues());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when a new draft starts
  }, [open, ownerKey, restored]);

  return {
    restored,
    startOver: () => setSession((now) => ({ ...now, restored: false })),
    markSaved: () => setSession((now) => ({ ...now, saved: true })),
  };
};
