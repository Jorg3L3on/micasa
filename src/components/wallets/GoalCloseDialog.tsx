'use client';

import { useState } from 'react';
import {
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OverlayErrorBanner,
} from '@/components/overlay/overlay-form';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import { Button } from '@/components/ui/button';
import { walletErrorMessage } from '@/components/wallets/wallet-error-copy';
import type { GoalWallet } from '@/components/wallets/goal-view';
import { cn, formatCurrency } from '@/lib/utils';

export type GoalCloseAction = 'archive' | 'delete';

const COPY = {
  archive: {
    title: 'Archivar meta',
    confirm: 'Archivar',
    confirmWithMoney: 'Archivar sin transferir',
    transfer: 'Transferir y archivar',
    busy: 'Archivando…',
    failed: 'No se pudo archivar la meta. Intenta de nuevo.',
  },
  delete: {
    title: 'Eliminar meta',
    confirm: 'Eliminar',
    confirmWithMoney: 'Eliminar sin transferir',
    transfer: 'Transferir primero',
    busy: 'Eliminando…',
    failed: 'No se pudo eliminar la meta. Intenta de nuevo.',
  },
} as const;

const describe = (action: GoalCloseAction, goal: GoalWallet): string => {
  const money = formatCurrency(goal.amount);
  if (action === 'archive') {
    return goal.amount > 0
      ? `Esta meta tiene ${money}. Puedes pasarlos a otra billetera antes de archivarla.`
      : 'Dejará de aparecer en Activas. Puedes restaurarla desde Archivadas.';
  }
  if (goal.amount <= 0) return 'Esta acción no se puede deshacer.';
  return goal.active
    ? `Esta meta tiene ${money} y se perderán. Esta acción no se puede deshacer.`
    : `Esta meta tiene ${money} y se perderán. Para moverlos, restaura la meta primero.`;
};

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  goal: GoalWallet;
  action: GoalCloseAction;
  /** Opens the transfer; nothing is archived or deleted if it is cancelled. */
  onTransfer: () => void;
  onConfirm: () => Promise<void>;
};

/** Archive or delete a goal, offering to move its money first. */
export const GoalCloseDialog = ({
  open,
  onOpenChange,
  goal,
  action,
  onTransfer,
  onConfirm,
}: Props) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const copy = COPY[action];
  const canTransfer = goal.active && goal.amount > 0;
  const description = describe(action, goal);

  const handleConfirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (err) {
      setError(walletErrorMessage(err, copy.failed));
    } finally {
      setBusy(false);
    }
  };

  const confirmVariant =
    action === 'delete' ? 'destructive' : canTransfer ? 'outline' : 'default';

  return (
    <ResponsiveOverlay
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
      title={copy.title}
      description={description}
      busy={busy}
    >
      <div className="flex min-w-0 flex-col gap-4">
        <div className="space-y-2 [overflow-wrap:anywhere]">
          <p className="text-sm text-muted-foreground" aria-hidden>
            {description}
          </p>
          <p className="text-sm font-semibold text-foreground">{goal.name}</p>
          {error ? <OverlayErrorBanner>{error}</OverlayErrorBanner> : null}
        </div>
        <div className="flex flex-col gap-2">
          {canTransfer ? (
            <Button
              type="button"
              className={OVERLAY_PRIMARY_BUTTON_CLASS}
              onClick={onTransfer}
              disabled={busy}
            >
              {copy.transfer}
            </Button>
          ) : null}
          <Button
            type="button"
            variant={confirmVariant}
            className={cn(OVERLAY_PRIMARY_BUTTON_CLASS)}
            onClick={() => void handleConfirm()}
            disabled={busy}
          >
            {busy ? copy.busy : canTransfer ? copy.confirmWithMoney : copy.confirm}
          </Button>
        </div>
      </div>
    </ResponsiveOverlay>
  );
};
