'use client';

import EmptyState from '@/components/EmptyState';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown, ChevronUp, CreditCard, ExternalLink, Pencil, Wallet } from 'lucide-react';
import { useFinanceContext } from '@/context/finance-context';
import { buildOwnerQuery, clientFetchFromApi } from '@/lib/api/client-fetch';
import {
  emptyLiquidityDebtBreakdown,
  fetchLiquidityDebtBreakdown,
} from '@/lib/api/liquidity';
import { listLoans } from '@/lib/api/loans';
import { accountHasDebtWhy } from '@/lib/finance/liquidity-debt-breakdown';
import { isCreditOrStoreCardWalletType } from '@/domain/payment-method';
import { wholeAmount } from '@/lib/money';
import { cn, formatCurrency } from '@/lib/utils';
import { LiquidityAccountDebtWhy } from '@/components/wallets/liquidity/LiquidityAccountDebtWhy';
import { MoneyInText } from '@/components/wallets/liquidity/money-in-text';
import { LiquidityDebtSummaryStrip } from '@/components/wallets/liquidity/LiquidityDebtSummaryStrip';
import { LiquidityFundingWalletsMenu } from '@/components/wallets/liquidity/LiquidityFundingWalletsMenu';
import { PanelCardSkeleton } from '@/components/loading/page-skeletons';
import { GlassCard } from '@/components/glass/GlassCard';
import { GlassInset } from '@/components/glass/GlassInset';
import { PageState } from '@/components/glass/PageState';
import { StatusChip } from '@/components/glass/StatusChip';
import WalletBalanceDialog from '@/components/wallets/WalletBalanceDialog';
import { WalletProviderIcon } from '@/components/wallets/WalletProviderIcon';
import { Button } from '@/components/ui/button';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  buildAccountsToday,
  toAccountTodayView,
  type AccountTodayRow,
  type AccountTodayView,
} from '@/components/wallets/liquidity/liquidity-accounts-today';
import type { DebtAccountBreakdown, LiquidityDebtBreakdown, WalletListItem } from '@/types/catalog';
import type { LoanListItem } from '@/types/loans';

type LiquidityAccountsTodayProps = {
  onChanged?: () => void;
  fundingTotal?: number;
  /** Bumped by the workspace pull-to-refresh to reload this section. */
  refreshToken?: number;
};

const DEBTS_PREVIEW_COUNT = 6;

const utilizationBarClass = (utilizationPct: number): string =>
  utilizationPct > 80 ? 'bg-status-pending' : 'bg-foreground/45';

const AccountIcon = ({ view }: { view: AccountTodayView }) => {
  if (view.isFonacot && !view.providerIconKey) {
    return (
      <span
        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-status-info/15 text-caption font-bold tracking-wide text-status-info ring-1 ring-status-info/30 dark:text-status-info"
        aria-label="Fonacot"
        title="Fonacot"
      >
        FC
      </span>
    );
  }

  return (
    <WalletProviderIcon
      providerIconKey={view.providerIconKey}
      className="h-9 w-9 shrink-0 rounded-lg "
      iconClassName="h-5 w-5"
    />
  );
};

const ProgressBar = ({ pct, fillClass }: { pct: number; fillClass: string }) => (
  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
    <div className={cn('h-full rounded-full', fillClass)} style={{ width: `${pct}%` }} />
  </div>
);

const breakdownKeyForRow = (row: AccountTodayRow): string =>
  row.kind === 'wallet' ? `wallet-${row.wallet.id}` : `loan-${row.loan.id}`;

const IconTipButton = ({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-11 shrink-0 text-muted-foreground sm:size-9"
        aria-label={label}
        onClick={(event) => {
          event.stopPropagation();
          onClick();
        }}
      >
        {children}
      </Button>
    </TooltipTrigger>
    <TooltipContent side="bottom" sideOffset={4}>
      {label}
    </TooltipContent>
  </Tooltip>
);

const Figure = ({ label, value }: { label: string; value: number | null | undefined }) => (
  <div className="min-w-0">
    <p className="text-caption text-muted-foreground">{label}</p>
    <p className="truncate text-sm font-semibold tabular-nums text-foreground">
      {value == null ? 'Sin límite' : formatCurrency(value)}
    </p>
  </div>
);

const AccountRow = ({
  view,
  preview,
  hasWhy,
  onSelect,
  onEdit,
}: {
  view: AccountTodayView;
  preview: string;
  hasWhy: boolean;
  onSelect: () => void;
  onEdit: () => void;
}) => {
  const { figures, badge } = view;
  const isLoan = view.kind === 'loan';
  const isDebt = isLoan || figures.isCredit;
  // The preview line already counts the cuotas: the chip stays for a late loan or when there is no preview.
  const showBadge = !(isLoan && badge?.tone === 'neutral' && preview);
  const pct = isLoan ? figures.paidPct : figures.utilizationPct;

  return (
    <li className="flex items-start">
      <button
        type="button"
        onClick={onSelect}
        className="flex min-h-14 min-w-0 flex-1 flex-col gap-2.5 px-3 py-3 text-left transition-colors hover:bg-foreground/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50"
        aria-label={
          hasWhy
            ? `Ver por qué debes en ${view.name}`
            : isLoan
              ? `Ver ${view.name} en préstamos`
              : `Corregir el saldo de ${view.name}`
        }
      >
        <span className="flex w-full items-center gap-2.5">
          <AccountIcon view={view} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold" title={view.name}>
              {view.name}
            </span>
            <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-caption text-muted-foreground">
              {view.typeLabel}
              {showBadge && badge ? <StatusChip tone={badge.tone}>{badge.label}</StatusChip> : null}
            </span>
          </span>
          {isDebt ? null : (
            <span className="shrink-0 text-sm font-semibold tabular-nums">
              {formatCurrency(figures.free ?? 0)}
            </span>
          )}
        </span>
        {isDebt ? (
          <>
            {preview ? (
              <span className="block text-caption leading-snug text-muted-foreground">
                <MoneyInText text={preview} />
              </span>
            ) : null}
            <span className="grid w-full grid-cols-2 gap-3">
              <Figure label="Deuda" value={figures.debt} />
              {isLoan ? (
                <Figure label="Pagado" value={figures.paid ?? 0} />
              ) : (
                <Figure label="Libre" value={figures.free} />
              )}
            </span>
            {pct != null ? (
              <ProgressBar
                pct={pct}
                fillClass={isLoan ? 'bg-foreground/45' : utilizationBarClass(pct)}
              />
            ) : null}
          </>
        ) : null}
      </button>
      <div className="shrink-0 py-2 pr-1.5">
        <IconTipButton
          label={isLoan ? `Abrir ${view.name}` : `Corregir el saldo de ${view.name}`}
          onClick={onEdit}
        >
          {isLoan ? (
            <ExternalLink className="size-4" aria-hidden />
          ) : (
            <Pencil className="size-4" aria-hidden />
          )}
        </IconTipButton>
      </div>
    </li>
  );
};

export const LiquidityAccountsToday = ({
  onChanged,
  fundingTotal,
  refreshToken = 0,
}: LiquidityAccountsTodayProps) => {
  const { context } = useFinanceContext();
  const router = useRouter();
  const [wallets, setWallets] = useState<WalletListItem[]>([]);
  const [loans, setLoans] = useState<LoanListItem[]>([]);
  const [breakdown, setBreakdown] = useState<LiquidityDebtBreakdown>(
    emptyLiquidityDebtBreakdown(),
  );
  const [breakdownError, setBreakdownError] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [selectedCard, setSelectedCard] = useState<WalletListItem | null>(null);
  const [whyDetailId, setWhyDetailId] = useState<string | null>(null);

  const load = useCallback(async () => {
    // No owner yet: stay in loading instead of showing an empty card.
    if (!context || (context.type === 'user' && context.id === 0)) return;
    try {
      const [walletResult, loanResult, breakdownResult] = await Promise.allSettled([
        clientFetchFromApi<WalletListItem[]>('/api/wallets', undefined, context),
        listLoans(context),
        fetchLiquidityDebtBreakdown(context),
      ]);
      // A list with only half of the debts would mislead: both or the error state.
      if (walletResult.status === 'fulfilled' && loanResult.status === 'fulfilled') {
        setWallets(Array.isArray(walletResult.value) ? walletResult.value : []);
        setLoans(Array.isArray(loanResult.value) ? loanResult.value : []);
        setLoadError(false);
      } else {
        setLoadError(true);
      }
      if (breakdownResult.status === 'fulfilled') {
        setBreakdown(breakdownResult.value);
        setBreakdownError(false);
      } else {
        setBreakdown(emptyLiquidityDebtBreakdown());
        setBreakdownError(true);
      }
    } finally {
      setLoading(false);
    }
  }, [context]);

  useEffect(() => {
    void load();
  }, [load, refreshToken]);

  const rows = useMemo(() => buildAccountsToday(wallets, loans), [loans, wallets]);
  const views = useMemo(() => rows.map(toAccountTodayView), [rows]);
  const isDebtView = (view: AccountTodayView) => view.kind === 'loan' || view.figures.isCredit;
  const allIndexes = views.map((_, index) => index);
  const debtIndexes = allIndexes
    .filter((index) => isDebtView(views[index]!))
    .sort((a, b) => (views[b]!.figures.debt ?? 0) - (views[a]!.figures.debt ?? 0));
  const fundingIndexes = allIndexes.filter((index) => !isDebtView(views[index]!));
  const [showAllDebts, setShowAllDebts] = useState(false);
  const visibleDebtIndexes = showAllDebts ? debtIndexes : debtIndexes.slice(0, DEBTS_PREVIEW_COUNT);
  const breakdownById = useMemo(() => {
    const map = new Map<string, DebtAccountBreakdown>();
    for (const account of breakdown.accounts) {
      map.set(account.id, account);
    }
    return map;
  }, [breakdown.accounts]);

  const getBreakdown = (row: AccountTodayRow): DebtAccountBreakdown | undefined =>
    breakdownById.get(breakdownKeyForRow(row));

  const handleEditWallet = (wallet: WalletListItem) => {
    setSelectedCard(wallet);
  };

  const handleOpenLoan = (loanId: number) => {
    const params = buildOwnerQuery(context);
    params.set('loanId', String(loanId));
    router.push(`/loans?${params.toString()}`);
  };

  const handleOpenCard = (walletId: number) => {
    const params = buildOwnerQuery(context);
    router.push(`/credit-cards/${walletId}?${params.toString()}`);
  };

  const handleEditOrOpen = (row: AccountTodayRow) => {
    if (row.kind === 'wallet') {
      handleEditWallet(row.wallet);
      return;
    }
    handleOpenLoan(row.loan.id);
  };

  const handleWhyMore = (account: DebtAccountBreakdown) => {
    if (account.kind === 'loan') {
      handleOpenLoan(account.accountId);
      return;
    }
    handleOpenCard(account.accountId);
  };

  const handleSelect = (row: AccountTodayRow) => {
    const account = getBreakdown(row);
    if (accountHasDebtWhy(account)) {
      setWhyDetailId(account!.id);
      return;
    }
    handleEditOrOpen(row);
  };

  const whyDetailAccount = whyDetailId
    ? breakdownById.get(whyDetailId) ?? null
    : null;
  const whyDetailRow = whyDetailAccount
    ? rows.find((row) => breakdownKeyForRow(row) === whyDetailAccount.id) ?? null
    : null;

  const handleWhyDetailOpenChange = (open: boolean) => {
    if (!open) setWhyDetailId(null);
  };

  const handleWhyDetailAction = () => {
    if (whyDetailRow) handleEditOrOpen(whyDetailRow);
    setWhyDetailId(null);
  };

  const cardCount = debtIndexes.filter((index) => rows[index]!.kind === 'wallet').length;
  const loanCount = debtIndexes.length - cardCount;
  const debtCountLabel = [
    cardCount > 0 ? `${cardCount} ${cardCount === 1 ? 'tarjeta' : 'tarjetas'}` : null,
    loanCount > 0 ? `${loanCount} ${loanCount === 1 ? 'préstamo' : 'préstamos'}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const renderRow = (index: number) => {
    const view = views[index]!;
    const row = rows[index]!;
    const account = getBreakdown(row);
    return (
      <AccountRow
        key={view.key}
        view={view}
        preview={account?.preview ?? ''}
        hasWhy={accountHasDebtWhy(account)}
        onSelect={() => handleSelect(row)}
        onEdit={() => handleEditOrOpen(row)}
      />
    );
  };

  if (loading) {
    return (
      <div className="space-y-5" aria-busy="true" aria-label="Cargando deudas">
        <PanelCardSkeleton bodyClassName="h-80" />
        <PanelCardSkeleton bodyClassName="h-28" />
      </div>
    );
  }
  if (loadError && views.length === 0) {
    return (
      <PageState
        kind="error"
        title="No pudimos cargar tus cuentas"
        description="Revisa tu conexión e inténtalo de nuevo. Tus datos siguen igual."
        onRetry={() => {
          setLoading(true);
          void load();
        }}
      />
    );
  }

  return (
    <>
      <div className="space-y-5">
        <GlassCard icon={CreditCard} title="Deudas" subtitle={debtCountLabel || 'Tarjetas y préstamos'}>
          {debtIndexes.length === 0 ? (
            <EmptyState
              message="No tienes tarjetas ni préstamos activos."
              description="Cuando agregues uno, aquí verás cuánto debes."
              className="py-8"
            />
          ) : (
            <div className="space-y-3">
              <LiquidityDebtSummaryStrip
                breakdown={breakdown}
                error={breakdownError}
                onRetry={() => void load()}
              />
              {!breakdownError && breakdown.debtTotal > 0 ? (
                <p className="px-1 text-caption text-muted-foreground">
                  Toca una deuda para ver de qué está hecha.
                </p>
              ) : null}
              <GlassInset as="ul" className="divide-y divide-border/40 overflow-hidden p-0">
                {visibleDebtIndexes.map(renderRow)}
              </GlassInset>
              {debtIndexes.length > DEBTS_PREVIEW_COUNT ? (
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 w-full gap-2 rounded-xl"
                  aria-expanded={showAllDebts}
                  onClick={() => setShowAllDebts((current) => !current)}
                >
                  {showAllDebts ? (
                    <ChevronUp className="size-4 shrink-0" aria-hidden />
                  ) : (
                    <ChevronDown className="size-4 shrink-0" aria-hidden />
                  )}
                  {showAllDebts ? 'Ver menos' : `Ver las ${debtIndexes.length}`}
                </Button>
              ) : null}
            </div>
          )}
        </GlassCard>

        {fundingIndexes.length > 0 ? (
          <GlassCard
            icon={Wallet}
            title="Efectivo y débito"
            subtitle={
              fundingTotal != null
                ? `${wholeAmount(fundingTotal)} disponibles hoy`
                : 'Tu dinero disponible hoy'
            }
            actions={<LiquidityFundingWalletsMenu onChanged={onChanged} />}
          >
            <div className="space-y-3">
              <p className="px-1 text-caption text-muted-foreground">
                Toca una cuenta para corregir su saldo.
              </p>
              <GlassInset as="ul" className="divide-y divide-border/40 overflow-hidden p-0">
                {fundingIndexes.map(renderRow)}
              </GlassInset>
            </div>
          </GlassCard>
        ) : null}
      </div>

      <ResponsiveOverlay
        open={whyDetailAccount != null}
        onOpenChange={handleWhyDetailOpenChange}
        title={whyDetailAccount?.name ?? ''}
        description={whyDetailAccount?.preview || 'De qué está hecha esta deuda'}
        dismissLabel="Cerrar"
      >
        {whyDetailAccount ? (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-muted-foreground">
              {whyDetailAccount.preview ? (
                <MoneyInText text={whyDetailAccount.preview} size="row" />
              ) : (
                'De qué está hecha esta deuda'
              )}
            </p>
            <LiquidityAccountDebtWhy
              account={whyDetailAccount}
              onMore={() => handleWhyMore(whyDetailAccount)}
            />
            <Button
              type="button"
              variant="outline"
              className="h-11 w-full rounded-xl"
              onClick={handleWhyDetailAction}
            >
              {whyDetailAccount.kind === 'loan' ? 'Abrir préstamo' : 'Corregir saldo'}
            </Button>
          </div>
        ) : null}
      </ResponsiveOverlay>

      {selectedCard ? (
        <WalletBalanceDialog
          open
          onOpenChange={(open) => {
            if (!open) setSelectedCard(null);
          }}
          walletId={selectedCard.id}
          walletName={selectedCard.name}
          currentAmount={Number(selectedCard.amount) || 0}
          context={context}
          variant={
            isCreditOrStoreCardWalletType(selectedCard.type) ? 'credit' : 'funding'
          }
          creditLimit={selectedCard.credit_limit}
          onSuccess={() => {
            void load();
            onChanged?.();
          }}
        />
      ) : null}
    </>
  );
};
