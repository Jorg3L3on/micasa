import { Suspense } from 'react';
import { CollectionTableSkeleton } from '@/components/loading/page-skeletons';
import TransactionsDataTable from '@/components/TransactionsDataTable';
import {
  ContentEnter,
  SkeletonExit,
} from '@/components/view-transition/SuspenseReveal';
import { loadTransactionsFirstPage } from '@/lib/finance/transactions-page.service';
import { getOwnerContextFromPageSearchParams } from '@/lib/server/get-owner-context';
import {
  transactionsPageQuerySchema,
  transactionsScopeSchema,
  type TransactionsScope,
} from '@/schemas/transactions-page.schema';
import type { TransactionsLoad } from '@/types/transactions-page';

type TransactionSearchParams = Record<string, string | string[] | undefined>;

const FILTER_KEYS = ['month', 'year', 'period', 'type'] as const;

/** One bad value in the URL drops that filter, not the whole list. */
const readFilters = (
  searchParams: TransactionSearchParams,
): Pick<TransactionsScope, (typeof FILTER_KEYS)[number]> =>
  Object.assign(
    {},
    ...FILTER_KEYS.map((key) => {
      const parsed = transactionsScopeSchema.safeParse({ [key]: searchParams[key] });
      const value = parsed.success ? parsed.data[key] : undefined;
      if (key === 'month' && !(Number(value) >= 1 && Number(value) <= 12)) return {};
      if (key === 'year' && !(Number(value) >= 1000)) return {};
      return { [key]: value };
    }),
  );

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
    filterQuery: toQuery(readFilters(searchParams)),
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
