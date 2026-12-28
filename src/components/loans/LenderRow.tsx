'use client';

import { useId } from 'react';
import { ChevronRight, HandCoins, MoreHorizontal } from 'lucide-react';
import {
  CARD_BUTTON_CLASS,
  CARD_DIVIDER_CLASS,
  FoldChevron,
  Foldable,
  LenderRing,
  MONEY_CLASS,
  ROW_BUTTON_CLASS,
} from '@/components/loans/loan-look';
import {
  contractCountText,
  daysLeftText,
  nextDateText,
  paymentSourceText,
  percentText,
  plural,
  undoPaymentText,
} from '@/components/loans/loan-text';
import {
  MONTHLY_LIQUID_PANEL_CLASS,
  PANEL_INSET_CLASS,
} from '@/components/monthly/monthly-panel-shell';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { formatMonthYear } from '@/lib/calendar-dates';
import { getLoanEndYmd } from '@/lib/finance/loan-list-summary';
import { getScheduledPayments, type LenderGroup } from '@/lib/finance/loans-overview';
import { STATUS_BADGE_CLASS } from '@/lib/status-tone';
import { AURA_TONE_HEX } from '@/lib/ui/aura-palette';
import { getCardGlow, getLenderColor } from '@/lib/ui/lender-color';
import { cn, formatCurrency } from '@/lib/utils';
import type { LoanListItem, LoanStatusValue } from '@/types/loans';

export type LenderRowActions = {
  onOpenLoan: (loan: LoanListItem) => void;
  onPay: (group: LenderGroup) => void;
  onPayoff: (group: LenderGroup) => void;
  onHistory: (group: LenderGroup) => void;
  onUndoLast: (group: LenderGroup) => void;
  onMerge: (group: LenderGroup) => void;
  onSplit: (group: LenderGroup) => void;
};

type LenderRowProps = LenderRowActions & {
  group: LenderGroup;
  status: LoanStatusValue;
  open: boolean;
  onToggle: () => void;
};

const INACTIVE_TEXT: Record<Exclude<LoanStatusValue, 'ACTIVE'>, string> = {
  PAUSED: 'En pausa',
  PAID_OFF: 'Liquidado',
  CANCELLED: 'No cuenta',
};

/** "6 de 12": the installment that follows. */
const progressText = (loan: LoanListItem): string => {
  const next = getScheduledPayments(loan)[0];
  return `${next?.sequence ?? loan.paymentCount} de ${loan.paymentCount}`;
};

const loanEndText = (loan: LoanListItem): string => {
  if (loan.status === 'PAID_OFF') return 'Liquidado';
  const end = getLoanEndYmd(loan);
  return end ? formatMonthYear(end) : '';
};

const MENU_ITEM_CLASS = 'min-h-11 rounded-lg px-3 sm:min-h-9';

const LenderMenu = ({
  group,
  active,
  onPayoff,
  onHistory,
  onUndoLast,
  onMerge,
  onSplit,
}: Omit<LenderRowActions, 'onOpenLoan' | 'onPay'> & {
  group: LenderGroup;
  active: boolean;
}) => {
  const last = group.lender?.recentPayments?.[0];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Más acciones de ${group.name}`}
          className={cn(CARD_BUTTON_CLASS, 'size-11 px-0 md:size-9 md:min-h-9')}
        >
          <MoreHorizontal aria-hidden className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56 rounded-xl p-1.5">
        {active ? (
          <DropdownMenuItem className={MENU_ITEM_CLASS} onSelect={() => onPayoff(group)}>
            Liquidar
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem className={MENU_ITEM_CLASS} onSelect={() => onHistory(group)}>
          Historial
        </DropdownMenuItem>
        {last ? (
          <DropdownMenuItem className={MENU_ITEM_CLASS} onSelect={() => onUndoLast(group)}>
            {undoPaymentText(last)}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="eyebrow px-3 text-muted-foreground">
          Organizar
        </DropdownMenuLabel>
        <DropdownMenuItem className={MENU_ITEM_CLASS} onSelect={() => onMerge(group)}>
          Fusionar con otro
        </DropdownMenuItem>
        {(group.lender?.loans.length ?? 0) > 1 ? (
          <DropdownMenuItem className={MENU_ITEM_CLASS} onSelect={() => onSplit(group)}>
            Separar contratos
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

/** One lender: folded it says how much is left and what comes next. */
export const LenderRow = ({
  group,
  status,
  open,
  onToggle,
  onOpenLoan,
  onPay,
  ...menuActions
}: LenderRowProps) => {
  const panelId = useId();
  const color = getLenderColor(group.name, group.providerIconKey);
  const active = status === 'ACTIVE';
  const late = group.overdueAmount > 0;
  const lateText = `${formatCurrency(group.overdueAmount)} vencidos`;
  const amount = active || group.remaining > 0 ? group.remaining : group.paid;
  const savesMoney = active && group.estimatedSavings > 1;
  const savingsText = `Ahorras cerca de ${formatCurrency(group.estimatedSavings)}`;
  const paidText = `${formatCurrency(group.paid)} de ${formatCurrency(group.total)}`;
  const footText = [
    paymentSourceText(group.loans),
    active && group.settledCount > 0
      ? plural(group.settledCount, 'contrato liquidado', 'contratos liquidados')
      : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const hasLender = group.lender != null;

  return (
    <li
      className={cn(MONTHLY_LIQUID_PANEL_CLASS, 'overflow-hidden')}
      style={
        late
          ? getCardGlow(AURA_TONE_HEX.destructive, open ? 0.8 : 0.6)
          : getCardGlow(color, open ? 1 : 0.6)
      }
    >
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
          className={cn(
            ROW_BUTTON_CLASS,
            'flex min-h-[4.25rem] items-center gap-2.5 rounded-[inherit] px-3 py-2.5 focus-visible:ring-inset md:min-h-[4.5rem] md:gap-3.5 md:px-4 md:py-3',
          )}
        >
          <LenderRing
            name={group.name}
            providerIconKey={group.providerIconKey}
            pct={group.pct}
            color={color}
          />
          <span className="min-w-0 flex-1">
            <span className="text-section block truncate">{group.name}</span>
            <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
              {contractCountText(group.loans.length)}
              {active && group.endYmd ? (
                <span className="max-md:hidden">
                  , termina {formatMonthYear(group.endYmd)}
                </span>
              ) : null}
            </span>
          </span>
          <span className="w-44 shrink-0 max-md:hidden">
            {!active ? (
              <span className="text-xs text-muted-foreground">{INACTIVE_TEXT[status]}</span>
            ) : late ? (
              <span
                className={cn(
                  'inline-flex h-6 items-center gap-1.5 rounded-full px-2 text-xs font-semibold whitespace-nowrap tabular-nums',
                  STATUS_BADGE_CLASS.overdue,
                )}
              >
                <span aria-hidden className="size-1.5 rounded-full bg-current" />
                {lateText}
              </span>
            ) : group.next ? (
              <>
                <span className={cn('block text-sm font-semibold', MONEY_CLASS)}>
                  {formatCurrency(group.next.amount)}
                </span>
                <span className="mt-0.5 block text-xs font-normal text-muted-foreground tabular-nums">
                  {nextDateText(group.next.date, group.next.daysLeft)},{' '}
                  {group.payrollOnly ? 'por nómina' : daysLeftText(group.next.daysLeft)}
                </span>
              </>
            ) : null}
          </span>
          <span className="shrink-0 text-right md:min-w-[7.75rem]">
            <span
              className={cn(
                'block text-lg leading-tight font-bold md:text-xl',
                MONEY_CLASS,
              )}
            >
              {formatCurrency(amount)}
            </span>
            <span
              className={cn(
                'mt-0.5 block text-xs font-normal tabular-nums md:hidden',
                active && late ? 'font-medium text-destructive' : 'text-muted-foreground',
              )}
            >
              {!active
                ? INACTIVE_TEXT[status]
                : late
                  ? lateText
                  : group.next
                    ? `${formatCurrency(group.next.amount)} · ${nextDateText(group.next.date, group.next.daysLeft)}`
                    : null}
            </span>
          </span>
          <FoldChevron open={open} />
        </button>
      </h3>
      <Foldable id={panelId} open={open}>
        <div className="px-3 pt-0.5 pb-3 md:pt-1.5 md:pr-4 md:pb-4 md:pl-[4.75rem]">
          <div className="flex justify-between gap-3 pb-3 text-xs text-muted-foreground tabular-nums md:hidden">
            <span className="font-semibold text-foreground">
              Llevas {percentText(group.pct)}
            </span>
            <span>{paidText}</span>
          </div>

          <ul className="md:hidden">
            {group.loans.map((loan) => (
              <li key={loan.id} className={cn('border-t', CARD_DIVIDER_CLASS)}>
                <button
                  type="button"
                  onClick={() => onOpenLoan(loan)}
                  className={cn(
                    ROW_BUTTON_CLASS,
                    'flex min-h-[3.75rem] items-center gap-2.5 rounded-md py-2.5',
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      PANEL_INSET_CLASS,
                      'grid size-[1.875rem] shrink-0 place-items-center text-muted-foreground',
                    )}
                  >
                    <HandCoins className="size-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{loan.name}</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground tabular-nums">
                      {loan.status === 'PAID_OFF'
                        ? 'Liquidado'
                        : `Cuota ${progressText(loan)} · ${loanEndText(loan)}`}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className={cn('block text-sm font-semibold', MONEY_CLASS)}>
                      {formatCurrency(loan.remainingAmount || loan.paidAmount)}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted-foreground tabular-nums">
                      {formatCurrency(loan.paymentAmount)}
                    </span>
                  </span>
                  <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                </button>
              </li>
            ))}
          </ul>

          <table className="w-full text-sm tabular-nums max-md:hidden">
            <thead>
              <tr className="eyebrow text-left text-muted-foreground">
                <th scope="col" className="w-[34%] pb-2 font-semibold">Contrato</th>
                <th scope="col" className="w-1/5 pb-2 font-semibold">Cuota</th>
                <th scope="col" className="w-[14%] pb-2 font-semibold">Avance</th>
                <th scope="col" className="w-[14%] pb-2 font-semibold">Termina</th>
                <th scope="col" className="pb-2 text-right font-semibold">
                  {status === 'PAID_OFF' ? 'Pagado' : 'Falta'}
                </th>
              </tr>
            </thead>
            <tbody>
              {group.loans.map((loan) => (
                <tr key={loan.id} className={cn('border-t', CARD_DIVIDER_CLASS)}>
                  <th scope="row" className="text-left font-semibold">
                    <button
                      type="button"
                      aria-label={`Ver ${loan.name}`}
                      onClick={() => onOpenLoan(loan)}
                      className={cn(
                        ROW_BUTTON_CLASS,
                        'flex min-h-11 w-auto items-center gap-1.5 rounded-md hover:underline',
                      )}
                    >
                      {loan.name}
                      <ChevronRight
                        aria-hidden
                        className="size-3.5 shrink-0 text-muted-foreground"
                      />
                    </button>
                  </th>
                  <td className={MONEY_CLASS}>{formatCurrency(loan.paymentAmount)}</td>
                  <td>
                    {loan.status === 'PAID_OFF'
                      ? percentText(100)
                      : progressText(loan)}
                  </td>
                  <td>{loanEndText(loan)}</td>
                  <td className={cn('text-right font-semibold', MONEY_CLASS)}>
                    {formatCurrency(loan.remainingAmount || loan.paidAmount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div
            className={cn(
              'border-t pt-3 md:flex md:flex-wrap md:items-center md:justify-between md:gap-3.5 md:pt-3.5',
              CARD_DIVIDER_CLASS,
            )}
          >
            <div className="text-xs leading-normal text-muted-foreground tabular-nums">
              <p className="max-md:hidden">
                <span className="font-semibold text-foreground">
                  Llevas {percentText(group.pct)}
                </span>
                , {paidText}
              </p>
              <p>{footText}</p>
            </div>
            {hasLender ? (
              <>
                {active ? (
                  <button
                    type="button"
                    onClick={() => menuActions.onPayoff(group)}
                    className={cn(
                      PANEL_INSET_CLASS,
                      ROW_BUTTON_CLASS,
                      'mt-3 flex min-h-[3.25rem] items-center gap-2.5 px-3 py-2 md:hidden',
                    )}
                  >
                    <span className="flex-1 text-sm font-medium whitespace-nowrap">
                      Liquidar hoy
                    </span>
                    {savesMoney ? (
                      <span className="text-right text-xs text-status-success tabular-nums">
                        {savingsText}
                      </span>
                    ) : null}
                    <ChevronRight
                      aria-hidden
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                  </button>
                ) : null}
                <div className="mt-2.5 flex gap-2 md:mt-0 md:flex-row-reverse">
                  {active && group.payAmount > 0 ? (
                    <Button
                      type="button"
                      onClick={() => onPay(group)}
                      className="h-11 flex-1 rounded-2xl tabular-nums md:h-9 md:flex-none"
                    >
                      Pagar {formatCurrency(group.payAmount)}
                    </Button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => menuActions.onHistory(group)}
                      className={cn(CARD_BUTTON_CLASS, 'flex-1 md:min-h-9 md:flex-none')}
                    >
                      Ver historial
                    </button>
                  )}
                  {active ? (
                    <button
                      type="button"
                      onClick={() => menuActions.onPayoff(group)}
                      className={cn(CARD_BUTTON_CLASS, 'min-h-9 max-md:hidden')}
                    >
                      Liquidar
                      {savesMoney ? (
                        <span className="ml-0.5 text-xs font-normal text-status-success tabular-nums">
                          {savingsText}
                        </span>
                      ) : null}
                    </button>
                  ) : null}
                  <LenderMenu group={group} active={active} {...menuActions} />
                </div>
              </>
            ) : null}
          </div>
        </div>
      </Foldable>
    </li>
  );
};
