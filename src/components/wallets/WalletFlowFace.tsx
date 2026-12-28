'use client';

import { useMemo } from 'react';
import type { MotionValue } from 'framer-motion';
import { BookmarkIcon } from 'lucide-react';
import {
  type PaymentMethodType,
  PAYMENT_METHOD_LABELS,
  isCreditOrStoreCardWalletType,
} from '@/domain/payment-method';
import {
  getProviderBrandColor,
  getProviderCardStyle,
  getWalletBrandCssVars,
} from '@/lib/provider-card-style';
import { effectiveCreditLimit } from '@/lib/ui/wallet-cover-flow';
import { cn, formatCurrency } from '@/lib/utils';
import type { WalletListItem } from '@/types/catalog';
import { Badge } from '@/components/ui/badge';
import { WalletFaceArt } from '@/components/wallets/WalletFaceArt';
import { WalletFaceIcon } from '@/components/wallets/WalletFaceIcon';

type WalletFlowFaceProps = {
  wallet: WalletListItem;
  className?: string;
  /** Horizontal drift (px) of the face art inside the frame. */
  drift?: MotionValue<number>;
  /** Fade the face art in on mount (see `WalletFaceArt`). */
  artEntrance?: boolean;
};

/** Card art used by the Billeteras cover flow: provider surface, icon, name, amount. */
export const WalletFlowFace = ({
  wallet,
  className,
  drift,
  artEntrance,
}: WalletFlowFaceProps) => {
  const isCard = isCreditOrStoreCardWalletType(wallet.type);
  const amount = Number(wallet.amount) || 0;
  const limit = isCard ? effectiveCreditLimit(wallet) : null;
  const hasLimit = limit != null && limit > 0;
  const available = hasLimit
    ? limit - amount - (Number(wallet.loan_outstanding) || 0)
    : null;
  const utilizationPct = hasLimit
    ? Math.round(Math.min(100, Math.max(0, (amount / limit) * 100)))
    : null;
  const hasAlert = isCard ? limit != null && limit > 0 && amount > limit : amount < 0;

  const style = useMemo(() => {
    const brand =
      getProviderBrandColor(wallet.provider_icon_key, wallet.type) ?? '#6366f1';
    return {
      ...getProviderCardStyle(wallet.provider_icon_key, wallet.type, 'wow'),
      ...getWalletBrandCssVars(brand),
    };
  }, [wallet.provider_icon_key, wallet.type]);

  return (
    <div
      className={cn(
        'relative flex aspect-[1.586] w-full flex-col overflow-hidden rounded-face border border-white/15 text-white shadow-face [container-type:inline-size]',
        hasAlert && 'ring-2 ring-inset ring-status-overdue/70',
        !wallet.active && 'opacity-80',
        className,
      )}
      style={style}
    >
      <WalletFaceArt drift={drift} entrance={artEntrance} />
      {/* Padding and density follow the face's own width: four faces share a desktop row. */}
      <div className="relative flex min-h-0 flex-1 flex-col justify-between gap-1 p-4 @min-[22rem]:gap-2 @min-[22rem]:p-5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <WalletFaceIcon providerIconKey={wallet.provider_icon_key} type={wallet.type} />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold leading-tight opacity-95">
                {wallet.name}
              </p>
              <p className="eyebrow opacity-60">
                {isCard && wallet.cutoff_day != null && wallet.due_day != null
                  ? `Corte ${wallet.cutoff_day} · Pago ${wallet.due_day}`
                  : PAYMENT_METHOD_LABELS[wallet.type as PaymentMethodType]}
              </p>
            </div>
          </div>
          {!wallet.active ? (
            <Badge
              variant="outline"
              className="h-6 shrink-0 gap-0.5 border-white/30 bg-black/20 px-1.5 text-caption text-white"
            >
              <BookmarkIcon className="h-2.5 w-2.5" aria-hidden />
            Inactiva
            </Badge>
          ) : null}
        </div>
        {isCard ? (
          <div className="space-y-1 @min-[22rem]:space-y-2">
            <div>
              <p className="eyebrow opacity-70">Deuda total</p>
              <p className="font-sans text-[clamp(1.375rem,8cqw,2.25rem)] font-bold tabular-nums leading-tight @min-[22rem]:leading-snug tracking-tight">
                {formatCurrency(amount)}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs opacity-90">
              <div>
                <p className="eyebrow opacity-70">Disponible</p>
                <p className="font-sans text-sm font-semibold tabular-nums leading-snug">
                  {available == null ? 'Sin línea' : formatCurrency(available)}
                </p>
              </div>
              {limit != null && limit > 0 ? (
                <div className="text-right">
                  <p className="eyebrow opacity-70">Límite</p>
                  <p className="font-sans text-sm font-semibold tabular-nums leading-snug">
                    {formatCurrency(limit)}
                  </p>
                </div>
              ) : null}
            </div>
            {utilizationPct != null ? (
              <div className="grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1 text-caption leading-snug">
                <span className="opacity-70 @max-[22rem]:sr-only">Utilización</span>
                <span className="text-right font-sans tabular-nums opacity-70 @max-[22rem]:order-last">
                  {utilizationPct}%
                </span>
                <div className="h-1.5 w-full @min-[22rem]:col-span-2 overflow-hidden rounded-full bg-white/20">
                  <div
                    className="h-full rounded-full bg-white/85"
                    style={{ width: `${Math.min(utilizationPct, 100)}%` }}
                  />
                </div>
              </div>
            ) : null}
          </div>
        ) : (
          <div>
            <p className="eyebrow opacity-70">Saldo disponible</p>
            <p className="font-sans text-[clamp(1.5rem,8cqw,2.25rem)] font-bold tabular-nums leading-snug tracking-tight">
              {formatCurrency(amount)}
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
