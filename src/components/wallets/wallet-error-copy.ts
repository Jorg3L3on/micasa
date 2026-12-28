import { isBrowserNetworkError, NETWORK_ERROR_MESSAGE } from '@/lib/user-facing-error';

/** Texts that did not come from our API (a proxy, the platform) can be in English. */
const ENGLISH_ERROR =
  /^(failed|valid|validation|invalid|wallet|cannot|internal|unauthorized|forbidden|not found|api|request)\b/i;

/** Message to show when a wallet, goal or transfer write fails. */
export const walletErrorMessage = (error: unknown, fallback: string): string => {
  if (isBrowserNetworkError(error)) return NETWORK_ERROR_MESSAGE;
  const status = (error as { status?: number } | null)?.status;
  if (status != null && status >= 500) return fallback;
  const message = error instanceof Error ? error.message.trim() : '';
  return message && !ENGLISH_ERROR.test(message) ? message : fallback;
};
