'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Target } from 'lucide-react';
import { toast } from 'sonner';
import WalletForm from '@/components/WalletForm';
import { FilterChip } from '@/components/filter-chip';
import { PageState } from '@/components/glass/PageState';
import { MobilePullToRefresh } from '@/components/motion/mobile-pull-to-refresh';
import { GoalListCard } from '@/components/wallets/GoalListCard';
import { GOAL_GRID_CLASS, GoalCardsSkeleton } from '@/components/wallets/GoalSkeletons';
import { goalView } from '@/components/wallets/goal-view';
import { useGoalActions } from '@/components/wallets/use-goal-actions';
import { walletErrorMessage } from '@/components/wallets/wallet-error-copy';
import { useFinanceContext } from '@/context/finance-context';
import {
  ToolbarFiltersPortal,
  useRegisterToolbarActions,
} from '@/context/toolbar-actions-context';
import { buildOwnerQuery, clientFetchFromApi } from '@/lib/api/client-fetch';
import { createWallet } from '@/lib/api/wallets';
import { compareActiveGoals } from '@/lib/finance/goal-metrics';
import { PAGE_CREATE_ACTION } from '@/lib/ui/page-create-action';
import type { WalletFormValues } from '@/schemas/wallet.schema';
import type { WalletListItem } from '@/types/catalog';

type StatusFilter = 'active' | 'completed' | 'archived';

const STATUS_FILTER_CHIPS: { value: StatusFilter; label: string }[] = [
  { value: 'active', label: 'Activas' },
  { value: 'completed', label: 'Completadas' },
  { value: 'archived', label: 'Archivadas' },
];

const EMPTY_COPY: Record<StatusFilter, { title: string; description: string }> = {
  active: {
    title: 'No hay metas activas',
    description: 'Crea una meta para empezar a ahorrar con propósito.',
  },
  completed: {
    title: 'No hay metas completadas',
    description: 'Cuando una meta llegue a su monto, aparecerá aquí.',
  },
  archived: {
    title: 'No hay metas archivadas',
    description: 'Las metas que archives aparecerán aquí.',
  },
};

const NEW_GOAL_VALUES = {
  name: '',
  amount: 0,
  credit_limit: null,
  temporary_credit_limit: null,
  type: 'GOAL',
  provider_icon_key: null,
  active: true,
  include_in_liquidity: false,
  cutoff_day: null,
  due_day: null,
  goal_amount: null,
  goal_due_date: null,
  assignee_user_id: null,
} as const;

const filterOf = (goal: WalletListItem): StatusFilter => {
  const { state } = goalView(goal);
  if (state === 'archived') return 'archived';
  return state === 'reached' ? 'completed' : 'active';
};

export default function MetasPage() {
  const { context } = useFinanceContext();
  const ownerQueryString = buildOwnerQuery(context).toString();

  /** Null until the first answer. */
  const [wallets, setWallets] = useState<WalletListItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active');
  const [searchQuery, setSearchQuery] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  /** Only the newest request may write: the owner can change while one is on its way. */
  const requestRef = useRef(0);

  const fetchWallets = useCallback(
    () => clientFetchFromApi<WalletListItem[]>('/api/wallets', undefined, context),
    [context],
  );

  const load = useCallback(async () => {
    // The owner is not known yet; the effect runs again once it is.
    if (context.id === 0) return;
    const request = ++requestRef.current;
    setWallets(null);
    setFailed(false);
    try {
      const list = await fetchWallets();
      if (request === requestRef.current) setWallets(list);
    } catch {
      if (request === requestRef.current) setFailed(true);
    }
  }, [context.id, fetchWallets]);

  /** Keeps the goals on screen; a failure only says so. */
  const refresh = useCallback(async () => {
    const request = ++requestRef.current;
    try {
      const list = await fetchWallets();
      if (request !== requestRef.current) return null;
      setWallets(list);
      setFailed(false);
      return list;
    } catch {
      toast.error('No se pudieron actualizar las metas');
      return null;
    }
  }, [fetchWallets]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads again when the owner changes
    void load();
  }, [load]);

  const hasGoals = wallets !== null;
  const handlePullRefresh = useCallback(async () => {
    if (hasGoals) await refresh();
    else await load();
  }, [hasGoals, refresh, load]);

  const goals = useMemo(
    () => (wallets ?? []).filter((wallet) => wallet.type === 'GOAL'),
    [wallets],
  );

  const counts = useMemo(() => {
    const result: Record<StatusFilter, number> = { active: 0, completed: 0, archived: 0 };
    for (const goal of goals) result[filterOf(goal)] += 1;
    return result;
  }, [goals]);

  const query = searchQuery.trim().toLowerCase();
  const shownGoals = useMemo(() => {
    const shown = goals.filter(
      (goal) =>
        filterOf(goal) === statusFilter && (!query || goal.name.toLowerCase().includes(query)),
    );
    return statusFilter === 'active' ? shown.sort(compareActiveGoals) : shown;
  }, [goals, statusFilter, query]);

  const { actions, dialogs } = useGoalActions({
    context,
    wallets: wallets ?? [],
    reload: refresh,
  });

  const openCreate = useCallback(() => {
    setFormError(null);
    setCreateOpen(true);
  }, []);

  const primaryActionIcon = useMemo(() => <Plus data-icon="inline-start" />, []);

  useRegisterToolbarActions({
    search: {
      value: searchQuery,
      onChange: setSearchQuery,
      placeholder: 'Buscar por nombre',
    },
    filters: {
      open: filtersOpen,
      onOpenChange: setFiltersOpen,
      activeCount: (query ? 1 : 0) + (statusFilter !== 'active' ? 1 : 0),
    },
    primaryAction: {
      label: PAGE_CREATE_ACTION.goal.label,
      onClick: openCreate,
      icon: primaryActionIcon,
    },
  });

  const handleCreate = async (data: WalletFormValues) => {
    setFormError(null);
    try {
      await createWallet({ ...data, type: 'GOAL', include_in_liquidity: false }, context);
    } catch (err) {
      setFormError(walletErrorMessage(err, 'No se pudo crear la meta. Intenta de nuevo.'));
      throw err;
    }
    toast.success('Meta creada');
    await refresh();
  };

  const renderGoals = () => {
    if (failed) {
      return (
        <PageState
          kind="error"
          title="No se pudieron cargar las metas"
          description="Revisa tu conexión e intenta de nuevo."
          onRetry={() => void load()}
        />
      );
    }
    if (!wallets) return <GoalCardsSkeleton />;
    if (shownGoals.length === 0) {
      if (query) {
        return (
          <PageState
            kind="not-found"
            title="Ninguna meta coincide"
            description="Prueba con otro nombre."
            action={{ label: 'Limpiar búsqueda', onClick: () => setSearchQuery('') }}
          />
        );
      }
      return (
        <PageState
          kind="empty"
          icon={Target}
          {...EMPTY_COPY[statusFilter]}
          action={
            statusFilter === 'active'
              ? { label: PAGE_CREATE_ACTION.goal.label, onClick: openCreate }
              : { label: 'Ver activas', onClick: () => setStatusFilter('active') }
          }
        />
      );
    }
    return (
      <div className={GOAL_GRID_CLASS}>
        {shownGoals.map((goal) => (
          <GoalListCard
            key={goal.id}
            goal={goal}
            href={`/settings/metas/${goal.id}${ownerQueryString ? `?${ownerQueryString}` : ''}`}
            actions={actions}
          />
        ))}
      </div>
    );
  };

  return (
    <MobilePullToRefresh onRefresh={handlePullRefresh} ariaLabel="Metas">
      <div className="space-y-5">
        <ToolbarFiltersPortal>
          <div>
            <p className="mb-1.5 eyebrow text-muted-foreground">Estado</p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar metas">
              {STATUS_FILTER_CHIPS.map(({ value, label }) => (
                <FilterChip
                  key={value}
                  selected={statusFilter === value}
                  count={counts[value]}
                  onClick={() => setStatusFilter(value)}
                >
                  {label}
                </FilterChip>
              ))}
            </div>
          </div>
        </ToolbarFiltersPortal>

        {renderGoals()}

        <WalletForm
          open={createOpen}
          onOpenChange={setCreateOpen}
          onSave={handleCreate}
          mode="create"
          allowedTypes={['GOAL']}
          defaultValues={NEW_GOAL_VALUES}
          error={formError}
        />
        {dialogs}
      </div>
    </MobilePullToRefresh>
  );
}
