import { Banknote, CreditCard, Landmark } from 'lucide-react';
import { isCreditOrStoreCardWalletType } from '@/domain/payment-method';
import { WalletProviderIcon } from '@/components/wallets/WalletProviderIcon';

const TILE_CLASS =
  'h-8 w-8 shrink-0 rounded-lg border border-white/25 bg-white/15 shadow-sm ring-1 ring-white/10';

type WalletFaceIconProps = {
  providerIconKey?: string | null;
  type: string;
};

/** Icon tile of a wallet face: the provider's mark, or the wallet type when there is none. */
export const WalletFaceIcon = ({ providerIconKey, type }: WalletFaceIconProps) => {
  if (providerIconKey) {
    return (
      <WalletProviderIcon
        providerIconKey={providerIconKey}
        className={TILE_CLASS}
        iconClassName="h-4 w-4"
        showTooltipLabel={false}
      />
    );
  }
  const Icon =
    type === 'CASH' ? Banknote : isCreditOrStoreCardWalletType(type) ? CreditCard : Landmark;
  return (
    <span className={`${TILE_CLASS} flex items-center justify-center`} aria-hidden>
      <Icon className="h-4 w-4" />
    </span>
  );
};
