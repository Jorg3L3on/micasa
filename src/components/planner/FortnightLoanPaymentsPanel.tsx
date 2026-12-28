'use client';

import EmptyState from '@/components/EmptyState';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { ArrowRight, HandCoins, Landmark } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { LoanDuePaymentItem } from '@/types/loans';
import type { LenderListItem } from '@/types/lenders';
import type { PaymentMethodOption } from '@/types/catalog';
import type { PayLenderInput } from '@/schemas/lender.schema';
import { groupDuePaymentsByLender } from '@/lib/finance/lender-payment-window';
import { cn, formatCurrency, formatDate } from '@/lib/utils';
import { useHydrationSafeTodayYmd } from '@/hooks/use-hydration-safe-today-ymd';
import {
  sortLoanDuePaymentRows,
  type PlannerListSortDir,
  type PlannerListSortMode,
} from '@/lib/finance/planner-list-sort';
import dynamic from 'next/dynamic';
import { useOpenedOnce } from '@/hooks/use-opened-once';
import { LoanPaymentManageOverlay } from '@/components/loans/LoanPaymentManageOverlay';
import { useFinanceContext } from '@/context/finance-context';
import { getLender, payLender } from '@/lib/api/lenders';
import { getPaymentMethodOptions } from '@/lib/api/wallets';
import { AuraRowBloom } from '@/components/aura/aura-surface';
import { DueChip } from '@/components/planner/DueChip';
import { DueRowProviderLogo } from '@/components/planner/DueRowProviderLogo';
import { getWalletProviderLogoOption } from '@/lib/wallet-provider-icons';
import { inferLenderProviderIconKey } from '@/lib/finance/lender-identity';
import {
  formatLoanInstallmentCaption,
  getLoanSourceLabel,
} from '@/lib/finance/loan-labels';
import { MONTHLY_PANEL_SHELL_CLASS } from '@/components/monthly/monthly-panel-shell';
import {
  AURA_TONE_HEX,
  getDueRowTone,
  type DueRowStatus,
} from '@/lib/ui/aura-palette';

// The pay dialog's form loads when a payment is opened.
const LenderPayDialog = dynamic(() => import('@/components/loans/LenderPayDialog'), { ssr: false });

type FortnightLoanPaymentsPanelProps = {
  items: LoanDuePaymentItem[];
  fortnightLabel: string;
  isCompact?: boolean;
  /** `list`: rows inside a parent card, separated by hairlines. */
  variant?: 'cards' | 'list';
  sortMode?: PlannerListSortMode;
  sortDir?: PlannerListSortDir;
  onUpdated?: () => Promise<void> | void;
};

type VisualStatus = Exclude<DueRowStatus, 'missing'>;

/** "Salario Carmen · cuota 19 de 24 · termina jun 2027" for one installment. */
const installmentCaption = (item: LoanDuePaymentItem): string =>
  formatLoanInstallmentCaption({
    source: getLoanSourceLabel(item),
    sequence: item.sequence,
    paymentCount: item.paymentCount,
    endDate: item.loanEndDate,
  });

/** Several late cuotas of one loan are cuotas, not contracts. */
const groupCountLabel = (items: readonly LoanDuePaymentItem[]): string => {
  const contracts = new Set(items.map((item) => item.loanId)).size;
  return contracts < items.length
    ? `${items.length} cuotas`
    : `${contracts} contrato${contracts === 1 ? '' : 's'}`;
};

const getDaysLeft = (dueDateYmd: string, todayYmd: string): number => {
  const [dy, dm, dd] = dueDateYmd.split('-').map((n) => parseInt(n, 10));
  const [ty, tm, td] = todayYmd.split('-').map((n) => parseInt(n, 10));
  if ([dy, dm, dd, ty, tm, td].some((n) => Number.isNaN(n))) return 0;
  const due = Date.UTC(dy, dm - 1, dd);
  const today = Date.UTC(ty, tm - 1, td);
  return Math.round((due - today) / 86_400_000);
};

const getVisualStatus = (
  item: LoanDuePaymentItem,
  todayYmd: string,
): VisualStatus => {
  if (item.status === 'PAID') return 'paid';
  if (item.status === 'CANCELLED' || item.status === 'SKIPPED') return 'muted';
  if (item.dueDate < todayYmd) return 'overdue';
  return 'pending';
};

export default function FortnightLoanPaymentsPanel({
  items,
  fortnightLabel,
  isCompact = false,
  sortMode = 'amount',
  sortDir = 'desc',
  onUpdated,
  variant = 'cards',
}: FortnightLoanPaymentsPanelProps) {
  const isList = variant === 'list';
  const todayYmd = useHydrationSafeTodayYmd();
  const { context } = useFinanceContext();
  const [managingItems, setManagingItems] = useState<LoanDuePaymentItem[]>(
    [],
  );
  const [manageOpen, setManageOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const payDialogMounted = useOpenedOnce(payOpen);
  const [payingLender, setPayingLender] = useState<LenderListItem | null>(null);
  const [fundingWallets, setFundingWallets] = useState<PaymentMethodOption[]>(
    [],
  );
  const [payLoadingLenderId, setPayLoadingLenderId] = useState<number | null>(
    null,
  );
  const [paySubmitting, setPaySubmitting] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);

  const rows = useMemo(
    () => sortLoanDuePaymentRows(items, sortMode, sortDir, todayYmd),
    [items, sortMode, sortDir, todayYmd],
  );

  const groups = useMemo(() => groupDuePaymentsByLender(rows), [rows]);

  const handleOpenManage = (next: LoanDuePaymentItem | LoanDuePaymentItem[]) => {
    setManagingItems(Array.isArray(next) ? next : [next]);
    setManageOpen(true);
  };

  const handleOpenManageGroup = (groupItems: LoanDuePaymentItem[]) => {
    const scheduled = groupItems.filter((item) => item.status === 'SCHEDULED');
    handleOpenManage(scheduled.length > 0 ? scheduled : groupItems);
  };

  const handleOpenPay = (
    group: ReturnType<typeof groupDuePaymentsByLender<LoanDuePaymentItem>>[number],
  ) => {
    if (group.lenderId == null) {
      handleOpenManageGroup(group.items);
      return;
    }

    const scheduled = group.items.filter((item) => item.status === 'SCHEDULED');
    setPayingLender({
      id: group.lenderId,
      name: group.lenderName,
      providerIconKey: group.items[0]?.lenderProviderIconKey ?? null,
      notes: null,
      active: true,
      remainingPrincipal: 0,
      activeContractCount: group.items.length,
      payrollOnly: false,
      payWindow: {
        amount: scheduled.reduce((sum, item) => sum + item.amount, 0),
        commitmentDate: group.dueDate,
        commitmentDateEnd: group.dueDateEnd,
        isRange: group.isRange,
        canPay: scheduled.length > 0,
        included: scheduled.map((item) => ({
          id: item.id,
          loanId: item.loanId,
          loanName: item.loanName,
          sequence: item.sequence,
          dueDate: item.dueDate,
          amount: item.amount,
        })),
      },
      loans: [],
    });
    setPayError(null);
    setPayOpen(true);
    setPayLoadingLenderId(group.lenderId);

    void Promise.all([
      getLender(group.lenderId, context),
      getPaymentMethodOptions(context),
    ])
      .then(([lender, wallets]) => {
        setPayingLender(lender);
        setFundingWallets(
          wallets.filter(
            (wallet) => wallet.type === 'CASH' || wallet.type === 'DEBIT_CARD',
          ),
        );
      })
      .catch((error) => {
        toast.error(
          error instanceof Error
            ? error.message
            : 'No se pudieron cargar las billeteras',
        );
      })
      .finally(() => {
        setPayLoadingLenderId(null);
      });
  };

  const handlePayLender = async (data: PayLenderInput) => {
    if (!payingLender) return;
    setPaySubmitting(true);
    setPayError(null);
    try {
      await payLender(payingLender.id, data, context);
      toast.success(
        data.mode === 'EXTERNAL'
          ? `Registraste el pago a ${payingLender.name}`
          : `Pagaste a ${payingLender.name}`,
      );
      setPayOpen(false);
      if (onUpdated) await onUpdated();
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'No se pudo registrar el pago';
      setPayError(message);
    } finally {
      setPaySubmitting(false);
    }
  };

  if (groups.length === 0) {
    return (
      <EmptyState
        icon={HandCoins}
        message="Sin pagos de préstamos en esta quincena"
        description="Las cuotas y deducciones de nómina programadas aparecen aquí."
        className="py-8"
      />
    );
  }

  return (
    <div
      role="region"
      aria-label={`Préstamos: ${fortnightLabel}`}
      className={isList ? undefined : 'px-1 pb-1'}
    >
      <ul role="list" className={cn('flex flex-col', isList ? 'gap-0' : 'gap-1.5')}>
        {groups.map((group, index) => {
          const visual = group.items.reduce<VisualStatus>((current, item) => {
            const next = getVisualStatus(item, todayYmd);
            if (next === 'overdue' || current === 'overdue') return 'overdue';
            if (next === 'pending' || current === 'pending') return 'pending';
            if (next === 'paid') return current === 'muted' ? 'paid' : next;
            return current;
          }, 'muted');
          const daysLeft = getDaysLeft(group.dueDate, todayYmd);
          const isPayroll = group.paymentSource === 'PAYROLL_DEDUCTION';
          const Icon = isPayroll ? Landmark : HandCoins;
          // Same lookup as LenderIdentity on Préstamos. Without a logo the
          // generic icon stays (payroll keeps Landmark).
          const providerLogo = getWalletProviderLogoOption(
            inferLenderProviderIconKey(
              group.lenderName,
              group.items[0]?.lenderProviderIconKey,
            ),
          );
          const isDueSoon = visual === 'pending' && daysLeft <= 7;
          const rowTone = getDueRowTone(visual, daysLeft);
          const scheduledItems = group.items.filter(
            (item) => item.status === 'SCHEDULED',
          );
          const canPay = scheduledItems.length > 0;
          const firstScheduled = scheduledItems[0] ?? group.items[0]!;
          const isPayLoading =
            group.lenderId != null && payLoadingLenderId === group.lenderId;
          const singleCaption =
            group.items.length === 1 ? installmentCaption(group.items[0]!) : '';
          const groupTitle = isPayroll
            ? `Nómina · ${group.lenderName}`
            : `Pagar a ${group.lenderName}`;

          return (
            <li
              key={group.key}
              className={cn(
                isList
                  ? cn(
                      'group/row px-1',
                      index > 0 &&
                        'border-t border-border/60 dark:border-white/[0.06]',
                    )
                  : cn(
                      MONTHLY_PANEL_SHELL_CLASS,
                      'group/row overflow-hidden rounded-xl px-3',
                    ),
                isCompact ? 'py-2.5' : 'py-3',
                visual === 'muted' && 'opacity-80',
              )}
            >
              {rowTone && !isList ? (
                <AuraRowBloom
                  color={AURA_TONE_HEX[rowTone]}
                  subdued={visual === 'paid'}
                />
              ) : null}
              <div className="flex items-center gap-2.5">
                <span
                  className={cn(
                    'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl shadow-sm ring-1',
                    visual === 'paid'
                      ? 'bg-gradient-to-br from-status-income/25 to-status-income/10 ring-status-income/30 dark:from-status-income/25 dark:to-status-income/10'
                      : visual === 'overdue'
                        ? 'bg-gradient-to-br from-destructive/25 to-destructive/10 ring-destructive/30'
                        : visual === 'muted'
                          ? 'bg-muted/40 ring-border/40'
                          : isDueSoon
                            ? 'bg-gradient-to-br from-status-pending/25 to-status-pending/10 ring-status-pending/30 dark:from-status-pending/25 dark:to-status-pending/10'
                            : 'bg-gradient-to-br from-status-info/25 to-status-info/10 ring-status-info/30 dark:from-status-info/25 dark:to-status-info/10',
                  )}
                >
                  {providerLogo ? (
                    <DueRowProviderLogo provider={providerLogo} />
                  ) : (
                    <Icon
                      className={cn(
                        'h-4 w-4',
                        visual === 'paid'
                          ? 'text-status-income'
                          : visual === 'overdue'
                            ? 'text-destructive'
                            : visual === 'muted'
                              ? 'text-muted-foreground'
                              : isDueSoon
                                ? 'text-status-pending'
                                : 'text-status-info',
                      )}
                      aria-hidden
                    />
                  )}
                </span>

                {/* Phones: name + amount, then caption + action. From sm: one line. */}
                <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-0.5 sm:flex sm:gap-2.5">
                <div className="contents sm:block sm:min-w-0 sm:flex-1">
                  {/*
                    Two lines, never one truncated line: "FONACOT Carmen" vs "FONACOT Jorge".
                    Below sm the "Pagar a" / "Nómina ·" prefix moves out of the name
                    (the Pagar button and the Nómina caption carry it) so the lender reads whole.
                  */}
                  <button
                    type="button"
                    onClick={() => handleOpenManageGroup(group.items)}
                    title={groupTitle}
                    aria-label={groupTitle}
                    className={cn(
                      'col-start-1 row-start-1 block min-w-0 max-w-full text-left font-semibold leading-snug hover:underline -my-3 py-3 sm:my-0 sm:py-0',
                      isCompact ? 'text-xs' : 'text-sm',
                      visual === 'paid' || visual === 'muted'
                        ? 'text-muted-foreground'
                        : 'text-foreground',
                    )}
                  >
                    <span className="line-clamp-2 break-words">
                      <span className="hidden sm:inline">
                        {isPayroll ? 'Nómina · ' : 'Pagar a '}
                      </span>
                      {group.lenderName}
                    </span>
                  </button>
                  <div className="col-start-1 row-start-2 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-caption text-muted-foreground sm:mt-0.5">
                    {isPayroll && !singleCaption ? (
                      <>
                        <span className="sm:hidden">Nómina</span>
                        <span className="text-muted-foreground/30 sm:hidden">·</span>
                      </>
                    ) : null}
                    {group.items.length === 1 && singleCaption ? (
                      <span className="w-full break-words sm:w-auto">{singleCaption}</span>
                    ) : (
                      <span>
                        {groupCountLabel(group.items)}
                      </span>
                    )}
                    <span
                      className={cn(
                        'text-muted-foreground/30',
                        // On phones the date starts its own line.
                        singleCaption && 'hidden sm:inline',
                      )}
                    >
                      ·
                    </span>
                    <span className="whitespace-nowrap">
                      {group.isRange
                        ? `${formatDate(group.dueDate)} – ${formatDate(group.dueDateEnd)}`
                        : formatDate(group.dueDate)}
                    </span>
                    {visual === 'overdue' || visual === 'pending' ? (
                      <DueChip
                        daysLeft={visual === 'overdue' ? -1 : daysLeft}
                        showCountdown={daysLeft <= 7}
                      />
                    ) : null}
                  </div>
                </div>

                <div className="contents sm:flex sm:shrink-0 sm:items-center sm:gap-2">
                  <span className="col-start-2 row-start-1 text-right whitespace-nowrap font-sans text-sm font-bold tabular-nums">
                    {formatCurrency(group.amount)}
                  </span>
                  {canPay ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="col-start-2 row-start-2 h-11 gap-1 justify-self-end sm:h-8"
                      onClick={() =>
                        isPayroll
                          ? handleOpenManageGroup(group.items)
                          : handleOpenPay(group)
                      }
                      disabled={isPayLoading || paySubmitting}
                      aria-label={
                        isPayroll
                          ? `Pagar nómina de ${group.lenderName}`
                          : `Pagar a ${group.lenderName}`
                      }
                    >
                      {isPayLoading ? null : (
                        <ArrowRight className="h-3 w-3" aria-hidden />
                      )}
                      {isPayLoading ? 'Cargando…' : 'Pagar'}
                    </Button>
                  ) : scheduledItems.length > 0 ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="col-start-2 row-start-2 h-11 gap-1 justify-self-end sm:h-8"
                      onClick={() => handleOpenManage(scheduledItems)}
                      aria-label={
                        scheduledItems.length > 1
                          ? `Gestionar ${group.lenderName}`
                          : `Gestionar ${firstScheduled.loanName}`
                      }
                    >
                      <ArrowRight className="h-3 w-3" aria-hidden />
                      Gestionar
                    </Button>
                  ) : null}
                </div>
                </div>
              </div>

              {group.items.length > 1 ? (
                <ul className="mt-2 space-y-1.5 border-t border-border/60 pt-2 dark:border-white/[0.06] sm:pl-[2.875rem]">
                  {group.items.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-2 text-sm text-muted-foreground"
                    >
                      <button
                        type="button"
                        onClick={() => handleOpenManage(item)}
                        title={item.loanName}
                        className="min-w-0 flex-1 text-left leading-snug hover:underline"
                      >
                        <span className="line-clamp-2 break-words">
                          {item.loanName}
                        </span>
                        {installmentCaption(item) ? (
                          <span className="mt-0.5 block break-words text-caption text-muted-foreground/80">
                            {installmentCaption(item)}
                          </span>
                        ) : null}
                      </button>
                      <span className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-2">
                        <span className="whitespace-nowrap font-sans tabular-nums">
                          {formatCurrency(item.amount)}
                        </span>
                        {item.status === 'SCHEDULED' ? (
                          <Button
                            type="button"
                            variant="outline"
                            className="h-11 rounded-full px-3.5 text-xs font-semibold shadow-none sm:h-9"
                            onClick={() => handleOpenManage(item)}
                            aria-label={`Gestionar ${item.loanName}`}
                          >
                            Gestionar
                          </Button>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
      <LoanPaymentManageOverlay
        open={manageOpen}
        onOpenChange={setManageOpen}
        items={managingItems}
        onSuccess={onUpdated}
      />
      {payDialogMounted ? <LenderPayDialog
        open={payOpen}
        onOpenChange={(open) => {
          setPayOpen(open);
          if (!open) setPayError(null);
        }}
        lender={payingLender}
        fundingWalletOptions={fundingWallets}
        submitting={paySubmitting}
        error={payError}
        onConfirm={handlePayLender}
      /> : null}
    </div>
  );
}
