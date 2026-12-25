import { Suspense } from 'react';
import { CollectionTableSkeleton } from '@/components/loading/page-skeletons';
import TransactionsDataTable from '@/components/TransactionsDataTable';
import {
  ContentEnter,
  SkeletonExit,
} from '@/components/view-transition/SuspenseReveal';
import { loadTransactionsFirstPage } from '@/lib/finance/transactions-page.service';
import { getOwnerContextFromPageSearchParams } from '@/lib/server/get-owner-context';
import { transactionsPageQuerySchema } from '@/schemas/transactions-page.schema';
import type { TransactionsLoad } from '@/types/transactions-page';

type TransactionSearchParams = Record<string, string | string[] | undefined>;

const FILTER_KEYS = ['month', 'year', 'period', 'type'] as const;

const toQuery = (values: Record<string, unknown>): string => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value) params.set(key, String(value));
  }
  return params.toString();
};

async function loadTransactions(
  searchParams: TransactionSearchParams,
): Promise<TransactionsLoad> {
  const { ownerType, ownerId } = searchParams;
  // Without a complete owner in the URL the session user is the owner.
  const owner = ownerType && ownerId ? { ownerType, ownerId } : {};
  const load = {
    ownerQuery: toQuery(owner),
    filterQuery: toQuery(
      Object.fromEntries(FILTER_KEYS.map((key) => [key, searchParams[key]])),
    ),
  };
  try {
    const context = await getOwnerContextFromPageSearchParams(owner);
    if ('error' in context) {
      throw new Error(`Owner context rejected (HTTP ${context.error.status})`);
    }
    const query = transactionsPageQuerySchema.parse(
      Object.fromEntries(new URLSearchParams(load.filterQuery)),
    );
    return {
      ...load,
      first: await loadTransactionsFirstPage(context.ownerFilter, query),
    };
  } catch (error) {
    console.error('Error loading transactions:', error);
    return { ...load, first: null };
  }
}

function TransactionsLoadingSkeleton() {
  return (
    <SkeletonExit>
      <CollectionTableSkeleton />
    </SkeletonExit>
  );
}

async function TransactionsContent({
  searchParams,
}: {
  searchParams: Promise<TransactionSearchParams>;
}) {
  const load = await loadTransactions(await searchParams);
  return (
    <ContentEnter>
      <TransactionsDataTable load={load} />
    </ContentEnter>
  );
}

export default async function TransactionsPage({
  searchParams,
}: {
  searchParams: Promise<TransactionSearchParams>;
}) {
  return (
    <Suspense fallback={<TransactionsLoadingSkeleton />}>
      <TransactionsContent searchParams={searchParams} />
    </Suspense>
  );
}
