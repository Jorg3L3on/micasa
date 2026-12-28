import type { TransactionRow } from '@/types/catalog';

/** Rows per server answer: five table pages, so most "next" taps need no request. */
export const TRANSACTIONS_CHUNK_SIZE = 50;

/**
 * A first answer with this many rows or fewer is sent whole, so search, filters
 * and sorting stay instant in memory. Longer histories start with one chunk.
 */
export const TRANSACTIONS_WHOLE_MAX = 500;

export type TransactionsPageRow = Pick<
  TransactionRow,
  'id' | 'date' | 'description' | 'category' | 'categoryIcon' | 'paymentMethod'
> & {
  amount: number;
  type: 'income' | 'expense';
  /** Deleting this expense gives its amount back to its wallet. */
  movesWallet: boolean;
  /** Set on both halves of a member-to-house transfer: they are corrected and undone together. */
  transferId: number | null;
};

export type TransactionsPage = {
  rows: TransactionsPageRow[];
  /** Rows that match the filters, across the whole history. */
  total: number;
};

export type TransactionFilterOptions = {
  categories: { name: string; icon: string | null }[];
  paymentMethods: string[];
};

export type TransactionsFirstPage = TransactionsPage & TransactionFilterOptions;

/** What the server page hands to the table. A new object on every server render. */
export type TransactionsLoad = {
  ownerQuery: string;
  filterQuery: string;
  /** Null when the server could not read the history. Never means "empty". */
  first: TransactionsFirstPage | null;
};
