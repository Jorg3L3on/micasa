'use client';

import {
  ArrowLeftRight,
  Banknote,
  Diff,
  ShoppingCart,
  SlidersHorizontal,
} from 'lucide-react';
import {
  isCreditOrStoreCardWalletType,
} from '@/domain/payment-method';
import { WalletRecentMovements } from '@/components/wallets/WalletRecentMovements';
import type { WalletListItem } from '@/types/catalog';
import { MONTHLY_LIQUID_PANEL_CLASS } from '@/components/monthly/monthly-panel-shell';
import { cn } from '@/lib/utils';

export type WalletFlowActions = {
  /** Cash and debit: Agregar movimiento (gasto or ingreso). */
  onMovement: (wallet: WalletListItem) => void;
  onTransfer: (wallet: WalletListItem) => void;
  /** Credit and store cards. */
  onPurchase: (wallet: WalletListItem) => void;
  onPay: (wallet: WalletListItem) => void;
  /** Wallet id whose Pagar is waiting on the statement. */
  payPendingId: number | null;
  onAdjustBalance: (wallet: WalletListItem) => void;
};

type WalletFlowDetailsProps = WalletFlowActions & {
  wallet: WalletListItem;
  detailHref: string;
};

/** Quick actions for one wallet; shared by the row under the card and the long-press preview. */
export const walletQuickActions = (
  wallet: WalletListItem,
  {
    onMovement,
    onTransfer,
    onPurchase,
    onPay,
    payPendingId,
    onAdjustBalance,
  }: WalletFlowActions,
) =>
  isCreditOrStoreCardWalletType(wallet.type)
    ? [
      { key: 'purchase', label: 'Compra', icon: ShoppingCart, onClick: () => onPurchase(wallet), busy: false },
      { key: 'pay', label: 'Pagar', icon: Banknote, onClick: () => onPay(wallet), busy: payPendingId === wallet.id },
      { key: 'adjust', label: 'Ajustar saldo', icon: SlidersHorizontal, onClick: () => onAdjustBalance(wallet), busy: false },
    ]
    : [
      { key: 'movement', label: 'Movimiento', icon: Diff, onClick: () => onMovement(wallet), busy: false },
      { key: 'transfer', label: 'Transferir', icon: ArrowLeftRight, onClick: () => onTransfer(wallet), busy: false },
      { key: 'adjust', label: 'Ajustar saldo', icon: SlidersHorizontal, onClick: () => onAdjustBalance(wallet), busy: false },
    ];

const ACTION_BUTTON_CLASS = cn(
  MONTHLY_LIQUID_PANEL_CLASS,
  'flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 px-1 py-2.5 text-xs font-medium leading-tight text-foreground transition-[transform,opacity] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50 motion-reduce:transition-none',
);

/** Quick actions for the wallet centered in the cover flow. */
export const WalletFlowDetails = ({
  wallet,
  detailHref,
  ...flowActions
}: WalletFlowDetailsProps) => {
  const actions = walletQuickActions(wallet, flowActions);

  return (
    <div className="w-full space-y-5">
      <div
        className="mx-auto grid w-full max-w-md grid-cols-3 gap-2"
        role="group"
        aria-label={`Acciones de ${wallet.name}`}
      >
        {actions.map(({ key, label, icon: Icon, onClick, busy }) => (
          <button
            key={key}
            type="button"
            className={ACTION_BUTTON_CLASS}
            disabled={busy}
            aria-busy={busy || undefined}
            onClick={onClick}
          >
            <Icon className="h-5 w-5" aria-hidden />
            {label}
          </button>
        ))}
      </div>

      <WalletRecentMovements wallet={wallet} detailHref={detailHref} />
    </div>
  );
};
