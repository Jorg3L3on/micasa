import type { TransferWallet } from '@/components/transfers/house-transfer-copy';
import { isGoalWalletType, isTransferableWalletType } from '@/domain/payment-method';
import { getPaymentMethodOptions } from '@/lib/api/wallets';
import type { PaymentMethodOption } from '@/types/catalog';

/** Active cash and debit wallets, the ones a transfer can use. */
export const loadFundingWallets = async (type: 'user' | 'house', id: number) =>
  (await getPaymentMethodOptions({ type, id })).filter(
    (wallet) => isTransferableWalletType(wallet.type) && !isGoalWalletType(wallet.type),
  );

export const toSelectable = (wallet: PaymentMethodOption) => ({
  id: wallet.id,
  name: wallet.name,
  isCard: false,
  providerIconKey: wallet.provider_icon_key ?? null,
  balance: wallet.amount,
});

export const toTransferWallet = (
  options: PaymentMethodOption[],
  id: number | null,
): TransferWallet | null => {
  const wallet = options.find((option) => option.id === id);
  return wallet
    ? { walletId: wallet.id, walletName: wallet.name, balance: wallet.amount ?? 0 }
    : null;
};
