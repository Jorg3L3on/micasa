'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { HandCoins } from 'lucide-react';
import { GlassCard } from '@/components/glass/GlassCard';
import { StatusChip } from '@/components/glass/StatusChip';
import { Money } from '@/components/money';
import { useFinanceContext } from '@/context/finance-context';
import { buildOwnerQuery } from '@/lib/api/client-fetch';
import { listLoans } from '@/lib/api/loans';
import { formatDate } from '@/lib/utils';
import {
  getLoanPaymentSourceLabel,
  getLoanWalletRelationships,
} from '@/lib/finance/loan-wallet-relationships';
import type { LoanListItem } from '@/types/loans';

type LinkedLoansCardProps = {
  walletId: number;
};

export default function LinkedLoansCard({ walletId }: LinkedLoansCardProps) {
  const { context } = useFinanceContext();
  const [loans, setLoans] = useState<LoanListItem[]>([]);

  const ownerQueryString = useMemo(() => {
    const q = buildOwnerQuery(context);
    const s = q.toString();
    return s ? `?${s}` : '';
  }, [context]);

  const loanHref = (loan: LoanListItem) =>
    `/loans${
      ownerQueryString
        ? `${ownerQueryString}&loanId=${loan.id}`
        : `?loanId=${loan.id}`
    }`;

  useEffect(() => {
    if (context.id === 0) return;
    let cancelled = false;
    listLoans(context)
      .then((items) => {
        if (cancelled) return;
        setLoans(
          items.filter(
            (loan) =>
              loan.linkedWalletId === walletId ||
              loan.sourceWalletId === walletId,
          ),
        );
      })
      .catch(() => {
        if (!cancelled) setLoans([]);
      });
    return () => {
      cancelled = true;
    };
  }, [context, walletId]);

  if (loans.length === 0) return null;

  return (
    <GlassCard
      icon={HandCoins}
      title="Préstamos relacionados"
      subtitle="Se pagan con esta billetera o solo la tienen como referencia."
      actions={<StatusChip tone="neutral">{loans.length}</StatusChip>}
    >
      <ul className="divide-y divide-border/40">
        {loans.map((loan) => {
          const relationships = getLoanWalletRelationships(loan, walletId);
          const paysFromHere = loan.sourceWalletId === walletId;

          return (
            <li key={loan.id}>
              <Link
                href={loanHref(loan)}
                className="flex min-h-11 items-start justify-between gap-3 rounded-lg px-1 py-3 transition-colors hover:bg-black/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 dark:hover:bg-white/[0.05]"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-foreground">
                    {loan.name}
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {loan.lender}
                    {loan.nextPayment
                      ? ` · Próximo ${formatDate(loan.nextPayment.dueDate)}`
                      : ''}
                    {paysFromHere ? '' : ` · ${getLoanPaymentSourceLabel(loan)}`}
                  </span>
                  <span className="mt-2 flex flex-wrap gap-1.5 empty:hidden">
                    {loan.overduePayment ? (
                      <StatusChip tone="overdue">
                        {`Vencido ${formatDate(loan.overduePayment.dueDate)}`}
                      </StatusChip>
                    ) : null}
                    {relationships.map((relationship) => (
                      <StatusChip key={relationship.role} tone="neutral">
                        {relationship.label}
                      </StatusChip>
                    ))}
                  </span>
                  <span className="mt-1.5 block text-caption leading-snug text-muted-foreground">
                    {relationships
                      .map((relationship) => relationship.description)
                      .join(' ')}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <Money value={loan.remainingAmount} size="row" tone="neutral" />
                  <span className="mt-0.5 block text-caption text-muted-foreground">
                    Falta pagar
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </GlassCard>
  );
}
