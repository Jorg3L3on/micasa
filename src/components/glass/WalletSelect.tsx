'use client';

import { useId } from 'react';
import { PANEL_INSET_CLASS } from '@/components/monthly/monthly-panel-shell';
import { useOverlaySelectOpenChange } from '@/components/overlay/responsive-overlay';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { WalletProviderIcon } from '@/components/wallets/WalletProviderIcon';
import { wholeAmount } from '@/lib/money';
import { cn } from '@/lib/utils';

/** What the select needs from a wallet. Savings goals are not wallets to pay with: leave them out. */
export type SelectableWallet = {
  id: number;
  name: string;
  /** Credit or store card. Everything else is cash or debit. */
  isCard: boolean;
  providerIconKey: string | null;
  /** Cash and debit. */
  balance?: number | null;
  /** Cards. */
  available?: number | null;
  cutoffDay?: number | null;
  dueDay?: number | null;
};

export type WalletSelectProps = {
  label: string;
  wallets: readonly SelectableWallet[];
  value: number | null;
  onChange: (id: number) => void;
  /** Repeat the chosen wallet's line under the trigger. */
  showInfo?: boolean;
  /** Price a card has to hold: cards with less disponible say "No alcanza". */
  need?: number;
};

const walletInfo = (w: SelectableWallet) =>
  w.isCard
    ? [
        w.available != null ? `Disponible ${wholeAmount(w.available)}` : null,
        w.cutoffDay ? `corte ${w.cutoffDay}` : 'sin día de corte',
        w.dueDay ? `pago ${w.dueDay}` : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : `Saldo ${wholeAmount(w.balance ?? 0)}`;

/** The one way to pick a wallet: the menu groups cards and cash/debit, each with its line. */
export const WalletSelect = ({
  label,
  wallets,
  value,
  onChange,
  showInfo = true,
  need = 0,
}: WalletSelectProps) => {
  const id = useId();
  const onOpenChange = useOverlaySelectOpenChange();
  const selected = wallets.find((w) => w.id === value) ?? null;
  const groups = [
    { label: 'Tarjetas', items: wallets.filter((w) => w.isCard) },
    { label: 'Efectivo y débito', items: wallets.filter((w) => !w.isCard) },
  ].filter((g) => g.items.length > 0);

  const info = (w: SelectableWallet) => {
    const short = w.isCard && need > 0 && w.available != null && w.available < need;
    return (
      <span className={cn('text-caption', short ? 'text-status-overdue' : 'text-muted-foreground')}>
        {short ? `No alcanza · ${walletInfo(w)}` : walletInfo(w)}
      </span>
    );
  };

  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1.5 block px-1 text-xs font-medium text-muted-foreground">
        {label}
      </label>
      <Select
        value={value != null ? String(value) : ''}
        onValueChange={(v) => {
          if (v) onChange(Number(v));
        }}
        onOpenChange={onOpenChange}
      >
        <SelectTrigger
          id={id}
          className={cn(PANEL_INSET_CLASS, 'w-full min-w-0 px-3 data-[size=default]:h-12 [&>span]:min-w-0')}
        >
          <SelectValue placeholder="Elige una billetera">
            {selected ? (
              <span className="flex min-w-0 items-center gap-2.5">
                <WalletProviderIcon
                  providerIconKey={selected.providerIconKey}
                  className="size-6"
                  showTooltipLabel={false}
                />
                <span className="truncate text-sm font-semibold" title={selected.name}>
                  {selected.name}
                </span>
              </span>
            ) : null}
          </SelectValue>
        </SelectTrigger>
        <SelectContent
          position="popper"
          className="max-h-80 w-(--radix-select-trigger-width) max-w-[calc(100vw-1.5rem)]"
        >
          {groups.map((group) => (
            <SelectGroup key={group.label}>
              <SelectLabel>{group.label}</SelectLabel>
              {group.items.map((w) => (
                <SelectItem key={w.id} value={String(w.id)} className="min-h-11 py-2 [&>span:last-child]:min-w-0">
                  <WalletProviderIcon providerIconKey={w.providerIconKey} className="size-6" showTooltipLabel={false} />
                  <span className="flex min-w-0 flex-col items-start">
                    <span className="max-w-full truncate font-medium">{w.name}</span>
                    {info(w)}
                  </span>
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
      {showInfo && selected ? <p className="mt-1.5 px-1">{info(selected)}</p> : null}
    </div>
  );
};
