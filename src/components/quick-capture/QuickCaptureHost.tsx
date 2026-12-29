'use client';

import {
  createContext,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useOpenedOnce } from '@/hooks/use-opened-once';
import { toast } from 'sonner';
import { createPlannedIncome } from '@/lib/api/incomes';
import type {
  QuickExpenseFormValues,
  QuickIncomeFormValues,
} from '@/schemas/transaction.schema';
import {
  MonthlyPanelRefreshProvider,
  MonthlyPanelRefreshRegisterProvider,
} from '@/components/monthly/monthly-panel-refresh';
import { useFinanceContext } from '@/context/finance-context';
import { clientFetchFromApi } from '@/lib/api/client-fetch';
import { markScreenOutdated } from '@/lib/api/data-version';
import { getCalendarFortnightRefForYmd } from '@/lib/fortnight-calendar';

// The capture sheets (zod, react-hook-form, schemas) load on first open, not with the app shell.
const loadExpenseSheet = () => import('@/components/quick-capture/QuickExpenseSheet');
const loadIncomeSheet = () => import('@/components/quick-capture/QuickIncomeSheet');
const QuickExpenseSheet = dynamic(
  () => loadExpenseSheet().then((m) => m.QuickExpenseSheet),
  { ssr: false },
);
const QuickIncomeSheet = dynamic(
  () => loadIncomeSheet().then((m) => m.QuickIncomeSheet),
  { ssr: false },
);

// Only for who has a house: it loads when it opens.
const HouseTransferCreate = dynamic(
  () => import('@/components/transfers/HouseTransferCreate').then((m) => m.HouseTransferCreate),
  { ssr: false },
);

/** Long after the screen settles, so the first "+" opens at once without slowing the load. */
const PRELOAD_DELAY_MS = 4_000;

const preloadSheets = () => {
  // Offline or a new deploy: the sheet asks again when it opens.
  void loadExpenseSheet().catch(() => {});
  void loadIncomeSheet().catch(() => {});
};

type QuickCaptureContextValue = {
  openExpense: () => void;
  openIncome: () => void;
  /** From a personal wallet to the house. Offer it only to who has a house. */
  openHouseTransfer: () => void;
};

const QuickCaptureContext = createContext<QuickCaptureContextValue | null>(
  null,
);

export function useQuickCapture(): QuickCaptureContextValue {
  const ctx = useContext(QuickCaptureContext);
  if (!ctx) {
    throw new Error('useQuickCapture must be used within QuickCaptureHost');
  }
  return ctx;
}

/** Safe for header toolbar when host may not have mounted yet. */
export function useOptionalQuickCapture(): QuickCaptureContextValue | null {
  return useContext(QuickCaptureContext);
}

type QuickCaptureHostProps = {
  children?: ReactNode;
};

/** `?quick=expense|income` (manifest shortcuts) opens the matching sheet once. */
const QuickCaptureLaunchParam = ({
  onOpenExpense,
  onOpenIncome,
}: {
  onOpenExpense: () => void;
  onOpenIncome: () => void;
}) => {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const quick = searchParams.get('quick');

  useEffect(() => {
    if (quick !== 'expense' && quick !== 'income') return;

    if (quick === 'expense') onOpenExpense();
    if (quick === 'income') onOpenIncome();

    const nextParams = new URLSearchParams(searchParams.toString());
    nextParams.delete('quick');
    const query = nextParams.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, {
      scroll: false,
    });
  }, [quick, searchParams, pathname, router, onOpenExpense, onOpenIncome]);

  return null;
};

/**
 * Provides quick-expense open API and overlay.
 * Mount once under the authenticated app shell.
 */
export function QuickCaptureHost({ children }: QuickCaptureHostProps) {
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [incomeOpen, setIncomeOpen] = useState(false);
  const expenseSheetMounted = useOpenedOnce(expenseOpen);
  const incomeSheetMounted = useOpenedOnce(incomeOpen);
  /** `session` counts the times it opened: each one starts empty. */
  const [houseTransfer, setHouseTransfer] = useState({ open: false, session: 0 });
  const [expenseError, setExpenseError] = useState<string | null>(null);
  const [incomeError, setIncomeError] = useState<string | null>(null);
  const router = useRouter();
  const pathname = usePathname();
  const { context } = useFinanceContext();

  useEffect(() => {
    const timer = setTimeout(preloadSheets, PRELOAD_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  /** Planned money shows in Panel, not in Operaciones: say where it went. */
  const planToastOptions = (date: string) => {
    const { year, month } = getCalendarFortnightRefForYmd(date);
    const panel = `/monthly/${year}/${String(month).padStart(2, '0')}`;
    if (pathname === panel) return undefined;
    return {
      action: {
        label: 'Ver en Panel',
        onClick: () =>
          router.push(`${panel}?ownerType=${context.type}&ownerId=${context.id}`),
      },
    };
  };

  const panelRefreshRef = useRef<(() => Promise<void>) | null>(null);
  const registerPanelRefresh = useCallback(
    (refresh: (() => Promise<void>) | null) => {
      panelRefreshRef.current = refresh;
    },
    [],
  );

  const refreshAfterMutation = useCallback(async () => {
    const refresh = panelRefreshRef.current;
    if (!refresh) {
      router.refresh();
      return;
    }
    try {
      await refresh();
    } catch (error) {
      console.error('Error refreshing panel data:', error);
      markScreenOutdated();
      toast.error('Se guardó, pero la pantalla no se pudo actualizar. Recarga para ver los montos.');
    }
  }, [router]);

  const refreshPanel = useCallback(async () => {
    const refresh = panelRefreshRef.current;
    if (!refresh) return false;
    await refresh();
    return true;
  }, []);

  const openExpense = useCallback(() => {
    setExpenseError(null);
    setExpenseOpen(true);
  }, []);

  const openIncome = useCallback(() => {
    setIncomeError(null);
    setIncomeOpen(true);
  }, []);

  const openHouseTransfer = useCallback(() => {
    setHouseTransfer(({ session }) => ({ open: true, session: session + 1 }));
  }, []);

  const value = useMemo(
    () => ({ openExpense, openIncome, openHouseTransfer }),
    [openExpense, openIncome, openHouseTransfer],
  );

  const handleSaveExpense = async (values: QuickExpenseFormValues) => {
    setExpenseError(null);
    try {
      await clientFetchFromApi(
        '/api/expenses',
        {
          method: 'POST',
          body: JSON.stringify({
            name: values.name,
            categoryId: values.categoryId,
            amount: values.amount,
            paymentMethodId: values.paymentMethodId,
            date: values.date,
            isPaid: values.isPaid,
            isRecurring: false,
            applyToBothFortnights: false,
            applyWalletDelta: values.isPaid
              ? values.applyWalletDelta
              : undefined,
          }),
        },
        context,
      );
      setExpenseOpen(false);
      if (values.isPaid) toast.success('Gasto registrado');
      else toast.success('Gasto planificado', planToastOptions(values.date));
      // Not awaited: the form is done, and the refresh reports its own failure.
      void refreshAfterMutation();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'No se pudo guardar el gasto';
      setExpenseError(message);
      throw err;
    }
  };

  const handleSaveIncome = async (values: QuickIncomeFormValues) => {
    setIncomeError(null);
    if (values.paymentMethodId == null) {
      setIncomeError('Selecciona la billetera de efectivo o débito');
      return;
    }
    try {
      await createPlannedIncome(
        {
          amount: values.amount,
          source: values.name,
          received_at: values.date,
          category_id: values.categoryId,
          wallet_id: values.paymentMethodId,
        },
        context,
      );
      setIncomeOpen(false);
      toast.success('Ingreso de la quincena registrado', planToastOptions(values.date));
      void refreshAfterMutation();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'No se pudo guardar el ingreso';
      setIncomeError(message);
      throw err;
    }
  };

  return (
    <QuickCaptureContext.Provider value={value}>
      <Suspense fallback={null}>
        <QuickCaptureLaunchParam
          onOpenExpense={openExpense}
          onOpenIncome={openIncome}
        />
      </Suspense>
      <MonthlyPanelRefreshProvider refresh={refreshPanel}>
        <MonthlyPanelRefreshRegisterProvider register={registerPanelRefresh}>
          {children}
        </MonthlyPanelRefreshRegisterProvider>
      </MonthlyPanelRefreshProvider>
      {expenseSheetMounted ? <QuickExpenseSheet
        open={expenseOpen}
        onOpenChange={(next) => {
          setExpenseOpen(next);
          if (!next) setExpenseError(null);
        }}
        onSave={handleSaveExpense}
        error={expenseError}
      /> : null}
      {incomeSheetMounted ? <QuickIncomeSheet
        open={incomeOpen}
        onOpenChange={(next) => {
          setIncomeOpen(next);
          if (!next) setIncomeError(null);
        }}
        onSave={handleSaveIncome}
        error={incomeError}
      /> : null}
      {houseTransfer.session > 0 ? <HouseTransferCreate
        open={houseTransfer.open}
        session={houseTransfer.session}
        onClose={() => setHouseTransfer((now) => ({ ...now, open: false }))}
        onChanged={() => void refreshAfterMutation()}
      /> : null}
    </QuickCaptureContext.Provider>
  );
}
