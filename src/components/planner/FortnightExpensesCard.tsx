'use client';

import { useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { Receipt } from 'lucide-react';
import EmptyState from '@/components/EmptyState';
import ExpenseTable from '@/components/ExpenseTable';
import { GlassCard } from '@/components/glass/GlassCard';
import { filterFortnightExpenseTabRows } from '@/lib/finance/fortnight-expense-tab';
import {
  DEFAULT_PLANNER_LIST_SORT,
  sortExpenseListRows,
} from '@/lib/finance/planner-list-sort';
import type { TransactionRow, WalletListItem } from '@/types/catalog';
import { formatCurrency } from '@/lib/utils';

type FortnightExpensesCardProps = {
  transactions: TransactionRow[];
  wallets: WalletListItem[];
  year: number;
  month: number;
  period: 'FIRST' | 'SECOND';
};

/** The quincena page's list: the same card and rows as Panel. */
export const FortnightExpensesCard = ({
  transactions,
  wallets,
  year,
  month,
  period,
}: FortnightExpensesCardProps) => {
  const router = useRouter();
  const { mode, dir } = DEFAULT_PLANNER_LIST_SORT;
  const rows = useMemo(
    () =>
      sortExpenseListRows(filterFortnightExpenseTabRows(transactions), mode, dir, {
        year,
        month,
        period,
      }),
    [transactions, mode, dir, year, month, period],
  );
  const unpaid = rows.filter((row) => !row.is_paid);
  const unpaidTotal = unpaid.reduce((total, row) => total + Number(row.amount), 0);

  return (
    <GlassCard
      icon={Receipt}
      title="Gastos de la quincena"
      subtitle={`${unpaid.length} ${unpaid.length === 1 ? 'pendiente' : 'pendientes'} · ${formatCurrency(unpaidTotal)} por pagar`}
    >
      {rows.length > 0 ? (
        <ExpenseTable
          expenses={rows}
          cashFlowRows={transactions}
          // The totals above come from the server.
          onExpenseUpdate={() => router.refresh()}
          year={year}
          month={month}
          period={period}
          wallets={wallets}
          sortMode={mode}
          sortDir={dir}
          variant="list"
          foldPaid
          pinTotalsToBottom
        />
      ) : (
        <EmptyState icon={Receipt} message="Sin gastos en esta quincena" className="py-8" />
      )}
    </GlassCard>
  );
};
