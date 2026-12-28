import { isCreditOrStoreCardWalletType } from '@/domain/payment-method';
import { formatCurrency } from '@/lib/utils';

/**
 * Amount beside a wallet in a picker. A card stores its debt, so it says "Debes"
 * instead of showing it like money to spend.
 */
export const walletOptionAmount = (wallet: { type?: string | null; amount?: number | null }): string => {
  const amount = Number(wallet.amount ?? 0);
  if (!isCreditOrStoreCardWalletType(wallet.type)) return formatCurrency(amount);
  if (amount === 0) return 'Sin deuda';
  return amount > 0 ? `Debes ${formatCurrency(amount)}` : `A favor ${formatCurrency(-amount)}`;
};
