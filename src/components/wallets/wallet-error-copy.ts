import { isBrowserNetworkError, NETWORK_ERROR_MESSAGE } from '@/lib/user-facing-error';

/** The API answers some wallet errors in English; those never reach the screen. */
const ENGLISH_ERROR =
  /^(failed|valid|validation|invalid|wallet|cannot|internal|unauthorized|forbidden|not found|api|request)\b/i;

/** Message to show when a wallet, goal or transfer write fails. */
export const walletErrorMessage = (error: unknown, fallback: string): string => {
  if (isBrowserNetworkError(error)) return NETWORK_ERROR_MESSAGE;
  const message = error instanceof Error ? error.message.trim() : '';
  if (/already exists/i.test(message)) return 'Ya existe una con ese nombre. Usa otro.';
  return message && !ENGLISH_ERROR.test(message) ? message : fallback;
};
