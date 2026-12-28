'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { DATA_TABLE_PAGE_SIZE } from '@/components/ui/data-table';
import { clientFetchFromApi } from '@/lib/api/client-fetch';
import {
  TRANSACTIONS_CHUNK_SIZE,
  type TransactionsFirstPage,
  type TransactionsLoad,
  type TransactionsPage,
} from '@/types/transactions-page';

const SEARCH_DEBOUNCE_MS = 250;
/** Reads only, so giving up and offering a retry is always safe. */
const REQUEST_TIMEOUT_MS = 20_000;
const PAGES_PER_CHUNK = TRANSACTIONS_CHUNK_SIZE / DATA_TABLE_PAGE_SIZE;
/** Ask for the next chunk this many pages before the loaded rows run out. */
const PREFETCH_PAGES_LEFT = 3;

/** Filters and sorting that live in the table, not in the URL. */
export type TransactionsView = {
  search: string;
  category: string | null;
  paymentMethod: string | null;
  sort: { id: string; desc: boolean } | null;
};

const viewToQuery = (view: TransactionsView): string => {
  const params = new URLSearchParams();
  if (view.search) params.set('q', view.search);
  if (view.category) params.set('category', view.category);
  if (view.paymentMethod) params.set('paymentMethod', view.paymentMethod);
  // Newest first is the default order: no need to ask for it again.
  if (view.sort && !(view.sort.id === 'date' && view.sort.desc)) {
    params.set('sort', view.sort.id);
    params.set('dir', view.sort.desc ? 'desc' : 'asc');
  }
  return params.toString();
};

const chunkKey = (viewQuery: string, chunkIndex: number) =>
  `${viewQuery}#${chunkIndex}`;

const fetchPage = <T extends TransactionsPage>(
  load: TransactionsLoad,
  viewQuery: string,
  extra: Record<string, string>,
): Promise<T> => {
  const query = [
    load.ownerQuery,
    load.filterQuery,
    viewQuery,
    new URLSearchParams(extra).toString(),
  ]
    .filter(Boolean)
    .join('&');
  return clientFetchFromApi<T>(`/api/transactions/page?${query}`, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
};

/**
 * One snapshot of the history. A server render or a refresh starts a new one.
 * `requests` also identifies it: an answer that finds another map is stale.
 */
type Dataset = {
  load: TransactionsLoad;
  first: TransactionsFirstPage | null;
  chunks: Record<string, TransactionsPage>;
  requests: Map<string, Promise<TransactionsPage>>;
  failedKey: string | null;
};

const createDataset = (
  load: TransactionsLoad,
  first = load.first,
): Dataset => ({
  load,
  first,
  chunks: first ? { [chunkKey('', 0)]: first } : {},
  requests: new Map(),
  failedKey: null,
});

/** A different total means the history changed: drop the older chunks of that view. */
const addChunk = (
  chunks: Record<string, TransactionsPage>,
  viewQuery: string,
  chunkIndex: number,
  chunk: TransactionsPage,
): Record<string, TransactionsPage> => ({
  ...Object.fromEntries(
    Object.entries(chunks).filter(
      ([key, { total }]) =>
        !key.startsWith(`${viewQuery}#`) || total === chunk.total,
    ),
  ),
  [chunkKey(viewQuery, chunkIndex)]: chunk,
});

type Shown = {
  ownerQuery: string;
  viewQuery: string;
  pageIndex: number;
  total: number;
  rows: TransactionsPage['rows'];
};

/**
 * Pages of the /transactions history. When the first answer already holds every
 * row (`complete`), nothing else is requested and the table works in memory.
 */
export function useTransactionPages(
  latestLoad: TransactionsLoad,
  view: TransactionsView,
) {
  const [dataset, setDataset] = useState(() => createDataset(latestLoad));
  if (dataset.load !== latestLoad) setDataset(createDataset(latestLoad));

  // Only `dataset.load` below: its owner always matches the rows next to it.
  const { load, first, requests } = dataset;
  const complete = first != null && first.total <= first.rows.length;

  const search = view.search.trim().toLowerCase();
  const [debouncedSearch, setDebouncedSearch] = useState(search);
  useEffect(() => {
    const timer = setTimeout(
      () => setDebouncedSearch(search),
      SEARCH_DEBOUNCE_MS,
    );
    return () => clearTimeout(timer);
  }, [search]);
  // Clearing the search goes back to rows that are already here: no wait.
  const activeSearch = search === '' ? '' : debouncedSearch;
  const viewQuery = viewToQuery({ ...view, search: activeSearch });

  const [position, setPosition] = useState({ requests, viewQuery, pageIndex: 0 });
  const samePosition =
    position.requests === requests && position.viewQuery === viewQuery;
  // New rows or another view start at page 1, also when going back to an old view.
  if (!samePosition) setPosition({ requests, viewQuery, pageIndex: 0 });
  const pageIndex = samePosition ? position.pageIndex : 0;
  const chunkIndex = Math.floor(pageIndex / PAGES_PER_CHUNK);
  const key = chunkKey(viewQuery, chunkIndex);
  const chunk = dataset.chunks[key];
  const failed = first == null || (!chunk && dataset.failedKey === key);

  // Rows were deleted since the last answer: step back to the last page there is.
  const lastPage = chunk
    ? Math.max(0, Math.ceil(chunk.total / DATA_TABLE_PAGE_SIZE) - 1)
    : pageIndex;
  if (pageIndex > lastPage) setPosition({ ...position, pageIndex: lastPage });

  const current = useMemo<Shown | null>(() => {
    if (!chunk) return null;
    const start = (pageIndex % PAGES_PER_CHUNK) * DATA_TABLE_PAGE_SIZE;
    return {
      ownerQuery: load.ownerQuery,
      viewQuery,
      pageIndex,
      total: chunk.total,
      rows: chunk.rows.slice(start, start + DATA_TABLE_PAGE_SIZE),
    };
  }, [chunk, load.ownerQuery, pageIndex, viewQuery]);
  // A whole history is filtered by the table, so these rows were not on screen:
  // if it then grows too long, a filter must not bring them back while it loads.
  const paged = complete ? null : current;
  const [previous, setPrevious] = useState(paged);
  if (paged && paged !== previous) setPrevious(paged);

  let shown = current;
  if (!current && failed) {
    const total = previous?.viewQuery === viewQuery ? previous.total : 0;
    shown = { ownerQuery: load.ownerQuery, viewQuery, pageIndex, total, rows: [] };
  } else if (!current && previous?.ownerQuery === load.ownerQuery) {
    // Previous rows stay visible while the next ones load, never across owners.
    shown = previous;
  }

  // Counted from the page asked for, not the one on screen: quick taps while a
  // page loads all count, as they did when every row was in memory.
  const shownPageIndex = shown?.pageIndex ?? 0;
  const maxPage =
    shown?.viewQuery === viewQuery
      ? Math.max(0, Math.ceil(shown.total / DATA_TABLE_PAGE_SIZE) - 1)
      : Infinity;
  const goToPage = (next: number) =>
    setPosition((now) => ({
      ...now,
      pageIndex: Math.min(
        maxPage,
        Math.max(0, now.pageIndex + next - shownPageIndex),
      ),
    }));

  const requestChunk = useCallback(
    (index: number): Promise<TransactionsPage> => {
      const requestKey = chunkKey(viewQuery, index);
      const running = requests.get(requestKey);
      if (running) return running;
      const request = fetchPage<TransactionsPage>(load, viewQuery, {
        offset: String(index * TRANSACTIONS_CHUNK_SIZE),
      })
        .then((answer) => {
          setDataset((now) =>
            now.requests === requests
              ? { ...now, chunks: addChunk(now.chunks, viewQuery, index, answer) }
              : now,
          );
          return answer;
        })
        .finally(() => requests.delete(requestKey));
      requests.set(requestKey, request);
      return request;
    },
    [load, requests, viewQuery],
  );

  const missing = !complete && !failed && !chunk;
  useEffect(() => {
    if (!missing) return;
    requestChunk(chunkIndex).catch((error: unknown) => {
      console.error('Error loading transactions page:', error);
      setDataset((now) =>
        now.requests === requests ? { ...now, failedKey: key } : now,
      );
    });
  }, [chunkIndex, key, missing, requestChunk, requests]);

  const nextChunkIndex = chunkIndex + 1;
  const prefetchNext =
    !complete &&
    chunk != null &&
    pageIndex % PAGES_PER_CHUNK >= PAGES_PER_CHUNK - PREFETCH_PAGES_LEFT &&
    nextChunkIndex * TRANSACTIONS_CHUNK_SIZE < chunk.total &&
    !dataset.chunks[chunkKey(viewQuery, nextChunkIndex)];
  useEffect(() => {
    // A failed prefetch is silent: the page asks again if the user gets there.
    if (prefetchNext) requestChunk(nextChunkIndex).catch(() => {});
  }, [nextChunkIndex, prefetchNext, requestChunk]);

  const reload = useCallback(async () => {
    const [nextFirst, nextView] = await Promise.all([
      fetchPage<TransactionsFirstPage>(load, '', { options: '1' }),
      viewQuery && !complete ? fetchPage<TransactionsPage>(load, viewQuery, {}) : null,
    ]);
    setDataset((now) => {
      // A newer server render or refresh won: its rows are at least as fresh.
      if (now.requests !== requests) return now;
      const next = createDataset(load, nextFirst);
      return nextView
        ? { ...next, chunks: addChunk(next.chunks, viewQuery, 0, nextView) }
        : next;
    });
  }, [complete, load, requests, viewQuery]);

  const [reloading, setReloading] = useState(false);
  const retry = useCallback(() => {
    if (first) {
      setDataset((now) => ({ ...now, failedKey: null }));
      return;
    }
    setReloading(true);
    reload()
      .catch((error: unknown) =>
        console.error('Error reloading transactions:', error),
      )
      .finally(() => setReloading(false));
  }, [first, reload]);

  return {
    complete,
    first,
    rows: shown?.rows ?? [],
    total: shown?.total ?? 0,
    pageIndex: shown?.pageIndex ?? 0,
    loading: missing || (!complete && !failed && search !== activeSearch),
    failed,
    retrying: reloading,
    goToPage,
    reload,
    retry,
  };
}
