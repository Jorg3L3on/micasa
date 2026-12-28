'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  Archive,
  ArrowLeftRight,
  Pencil,
  Plus,
  Receipt,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { GlassCard } from '@/components/glass/GlassCard';
import { PageState } from '@/components/glass/PageState';
import { StatusChip } from '@/components/glass/StatusChip';
import { PanelCardSkeleton } from '@/components/loading/page-skeletons';
import { CurrencyTicker } from '@/components/motion/number-ticker';
import { MobilePullToRefresh } from '@/components/motion/mobile-pull-to-refresh';
import { Button } from '@/components/ui/button';
import { DetailPeriodNav } from '@/components/wallets/DetailPeriodNav';
import { GoalIcon, GoalProgress } from '@/components/wallets/GoalProgress';
import { GoalDetailSkeleton } from '@/components/wallets/GoalSkeletons';
import { goalView } from '@/components/wallets/goal-view';
import { useGoalActions } from '@/components/wallets/use-goal-actions';
import { WalletMovementsFeed } from '@/components/wallets/WalletMovementFeed';
import { useFinanceContext } from '@/context/finance-context';
import {
  useRegisterToolbarActions,
  type ToolbarOverflowItem,
} from '@/context/toolbar-actions-context';
import {
  buildOwnerQuery,
  clientFetchFromApi,
  type ClientApiError,
} from '@/lib/api/client-fetch';
import {
  formatMonthHeading,
  formatMonthInPhrase,
  todayCalendarDate,
} from '@/lib/calendar-dates';
import { PAGE_CREATE_ACTION } from '@/lib/ui/page-create-action';
import { formatCurrency } from '@/lib/utils';
import type { WalletListItem } from '@/types/catalog';
import type { WalletDetail, WalletMovementsResponse } from '@/types/wallet-movements';

/** `YYYY-MM` */
type MonthKey = string;

const currentMonth = (): MonthKey => todayCalendarDate().slice(0, 7);

const splitMonth = (key: MonthKey) => {
  const [year, month] = key.split('-').map(Number);
  return { year, month };
};

const shiftMonth = (key: MonthKey, by: number): MonthKey => {
  const { year, month } = splitMonth(key);
  return new Date(Date.UTC(year, month - 1 + by, 1)).toISOString().slice(0, 7);
};

const monthRange = (key: MonthKey) => {
  const { year, month } = splitMonth(key);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { from: `${key}-01`, to: `${key}-${lastDay}` };
};

export default function MetaDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = Number(params.id);
  const { context } = useFinanceContext();
  const ownerQs = buildOwnerQuery(context).toString();
  const listHref = `/settings/metas${ownerQs ? `?${ownerQs}` : ''}`;

  const [goal, setGoal] = useState<WalletDetail | null>(null);
  const [loadError, setLoadError] = useState<'not-found' | 'error' | null>(null);
  const [wallets, setWallets] = useState<WalletListItem[]>([]);

  const [month, setMonth] = useState<MonthKey>(currentMonth);
  const [movements, setMovements] = useState<{
    month: MonthKey;
    rows: WalletMovementsResponse['movements'];
  } | null>(null);
  const [failedMonth, setFailedMonth] = useState<MonthKey | null>(null);

  /** Only the newest request may write: the owner can change while one is on its way. */
  const goalRequestRef = useRef(0);
  const movementsRequestRef = useRef(0);

  const loadGoal = useCallback(async () => {
    // The owner is not known yet; the effect runs again once it is.
    if (context.id === 0) return;
    const request = ++goalRequestRef.current;
    setLoadError(null);
    setGoal(null);
    if (!Number.isFinite(id)) {
      setLoadError('not-found');
      return;
    }
    try {
      const detail = await clientFetchFromApi<WalletDetail>(
        `/api/wallets/${id}`,
        undefined,
        context,
      );
      if (request !== goalRequestRef.current) return;
      if (detail.type !== 'GOAL') {
        const qs = buildOwnerQuery(context).toString();
        router.replace(`/wallets/${id}${qs ? `?${qs}` : ''}`);
        return;
      }
      setGoal(detail);
    } catch (err) {
      if (request !== goalRequestRef.current) return;
      const { status } = err as ClientApiError;
      setLoadError(status === 404 || status === 400 ? 'not-found' : 'error');
    }
  }, [context, id, router]);

  /** Only transfers need the other wallets, so a failure does not touch the page. */
  const loadWallets = useCallback(async () => {
    if (context.id === 0) return null;
    try {
      const list = await clientFetchFromApi<WalletListItem[]>(
        '/api/wallets',
        undefined,
        context,
      );
      setWallets(list);
      return list;
    } catch {
      return null;
    }
  }, [context]);

  const loadMovements = useCallback(async () => {
    if (context.id === 0 || !Number.isFinite(id)) return;
    const request = ++movementsRequestRef.current;
    const { from, to } = monthRange(month);
    setFailedMonth(null);
    try {
      const answer = await clientFetchFromApi<WalletMovementsResponse>(
        `/api/wallets/${id}/movements?from=${from}&to=${to}`,
        undefined,
        context,
      );
      if (request !== movementsRequestRef.current) return;
      setMovements({ month, rows: answer.movements });
    } catch {
      if (request === movementsRequestRef.current) setFailedMonth(month);
    }
  }, [context, id, month]);

  /** Keeps the goal on screen; a failure only says so. */
  const refresh = useCallback(async () => {
    const request = ++goalRequestRef.current;
    const [detail, list] = await Promise.all([
      clientFetchFromApi<WalletDetail>(`/api/wallets/${id}`, undefined, context).catch(
        () => null,
      ),
      loadWallets(),
      loadMovements(),
    ]);
    if (request !== goalRequestRef.current) return null;
    if (!detail || !list) toast.error('No se pudo actualizar la meta');
    if (detail) setGoal(detail);
    return list;
  }, [context, id, loadWallets, loadMovements]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads again when the owner changes
    void loadGoal();
    void loadWallets();
  }, [loadGoal, loadWallets]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads again when the month changes
    void loadMovements();
  }, [loadMovements]);

  const goToList = useCallback(() => router.push(listHref), [router, listHref]);
  const { actions, dialogs } = useGoalActions({
    context,
    wallets,
    reload: refresh,
    onDeleted: goToList,
  });

  const handlePullRefresh = useCallback(async () => {
    await refresh();
  }, [refresh]);

  const view = useMemo(() => (goal ? goalView(goal) : null), [goal]);

  const overflowItems = useMemo((): ToolbarOverflowItem[] => {
    if (!goal || !view) return [];
    const remove: ToolbarOverflowItem = {
      key: 'delete',
      label: 'Eliminar',
      onClick: () => actions.remove(goal),
      icon: <Trash2 data-icon="inline-start" />,
      destructive: true,
    };
    if (view.state === 'archived') {
      return [
        {
          key: 'restore',
          label: 'Restaurar',
          onClick: () => actions.restore(goal),
          icon: <RotateCcw data-icon="inline-start" />,
        },
        remove,
      ];
    }
    return [
      ...(view.canTransfer
        ? [
          {
            key: 'transfer',
            label: 'Transferir',
            onClick: () => actions.transfer(goal),
            icon: <ArrowLeftRight data-icon="inline-start" />,
          },
        ]
        : []),
      {
        key: 'adjust',
        label: 'Ajustar',
        onClick: () => actions.adjust(goal),
        icon: <SlidersHorizontal data-icon="inline-start" />,
      },
      {
        key: 'edit',
        label: 'Editar',
        onClick: () => actions.edit(goal),
        icon: <Pencil data-icon="inline-start" />,
      },
      {
        key: 'archive',
        label: 'Archivar',
        onClick: () => actions.archive(goal),
        icon: <Archive data-icon="inline-start" />,
      },
      remove,
    ];
  }, [goal, view, actions]);

  const openSave = useCallback(() => {
    if (goal) actions.save(goal);
  }, [goal, actions]);

  const primaryActionIcon = useMemo(() => <Plus data-icon="inline-start" />, []);

  useRegisterToolbarActions({
    primaryAction:
      goal && view?.canSave
        ? {
          label: PAGE_CREATE_ACTION.goalSave.label,
          onClick: openSave,
          icon: primaryActionIcon,
        }
        : null,
    overflow: overflowItems.length > 0 ? { items: overflowItems } : null,
  });

  if (loadError) {
    return (
      <PageState
        kind={loadError}
        title={loadError === 'error' ? 'No se pudo cargar la meta' : 'No encontramos esta meta'}
        description={
          loadError === 'error'
            ? 'Revisa tu conexión e intenta de nuevo.'
            : 'Puede que se haya eliminado o que sea de otra cuenta.'
        }
        onRetry={loadError === 'error' ? () => void loadGoal() : undefined}
        action={{ label: 'Ver metas', href: listHref }}
      />
    );
  }

  if (!goal || !view) return <GoalDetailSkeleton />;

  const { year, month: monthNumber } = splitMonth(month);
  const isCurrentMonth = month === currentMonth();
  const shownMovements = movements?.month === month ? movements.rows : null;
  const hasFailed = failedMonth === month && !shownMovements;

  return (
    <MobilePullToRefresh onRefresh={handlePullRefresh} ariaLabel="Meta">
      <div className="space-y-5">
        <GlassCard aria-label={goal.name} className="space-y-3">
          {/* Metrics of `SectionHeader`, whose icon pill cannot carry the state color. */}
          <div className="flex items-start gap-2.5">
            <GoalIcon view={view} />
            <div className="min-w-0 flex-1 pt-0.5">
              <h2 className="line-clamp-2 break-words text-section text-foreground" title={goal.name}>
                {goal.name}
              </h2>
              <p className="mt-1.5 text-caption leading-snug text-muted-foreground">{view.dueText}</p>
            </div>
            {view.chip ? <StatusChip tone="neutral">{view.chip}</StatusChip> : null}
          </div>

          <GoalProgress
            size="hero"
            view={view}
            saved={<CurrencyTicker value={goal.amount} />}
            label={`Avance de ${goal.name}`}
          />

          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border/40 pt-3">
            <p className="text-sm font-medium tabular-nums">{view.remainingText}</p>
            {view.state === 'overdue' ? (
              <Button
                type="button"
                variant="outline"
                className="h-11 rounded-xl md:h-9"
                onClick={() => actions.edit(goal)}
              >
                Cambiar fecha
              </Button>
            ) : view.monthlyTip > 0 ? (
              <p className="text-sm tabular-nums text-muted-foreground">
                Ahorra {formatCurrency(view.monthlyTip)} este mes para llegar a tiempo.
              </p>
            ) : null}
          </div>
        </GlassCard>

        <GlassCard
          icon={Receipt}
          title="Movimientos"
          subtitle="Los ajustes de saldo no aparecen aquí."
        >
          <DetailPeriodNav
            eyebrow={isCurrentMonth ? 'Mes actual' : 'Mes'}
            label={formatMonthHeading(monthNumber, year)}
            previousLabel="Mes anterior"
            nextLabel="Mes siguiente"
            resetLabel="Volver al mes actual"
            canGoNext={!isCurrentMonth}
            showReset={!isCurrentMonth}
            onPrevious={() => setMonth((current) => shiftMonth(current, -1))}
            onNext={() => setMonth((current) => shiftMonth(current, 1))}
            onReset={() => setMonth(currentMonth())}
          />
          {hasFailed ? (
            <PageState
              kind="error"
              inCard
              title={`No se pudieron cargar los movimientos de ${formatMonthInPhrase(monthNumber, year)}`}
              description="Revisa tu conexión e intenta de nuevo."
              onRetry={() => void loadMovements()}
            />
          ) : shownMovements?.length === 0 ? (
            <PageState
              kind="empty"
              inCard
              title="Sin movimientos en este periodo"
              description={view.canSave ? 'Registra un ingreso para verlo aquí.' : undefined}
              action={
                view.canSave
                  ? { label: PAGE_CREATE_ACTION.goalSave.label, onClick: openSave }
                  : undefined
              }
            />
          ) : null}
        </GlassCard>

        {shownMovements?.length ? (
          <WalletMovementsFeed
            movements={shownMovements}
            ownerQueryString={ownerQs}
            onAddTransaction={openSave}
            addTransactionLabel={PAGE_CREATE_ACTION.goalSave.label}
            canRegister={view.canSave}
          />
        ) : !shownMovements && !hasFailed ? (
          <PanelCardSkeleton bodyClassName="h-40" />
        ) : null}

        {dialogs}
      </div>
    </MobilePullToRefresh>
  );
}
