import { isCreditOrStoreCardWalletType } from '@/domain/payment-method';

/** Detail page of a wallet: cards have their own, with the statement and the debt. */
export const walletDetailHref = (
  wallet: { id: number; type: string },
  ownerQueryString: string,
): string =>
  isCreditOrStoreCardWalletType(wallet.type)
    ? `/credit-cards/${wallet.id}${ownerQueryString}`
    : `/wallets/${wallet.id}${ownerQueryString}`;
