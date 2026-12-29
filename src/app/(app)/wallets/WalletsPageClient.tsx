'use client';

import {
  useState,
  useEffect,
  useLayoutEffect,
  useMemo,
  useCallback,
  useRef,
  startTransition,
  type ReactNode,
} from 'react';
import { toast } from 'sonner';
import {
  ArrowDownAZ,
  ArrowDownZA,
  Plus,
  SearchX,
  Zap,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ErrorBanner } from '@/components/error-banner';
import { PageState } from '@/components/glass/PageState';
import WalletForm from '@/components/WalletForm';
import { WalletFormValues } from '@/schemas/wallet.schema';
import { useFinanceContext } from '@/context/finance-context';
import { PAGE_CREATE_ACTION } from '@/lib/ui/page-create-action';
import {
  ToolbarFiltersPortal,
  useRegisterToolbarActions,
  useToolbarFiltersSelectOpenChange,
} from '@/context/toolbar-actions-context';
import {
  buildOwnerQuery,
  clientReadFromApi,
} from '@/lib/api/client-fetch';
import { createCreditCard } from '@/lib/api/credit-cards';
import { createWallet } from '@/lib/api/wallets';
import {
  type PaymentMethodType,
  PAYMENT_METHOD_OPTIONS,
  PAYMENT_METHODS,
} from '@/domain/payment-method';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import type { WalletListItem } from '@/types/catalog';
import WalletBalanceDialog from '@/components/wallets/WalletBalanceDialog';
import { useWalletQuickActions } from '@/components/wallets/use-wallet-quick-actions';
import { useIsMobile } from '@/hooks/use-mobile';
import { WalletFlowSection } from '@/components/wallets/WalletFlowSection';
import { WalletsFirstEmptyState } from '@/components/wallets/WalletsFirstEmptyState';
import { WalletsGallery } from '@/components/wallets/WalletsGallery';
import {
  buildAttentionItems,
  groupWalletsBySection,
} from '@/lib/ui/wallet-cover-flow';
import { todayCalendarDate } from '@/lib/calendar-dates';
import WalletTransferDialog from '@/components/wallets/WalletTransferDialog';
import { useRegisterMonthlyPanelRefresh } from '@/components/monthly/monthly-panel-refresh';
import { DirectionalTransition } from '@/components/view-transition/DirectionalTransition';
import { MobilePullToRefresh } from '@/components/motion/mobile-pull-to-refresh';
import {
  ContentEnter,
  SkeletonExit,
} from '@/components/view-transition/SuspenseReveal';
import { WalletsListSkeleton } from '@/components/wallets/WalletsListSkeleton';
import {
  getWalletListCache,
  setWalletListCache,
  walletListOwnerKey,
} from '@/lib/ui/wallet-list-cache';
import { walletErrorMessage } from '@/components/wallets/wallet-error-copy';
import { FilterChip } from '@/components/filter-chip';

const CREDIT_TYPES: PaymentMethodType[] = ['CREDIT_CARD', 'DEPARTMENT_STORE_CARD'];

const isCreditType = (type: string) =>
  CREDIT_TYPES.includes(type as PaymentMethodType);

const getEffectiveCreditLimit = ({
  credit_limit,
  temporary_credit_limit,
}: {
  credit_limit: number | null | undefined;
  temporary_credit_limit: number | null | undefined;
}): number | null => {
  if (credit_limit == null && temporary_credit_limit == null) return null;
  if (credit_limit == null) return temporary_credit_limit ?? null;
  if (temporary_credit_limit == null) return credit_limit ?? null;
  return Math.max(credit_limit, temporary_credit_limit);
};

const TYPE_FILTER_ALL = 'all';
const STATUS_FILTER_ALL = 'all';
const BALANCE_FILTER_ALL = 'all';

type StatusFilterValue = typeof STATUS_FILTER_ALL | 'active' | 'inactive';
type BalanceFilterValue =
  | typeof BALANCE_FILTER_ALL
  | 'nonzero'
  | 'zero';

/** Solo aplica a tarjetas (crédito / departamental); el resto se excluye si no es «all». */
type CreditLineFilterValue =
  | 'all'
  | 'with_line'
  | 'no_line'
  | 'negative_available';

type SortKey = 'name' | 'amount' | 'available';

const ASSIGNEE_FILTER_ALL = 'all' as const;
type AssigneeFilterValue =
  | typeof ASSIGNEE_FILTER_ALL
  | 'unassigned'
  | number;

const STATUS_FILTER_CHIPS: { value: StatusFilterValue; label: string }[] = [
  { value: STATUS_FILTER_ALL, label: 'Todas' },
  { value: 'active', label: 'Activas' },
  { value: 'inactive', label: 'Inactivas' },
];

const TYPE_FILTER_CHIPS: { value: string; label: string }[] = [
  { value: TYPE_FILTER_ALL, label: 'Todas' },
  ...PAYMENT_METHOD_OPTIONS.filter(({ value }) => value !== 'GOAL').map(
    ({ value, label }) => ({ value, label }),
  ),
];

const BALANCE_FILTER_CHIPS: { value: BalanceFilterValue; label: string }[] = [
  { value: BALANCE_FILTER_ALL, label: 'Cualquier monto' },
  { value: 'nonzero', label: 'Con saldo o deuda' },
  { value: 'zero', label: 'En cero' },
];

const CREDIT_LINE_CHIPS: { value: CreditLineFilterValue; label: string }[] =
  [
    { value: 'all', label: 'Cualquiera' },
    { value: 'with_line', label: 'Con línea asignada' },
    { value: 'no_line', label: 'Sin línea registrada' },
    { value: 'negative_available', label: 'Sin crédito disponible' },
  ];

/** Efectivo/débito vs tarjetas; al elegir un tipo concreto en chips, se vuelve a «all». */
type KindFilterValue = 'all' | 'funding' | 'credit';

const KIND_FILTER_CHIPS: { value: KindFilterValue; label: string }[] = [
  { value: 'all', label: 'Todas' },
  { value: 'funding', label: 'Efectivo y débito' },
  { value: 'credit', label: 'Tarjetas' },
];

/** One saved set per owner, so the filters of Personal never hide a house's wallets. */
const filtersStorageKey = (ownerKey: string) => `micasa.wallets.listFilters.${ownerKey}`;

const isStoredTypeFilter = (v: unknown): v is string =>
  v === TYPE_FILTER_ALL ||
  (typeof v === 'string' &&
    (PAYMENT_METHODS as readonly string[]).includes(v));

type StoredWalletListFilters = Partial<{
  typeFilter: string;
  statusFilter: StatusFilterValue;
  balanceFilter: BalanceFilterValue;
  creditLineFilter: CreditLineFilterValue;
  sortKey: SortKey;
  sortDir: 'asc' | 'desc';
  kindFilter: KindFilterValue;
  assigneeFilter: AssigneeFilterValue;
}>;

const parseStoredFilters = (ownerKey: string): StoredWalletListFilters | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(filtersStorageKey(ownerKey));
    if (!raw) return null;
    const o = JSON.parse(raw) as Record<string, unknown>;
    const out: StoredWalletListFilters = {};
    if (isStoredTypeFilter(o.typeFilter)) out.typeFilter = o.typeFilter;
    if (
      o.statusFilter === STATUS_FILTER_ALL ||
      o.statusFilter === 'active' ||
      o.statusFilter === 'inactive'
    ) {
      out.statusFilter = o.statusFilter;
    }
    if (
      o.balanceFilter === BALANCE_FILTER_ALL ||
      o.balanceFilter === 'nonzero' ||
      o.balanceFilter === 'zero'
    ) {
      out.balanceFilter = o.balanceFilter;
    }
    if (
      o.creditLineFilter === 'all' ||
      o.creditLineFilter === 'with_line' ||
      o.creditLineFilter === 'no_line' ||
      o.creditLineFilter === 'negative_available'
    ) {
      out.creditLineFilter = o.creditLineFilter;
    }
    if (o.sortKey === 'name' || o.sortKey === 'amount' || o.sortKey === 'available') {
      out.sortKey = o.sortKey;
    }
    if (o.sortDir === 'asc' || o.sortDir === 'desc') {
      out.sortDir = o.sortDir;
    }
    if (
      o.kindFilter === 'all' ||
      o.kindFilter === 'funding' ||
      o.kindFilter === 'credit'
    ) {
      out.kindFilter = o.kindFilter;
    }
    if (
      o.assigneeFilter === ASSIGNEE_FILTER_ALL ||
      o.assigneeFilter === 'unassigned' ||
      (typeof o.assigneeFilter === 'number' &&
        Number.isInteger(o.assigneeFilter) &&
        o.assigneeFilter > 0)
    ) {
      out.assigneeFilter = o.assigneeFilter as AssigneeFilterValue;
    }
    return out;
  } catch {
    return null;
  }
};

/** Labelled group of filter chips. They wrap, so no option hides past an edge. */
const FilterChipGroup = ({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) => (
  <div className="min-w-0">
    <p className="mb-1.5 eyebrow text-muted-foreground">{label}</p>
    <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
      {children}
    </div>
    {hint ? <p className="mt-1.5 text-caption text-muted-foreground">{hint}</p> : null}
  </div>
);

const walletMatchesKindFilter = (
  w: WalletListItem,
  kindFilter: KindFilterValue,
): boolean => {
  if (w.type === 'GOAL') return false;
  if (kindFilter === 'all') return true;
  if (kindFilter === 'funding') {
    return w.type === 'CASH' || w.type === 'DEBIT_CARD';
  }
  return isCreditType(w.type);
};

const walletMatchesSearch = (w: WalletListItem, q: string): boolean => {
  const t = q.trim().toLowerCase();
  if (!t) return true;
  return w.name.toLowerCase().includes(t);
};

const walletMatchesTypeFilter = (
  w: WalletListItem,
  typeFilter: string,
): boolean => {
  if (typeFilter === TYPE_FILTER_ALL) return true;
  return w.type === typeFilter;
};

const walletMatchesStatusFilter = (
  w: WalletListItem,
  statusFilter: StatusFilterValue,
): boolean => {
  if (statusFilter === 'active' && !w.active) return false;
  if (statusFilter === 'inactive' && w.active) return false;
  return true;
};

const walletMatchesBalanceFilter = (
  w: WalletListItem,
  balanceFilter: BalanceFilterValue,
): boolean => {
  const amt = Number(w.amount);
  if (balanceFilter === 'nonzero' && amt === 0) return false;
  if (balanceFilter === 'zero' && amt !== 0) return false;
  return true;
};

const walletMatchesCreditLineFilter = (
  w: WalletListItem,
  creditLineFilter: CreditLineFilterValue,
): boolean => {
  if (creditLineFilter === 'all') return true;
  if (!isCreditType(w.type)) return false;
  const cap = getEffectiveCreditLimit({
    credit_limit: w.credit_limit,
    temporary_credit_limit: w.temporary_credit_limit,
  });
  if (creditLineFilter === 'with_line') {
    return cap != null;
  }
  if (creditLineFilter === 'no_line') {
    return cap == null;
  }
  if (creditLineFilter === 'negative_available') {
    if (cap == null) return false;
    return cap - w.amount < 0;
  }
  return true;
};

const walletMatchesAssigneeFilter = (
  w: WalletListItem,
  assigneeFilter: AssigneeFilterValue,
  isHouseContext: boolean,
): boolean => {
  if (!isHouseContext || assigneeFilter === ASSIGNEE_FILTER_ALL) return true;
  if (assigneeFilter === 'unassigned') return w.assignee_user_id == null;
  return w.assignee_user_id === assigneeFilter;
};

const availableSortValue = (w: WalletListItem): number | null => {
  if (isCreditType(w.type)) {
    const cap = getEffectiveCreditLimit({
      credit_limit: w.credit_limit,
      temporary_credit_limit: w.temporary_credit_limit,
    });
    if (cap == null) return null;
    return cap - w.amount;
  }
  return w.amount;
};

/** Efectivo y débito antes que tarjetas; dentro de cada grupo aplica el criterio elegido. */
const compareFundingBeforeCredit = (
  a: WalletListItem,
  b: WalletListItem,
): number | null => {
  const ca = isCreditType(a.type);
  const cb = isCreditType(b.type);
  if (ca === cb) return null;
  return ca ? 1 : -1;
};

const compareWallets = (
  a: WalletListItem,
  b: WalletListItem,
  sortKey: SortKey,
  sortDir: 'asc' | 'desc',
): number => {
  const group = compareFundingBeforeCredit(a, b);
  if (group !== null) return group;

  const dir = sortDir === 'asc' ? 1 : -1;
  if (sortKey === 'name') {
    return dir * a.name.localeCompare(b.name, 'es', { sensitivity: 'base' });
  }
  if (sortKey === 'amount') {
    return dir * (a.amount - b.amount);
  }
  const na = availableSortValue(a);
  const nb = availableSortValue(b);
  if (na === null && nb === null) return 0;
  if (na === null) return 1;
  if (nb === null) return -1;
  return dir * (na - nb);
};

export default function WalletsPageClient() {
  const { context } = useFinanceContext();
  const ownerKey = walletListOwnerKey(context);
  const cacheHit = ownerKey ? getWalletListCache(ownerKey) : null;

  const [wallets, setWallets] = useState<WalletListItem[]>(
    () => cacheHit ?? [],
  );
  const [loading, setLoading] = useState(() => !cacheHit);
  const [loadFailed, setLoadFailed] = useState(false);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [balanceWallet, setBalanceWallet] = useState<WalletListItem | null>(null);
  const [transferWallet, setTransferWallet] = useState<WalletListItem | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [typeFilter, setTypeFilter] = useState<string>(TYPE_FILTER_ALL);
  const [statusFilter, setStatusFilter] =
    useState<StatusFilterValue>(STATUS_FILTER_ALL);
  const [balanceFilter, setBalanceFilter] =
    useState<BalanceFilterValue>(BALANCE_FILTER_ALL);
  const [creditLineFilter, setCreditLineFilter] =
    useState<CreditLineFilterValue>('all');
  const [kindFilter, setKindFilter] = useState<KindFilterValue>('all');
  const [assigneeFilter, setAssigneeFilter] =
    useState<AssigneeFilterValue>(ASSIGNEE_FILTER_ALL);
  const [houseMembers, setHouseMembers] = useState<
    { id: number; name: string }[]
  >([]);
  /** Owner whose saved filters are on screen. */
  const [filtersOwner, setFiltersOwner] = useState<string | null>(null);
  /** The wallet just added: the flow brings it to the front. */
  const [createdWalletId, setCreatedWalletId] = useState<number | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);

  const isHouseContext = context?.type === 'house';

  const displayWallets = useMemo(() => {
    const q = searchQuery;
    const filtered = wallets.filter((w) => {
      if (!walletMatchesSearch(w, q)) return false;
      if (!walletMatchesKindFilter(w, kindFilter)) return false;
      if (!walletMatchesTypeFilter(w, typeFilter)) return false;
      if (!walletMatchesStatusFilter(w, statusFilter)) return false;
      if (!walletMatchesBalanceFilter(w, balanceFilter)) return false;
      if (!walletMatchesCreditLineFilter(w, creditLineFilter)) return false;
      if (!walletMatchesAssigneeFilter(w, assigneeFilter, isHouseContext)) {
        return false;
      }
      return true;
    });
    return [...filtered].sort((a, b) =>
      compareWallets(a, b, sortKey, sortDir),
    );
  }, [
    wallets,
    searchQuery,
    kindFilter,
    typeFilter,
    statusFilter,
    balanceFilter,
    creditLineFilter,
    assigneeFilter,
    isHouseContext,
    sortKey,
    sortDir,
  ]);

  /** Wallets behind each chip on its own: the other filters do not change the count. */
  const chipCounts = useMemo(() => {
    const pool = wallets.filter((w) => walletMatchesSearch(w, searchQuery));
    const count = (matches: (w: WalletListItem) => boolean) => pool.filter(matches).length;
    return {
      kind: (value: KindFilterValue) => count((w) => walletMatchesKindFilter(w, value)),
      status: (value: StatusFilterValue) => count((w) => walletMatchesStatusFilter(w, value)),
      type: (value: string) => count((w) => walletMatchesTypeFilter(w, value)),
      balance: (value: BalanceFilterValue) => count((w) => walletMatchesBalanceFilter(w, value)),
      creditLine: (value: CreditLineFilterValue) =>
        count((w) => walletMatchesCreditLineFilter(w, value)),
      assignee: (value: AssigneeFilterValue) =>
        count((w) => walletMatchesAssigneeFilter(w, value, true)),
    };
  }, [wallets, searchQuery]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    kindFilter !== 'all' ||
    typeFilter !== TYPE_FILTER_ALL ||
    statusFilter !== STATUS_FILTER_ALL ||
    balanceFilter !== BALANCE_FILTER_ALL ||
    creditLineFilter !== 'all' ||
    (isHouseContext && assigneeFilter !== ASSIGNEE_FILTER_ALL);

  const activeFilterDimensionCount = useMemo(() => {
    let n = 0;
    if (searchQuery.trim()) n += 1;
    if (kindFilter !== 'all') n += 1;
    if (typeFilter !== TYPE_FILTER_ALL) n += 1;
    if (statusFilter !== STATUS_FILTER_ALL) n += 1;
    if (balanceFilter !== BALANCE_FILTER_ALL) n += 1;
    if (creditLineFilter !== 'all') n += 1;
    if (isHouseContext && assigneeFilter !== ASSIGNEE_FILTER_ALL) n += 1;
    return n;
  }, [
    searchQuery,
    kindFilter,
    typeFilter,
    statusFilter,
    balanceFilter,
    creditLineFilter,
    isHouseContext,
    assigneeFilter,
  ]);

  const presetTarjetasConDeudaActive =
    kindFilter === 'credit' &&
    typeFilter === TYPE_FILTER_ALL &&
    statusFilter === 'active' &&
    balanceFilter === 'nonzero' &&
    creditLineFilter === 'all';

  const presetLiquidezEfectivoActive =
    kindFilter === 'funding' &&
    typeFilter === TYPE_FILTER_ALL &&
    statusFilter === 'active' &&
    balanceFilter === 'nonzero' &&
    creditLineFilter === 'all';

  const presetCupoNegativoActive =
    kindFilter === 'credit' &&
    typeFilter === TYPE_FILTER_ALL &&
    statusFilter === STATUS_FILTER_ALL &&
    balanceFilter === BALANCE_FILTER_ALL &&
    creditLineFilter === 'negative_available';

  const ownerQueryString = useMemo(() => {
    const q = buildOwnerQuery(context);
    const s = q.toString();
    return s ? `?${s}` : '';
  }, [context]);

  const handleClearFilters = useCallback(() => {
    setSearchQuery('');
    setKindFilter('all');
    setTypeFilter(TYPE_FILTER_ALL);
    setStatusFilter(STATUS_FILTER_ALL);
    setBalanceFilter(BALANCE_FILTER_ALL);
    setCreditLineFilter('all');
    setAssigneeFilter(ASSIGNEE_FILTER_ALL);
  }, []);

  const handleTypeFilterChange = useCallback((v: string) => {
    setTypeFilter(v);
    if (v !== TYPE_FILTER_ALL) {
      setKindFilter('all');
    }
  }, []);

  const handleKindFilterChange = useCallback((v: KindFilterValue) => {
    setKindFilter(v);
    if (v !== 'all') {
      setTypeFilter(TYPE_FILTER_ALL);
    }
  }, []);

  const applyPresetTarjetasConDeuda = useCallback(() => {
    setKindFilter('credit');
    setTypeFilter(TYPE_FILTER_ALL);
    setStatusFilter('active');
    setBalanceFilter('nonzero');
    setCreditLineFilter('all');
  }, []);

  const applyPresetLiquidezEfectivo = useCallback(() => {
    setKindFilter('funding');
    setTypeFilter(TYPE_FILTER_ALL);
    setStatusFilter('active');
    setBalanceFilter('nonzero');
    setCreditLineFilter('all');
  }, []);

  const applyPresetCupoNegativo = useCallback(() => {
    setKindFilter('credit');
    setTypeFilter(TYPE_FILTER_ALL);
    setStatusFilter(STATUS_FILTER_ALL);
    setBalanceFilter(BALANCE_FILTER_ALL);
    setCreditLineFilter('negative_available');
  }, []);

  useLayoutEffect(() => {
    if (!ownerKey) return;
    const stored = parseStoredFilters(ownerKey) ?? {};
    // eslint-disable-next-line react-hooks/set-state-in-effect -- puts back the filters saved for this owner
    setTypeFilter(stored.typeFilter ?? TYPE_FILTER_ALL);
    setStatusFilter(stored.statusFilter ?? STATUS_FILTER_ALL);
    setBalanceFilter(stored.balanceFilter ?? BALANCE_FILTER_ALL);
    setCreditLineFilter(stored.creditLineFilter ?? 'all');
    setSortKey(stored.sortKey ?? 'name');
    setSortDir(stored.sortDir ?? 'asc');
    setKindFilter(stored.kindFilter ?? 'all');
    setAssigneeFilter(stored.assigneeFilter ?? ASSIGNEE_FILTER_ALL);
    setFiltersOwner(ownerKey);
  }, [ownerKey]);

  useEffect(() => {
    // Until the filters on screen belong to this owner, saving would mix two owners.
    if (!ownerKey || filtersOwner !== ownerKey) return;
    try {
      const payload: StoredWalletListFilters = {
        typeFilter,
        statusFilter,
        balanceFilter,
        creditLineFilter,
        sortKey,
        sortDir,
        kindFilter,
        assigneeFilter,
      };
      localStorage.setItem(filtersStorageKey(ownerKey), JSON.stringify(payload));
    } catch {
      /* ignore quota / private mode */
    }
  }, [
    filtersOwner,
    ownerKey,
    typeFilter,
    statusFilter,
    balanceFilter,
    creditLineFilter,
    sortKey,
    sortDir,
    kindFilter,
    assigneeFilter,
  ]);

  useEffect(() => {
    if (!isHouseContext) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the person filter is only for a house
      setAssigneeFilter(ASSIGNEE_FILTER_ALL);
    }
  }, [isHouseContext]);

  useEffect(() => {
    if (context?.type !== 'house') {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- a personal account has no members
      setHouseMembers([]);
      return;
    }
    let cancelled = false;
    void clientReadFromApi<{ users: { id: number; name: string }[] }>(
      '/api/house-users',
      context,
      { reuse: true },
    )
      .then((data) => {
        if (!cancelled) {
          setHouseMembers(
            data.users.map((u) => ({ id: u.id, name: u.name })),
          );
        }
      })
      .catch(() => {
        if (!cancelled) setHouseMembers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [context]);

  /** The owner on screen: a late answer for another one is dropped. */
  const shownContextRef = useRef(context);
  const fetchWallets = useCallback(
    async (options?: { soft?: boolean; rethrow?: boolean; reuse?: boolean }) => {
      const soft = options?.soft ?? false;
      try {
        if (!soft) {
          setLoading(true);
        }
        setLoadFailed(false);
        const data = await clientReadFromApi<WalletListItem[]>(
          '/api/wallets',
          context,
          { reuse: options?.reuse ?? false },
        );
        if (shownContextRef.current !== context) return;
        const filtered = data.filter((w) => w.type !== 'GOAL');
        const key = walletListOwnerKey(context);
        if (key) {
          setWalletListCache(key, filtered);
        }
        // startTransition activates ViewTransition enter/exit (same as Suspense reveal).
        if (soft) {
          setWallets(filtered);
          setLoading(false);
        } else {
          startTransition(() => {
            setWallets(filtered);
            setLoading(false);
          });
        }
      } catch (err) {
        if (shownContextRef.current !== context) return;
        setLoadFailed(true);
        setLoading(false);
        if (options?.rethrow) throw err;
      }
    },
    [context],
  );

  const handlePullRefresh = useCallback(async () => {
    await fetchWallets({ soft: true, rethrow: true });
  }, [fetchWallets]);
  useRegisterMonthlyPanelRefresh(handlePullRefresh);

  useEffect(() => {
    shownContextRef.current = context;
    const key = walletListOwnerKey(context);
    const hit = key ? getWalletListCache(key) : null;
    if (hit) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- shows the saved list while the new one loads
      setWallets(hit);
      setLoading(false);
      void fetchWallets({ soft: true, reuse: true });
      return;
    }
    void fetchWallets({ soft: false, reuse: true });
  }, [context, fetchWallets]);

  const handleCreate = async (data: WalletFormValues) => {
    try {
      setFormError(null);
      const payload = {
        name: data.name,
        amount: data.amount || 0,
        credit_limit: data.credit_limit ?? null,
        temporary_credit_limit: data.temporary_credit_limit ?? null,
        type: data.type,
        provider_icon_key: data.provider_icon_key ?? null,
        active: data.active ?? true,
        include_in_liquidity: data.include_in_liquidity ?? true,
        cutoff_day: data.cutoff_day || null,
        due_day: data.due_day || null,
        minimum_payment: data.minimum_payment ?? null,
        apr_annual: data.apr_annual ?? null,
        cat_annual: data.cat_annual ?? null,
        goal_amount: data.goal_amount ?? null,
        goal_due_date: data.goal_due_date ?? null,
        assignee_user_id: data.assignee_user_id ?? null,
      };

      let created: unknown;
      if (isCreditType(data.type)) {
        created = await createCreditCard(payload, context);
        toast.success('Tarjeta creada');
      } else {
        created = await createWallet(payload, context);
        toast.success('Billetera creada');
      }
      await fetchWallets();
      setCreatedWalletId((created as { id?: number } | null)?.id ?? null);
      setCreateDialogOpen(false);
    } catch (err) {
      setFormError(walletErrorMessage(err, 'No se pudo guardar. Intenta de nuevo.'));
      throw err;
    }
  };

  const openTransferDialog = useCallback((wallet: WalletListItem) => {
    setTransferWallet(wallet);
  }, []);

  const handleToggleSortDir = useCallback(() => {
    setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
  }, []);

  const openCreateDialog = useCallback(() => {
    setCreateDialogOpen(true);
  }, []);

  const primaryActionIcon = useMemo(
    () => <Plus data-icon="inline-start" />,
    [],
  );

  const handleFiltersSelectOpenChange = useToolbarFiltersSelectOpenChange();

  const isMobile = useIsMobile();
  const sections = useMemo(
    () => groupWalletsBySection(displayWallets),
    [displayWallets],
  );
  const attentionItems = useMemo(() => {
    const todayYmd = todayCalendarDate();
    return buildAttentionItems(displayWallets, todayYmd);
  }, [displayWallets]);
  const quickActions = useWalletQuickActions({
    wallets,
    context,
    reload: async () => {
      await fetchWallets();
    },
  });
  const flowActions = {
    onMovement: quickActions.openMovement,
    onTransfer: openTransferDialog,
    onPurchase: quickActions.openPurchase,
    onPay: quickActions.openPay,
    payPendingId: quickActions.payPendingId,
    onAdjustBalance: setBalanceWallet,
  };

  useRegisterToolbarActions({
    search: {
      value: searchQuery,
      onChange: setSearchQuery,
      placeholder: 'Buscar por nombre',
    },
    filters: {
      open: filtersOpen,
      onOpenChange: setFiltersOpen,
      activeCount: activeFilterDimensionCount,
    },
    primaryAction: {
      label: PAGE_CREATE_ACTION.wallet.label,
      onClick: openCreateDialog,
      icon: primaryActionIcon,
    },
  });

  return (
    <DirectionalTransition>
    <MobilePullToRefresh onRefresh={handlePullRefresh} ariaLabel="Billeteras">
    <div className="space-y-5">
      <ToolbarFiltersPortal>
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex min-w-0 items-center gap-2">
            <Select
              value={sortKey}
              onValueChange={(v) => setSortKey(v as SortKey)}
              onOpenChange={handleFiltersSelectOpenChange}
            >
              <SelectTrigger
                className="w-full min-w-0 flex-1 data-[size=default]:h-11 sm:max-w-56 sm:data-[size=default]:h-9"
                aria-label="Ordenar por"
              >
                <SelectValue placeholder="Ordenar por" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="name">Nombre</SelectItem>
                <SelectItem value="amount">Saldo o deuda</SelectItem>
                <SelectItem value="available">Disponible</SelectItem>
              </SelectContent>
            </Select>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="size-11 shrink-0 sm:size-9"
                  onClick={handleToggleSortDir}
                  aria-label={
                    sortDir === 'asc'
                      ? 'Orden ascendente; cambiar a descendente'
                      : 'Orden descendente; cambiar a ascendente'
                  }
                >
                  {sortDir === 'asc' ? (
                    <ArrowDownAZ className="h-4 w-4" aria-hidden />
                  ) : (
                    <ArrowDownZA className="h-4 w-4" aria-hidden />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {sortDir === 'asc' ? 'Ascendente' : 'Descendente'}
              </TooltipContent>
            </Tooltip>
          </div>

          <FilterChipGroup
            label="Atajos"
            hint="Combinan varios filtros de una vez; no borran tu búsqueda por nombre."
          >
            <FilterChip selected={presetTarjetasConDeudaActive} onClick={applyPresetTarjetasConDeuda}>
              <Zap className="h-3.5 w-3.5 shrink-0" aria-hidden />
              Tarjetas con deuda
            </FilterChip>
            <FilterChip selected={presetLiquidezEfectivoActive} onClick={applyPresetLiquidezEfectivo}>
              <Zap className="h-3.5 w-3.5 shrink-0" aria-hidden />
              Liquidez (efectivo)
            </FilterChip>
            <FilterChip selected={presetCupoNegativoActive} onClick={applyPresetCupoNegativo}>
              <Zap className="h-3.5 w-3.5 shrink-0" aria-hidden />
              Sin crédito disponible
            </FilterChip>
          </FilterChipGroup>

          <FilterChipGroup
            label="Ámbito"
            hint="Si eliges un tipo concreto abajo, el ámbito vuelve a «Todas»."
          >
            {KIND_FILTER_CHIPS.map(({ value, label }) => (
              <FilterChip
                key={value}
                selected={kindFilter === value}
                count={chipCounts.kind(value)}
                onClick={() => handleKindFilterChange(value)}
              >
                {label}
              </FilterChip>
            ))}
          </FilterChipGroup>

          <FilterChipGroup label="Estado">
            {STATUS_FILTER_CHIPS.map(({ value, label }) => (
              <FilterChip
                key={value}
                selected={statusFilter === value}
                count={chipCounts.status(value)}
                onClick={() => setStatusFilter(value)}
              >
                {label}
              </FilterChip>
            ))}
          </FilterChipGroup>

          {isHouseContext ? (
            <FilterChipGroup label="Asignada a">
              <FilterChip
                selected={assigneeFilter === ASSIGNEE_FILTER_ALL}
                count={chipCounts.assignee(ASSIGNEE_FILTER_ALL)}
                onClick={() => setAssigneeFilter(ASSIGNEE_FILTER_ALL)}
              >
                Todas
              </FilterChip>
              <FilterChip
                selected={assigneeFilter === 'unassigned'}
                count={chipCounts.assignee('unassigned')}
                onClick={() => setAssigneeFilter('unassigned')}
              >
                Sin asignar
              </FilterChip>
              {houseMembers.map((m) => (
                <FilterChip
                  key={m.id}
                  selected={assigneeFilter === m.id}
                  count={chipCounts.assignee(m.id)}
                  onClick={() => setAssigneeFilter(m.id)}
                >
                  <span className="max-w-40 truncate">{m.name}</span>
                </FilterChip>
              ))}
            </FilterChipGroup>
          ) : null}

          <FilterChipGroup label="Tipo">
            {TYPE_FILTER_CHIPS.map(({ value, label }) => (
              <FilterChip
                key={value}
                selected={typeFilter === value}
                count={chipCounts.type(value)}
                onClick={() => handleTypeFilterChange(value)}
              >
                {label}
              </FilterChip>
            ))}
          </FilterChipGroup>

          <FilterChipGroup label="Monto registrado">
            {BALANCE_FILTER_CHIPS.map(({ value, label }) => (
              <FilterChip
                key={value}
                selected={balanceFilter === value}
                count={chipCounts.balance(value)}
                onClick={() => setBalanceFilter(value)}
              >
                {label}
              </FilterChip>
            ))}
          </FilterChipGroup>

          <FilterChipGroup
            label="Línea de crédito"
            hint="Solo aplica a tarjetas de crédito y departamentales."
          >
            {CREDIT_LINE_CHIPS.map(({ value, label }) => (
              <FilterChip
                key={value}
                selected={creditLineFilter === value}
                count={chipCounts.creditLine(value)}
                onClick={() => setCreditLineFilter(value)}
              >
                {label}
              </FilterChip>
            ))}
          </FilterChipGroup>

          {hasActiveFilters ? (
            <Button
              type="button"
              variant="ghost"
              className="h-11 self-start px-3 text-primary-text sm:h-9"
              onClick={handleClearFilters}
            >
              Limpiar filtros
            </Button>
          ) : null}
        </div>
      </ToolbarFiltersPortal>

      <div className="relative z-0">
      {loadFailed && wallets.length > 0 ? (
        <ErrorBanner className="mb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>No se pudieron actualizar las billeteras.</span>
            <Button
              type="button"
              variant="ghost"
              className="h-11 shrink-0 text-status-overdue hover:text-status-overdue sm:h-9"
              onClick={() => void fetchWallets()}
            >
              Reintentar
            </Button>
          </div>
        </ErrorBanner>
      ) : null}

      <div className="min-w-0">
          {loading && wallets.length === 0 ? (
            <SkeletonExit>
              <WalletsListSkeleton />
            </SkeletonExit>
          ) : loadFailed && wallets.length === 0 ? (
            <PageState
              kind="error"
              title="No se pudieron cargar tus billeteras"
              description="Revisa tu conexión e intenta de nuevo."
              onRetry={() => void fetchWallets()}
            />
          ) : (
            <ContentEnter>
              {wallets.length === 0 ? (
                <WalletsFirstEmptyState onCreate={openCreateDialog} />
              ) : (
                <div
                  className={
                    isMobile
                      ? 'mx-auto w-full min-w-0 max-w-3xl'
                      : 'w-full min-w-0'
                  }
                >
                  {displayWallets.length === 0 ? (
                    <PageState
                      kind="empty"
                      icon={SearchX}
                      title="Ninguna billetera coincide"
                      description="Quita algún filtro o cambia la búsqueda."
                      action={{ label: 'Limpiar filtros', onClick: handleClearFilters }}
                    />
                  ) : isMobile ? (
                    <WalletFlowSection
                      title="Billeteras"
                      hideHeader
                      wallets={displayWallets}
                      ownerQueryString={ownerQueryString}
                      attention={attentionItems}
                      focusId={createdWalletId}
                      onWalletDeleted={() => fetchWallets({ soft: true })}
                      {...flowActions}
                    />
                  ) : (
                    <WalletsGallery
                      funding={sections.funding}
                      credit={sections.credit}
                      attention={attentionItems}
                      ownerQueryString={ownerQueryString}
                    />
                  )}
                </div>
              )}
            </ContentEnter>
          )}
      </div>
      </div>

      <WalletForm
        open={createDialogOpen}
        onOpenChange={(open) => {
          setCreateDialogOpen(open);
          setFormError(null);
        }}
        onSave={handleCreate}
        mode="create"
        allowedTypes={['CASH', 'DEBIT_CARD', 'CREDIT_CARD', 'DEPARTMENT_STORE_CARD']}
        error={formError && createDialogOpen ? formError : null}
      />

      {balanceWallet && context ? (
        <WalletBalanceDialog
          open
          onOpenChange={(open) => {
            if (!open) setBalanceWallet(null);
          }}
          walletId={balanceWallet.id}
          walletName={balanceWallet.name}
          currentAmount={Number(balanceWallet.amount) || 0}
          context={context}
          variant={isCreditType(balanceWallet.type) ? 'credit' : 'funding'}
          creditLimit={getEffectiveCreditLimit({
            credit_limit: balanceWallet.credit_limit,
            temporary_credit_limit: balanceWallet.temporary_credit_limit,
          })}
          onSuccess={(newAmount) => {
            setWallets((prev) => {
              const next = prev.map((w) =>
                w.id === balanceWallet.id ? { ...w, amount: newAmount } : w,
              );
              const key = walletListOwnerKey(context);
              if (key) setWalletListCache(key, next);
              return next;
            });
            setBalanceWallet((prev) =>
              prev && prev.id === balanceWallet.id
                ? { ...prev, amount: newAmount }
                : prev,
            );
          }}
        />
      ) : null}

      {quickActions.dialogs}

      <WalletTransferDialog
        open={transferWallet != null}
        onOpenChange={(open) => {
          if (!open) setTransferWallet(null);
        }}
        wallets={wallets.map((w) => ({
          id: w.id,
          name: w.name,
          type: w.type,
          amount: Number(w.amount) || 0,
          active: w.active,
        }))}
        defaultFromWalletId={transferWallet?.id ?? null}
        context={context}
        onSuccess={async () => {
          await fetchWallets();
        }}
      />

    </div>
    </MobilePullToRefresh>
    </DirectionalTransition>
  );
}
