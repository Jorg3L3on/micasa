import { clientFetchFromApi } from '@/lib/api/client-fetch';
import { getDataVersion, isReusable } from '@/lib/api/data-version';
import type { FinanceContextType } from '@/types/finance-context';
import type {
  WalletMovement,
  WalletMovementsResponse,
} from '@/types/wallet-movements';

export const RECENT_MOVEMENTS_LIMIT = 3;

type CacheEntry = { at: number; movements: WalletMovement[] };
const cache = new Map<string, CacheEntry>();

/**
 * Cache key: owner, wallet, its balance and the data version. A balance change
 * or any write makes a new key, so the list refreshes by itself.
 */
export const recentMovementsKey = (
  context: Pick<FinanceContextType, 'type' | 'id'>,
  walletId: number,
  balance: number,
): string => `${context.type}:${context.id}:${walletId}:${balance}:${version}:${getDataVersion()}`;

let version = 0;

/** Drop every cached list (call after any save that may add a movement). */
export const invalidateRecentMovements = (): void => {
  cache.clear();
  version += 1;
};

export const recentMovementsVersion = (): number => version;

export const getCachedRecentMovements = (
  key: string,
  now: number = Date.now(),
): WalletMovement[] | null => {
  const hit = cache.get(key);
  if (!hit) return null;
  if (!isReusable(hit.at, now)) {
    cache.delete(key);
    return null;
  }
  return hit.movements;
};

export const fetchRecentMovements = async (
  key: string,
  walletId: number,
  context: FinanceContextType,
  limit: number = RECENT_MOVEMENTS_LIMIT,
): Promise<WalletMovement[]> => {
  const at = Date.now();
  const response = await clientFetchFromApi<WalletMovementsResponse>(
    `/api/wallets/${walletId}/movements?latest=${limit}`,
    undefined,
    context,
  );
  const movements = response.movements.slice(0, limit);
  cache.set(key, { at, movements });
  return movements;
};
