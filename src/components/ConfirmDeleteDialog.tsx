'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import {
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OverlayErrorBanner,
} from '@/components/overlay/overlay-form';

export type ConfirmDeleteDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  description: string;
  itemName?: string;
  error?: string | null;
  /** Defaults to "Eliminar" */
  confirmLabel?: string;
  /** Defaults to "Eliminando…" */
  loadingLabel?: string;
  /** Destructive (default) or primary confirm. */
  tone?: 'destructive' | 'default';
  /** Parent-owned pending state (when `onConfirm` does not await the work). */
  busy?: boolean;
  /** Keeps the dialog open to read and close, but the action cannot run. */
  confirmDisabled?: boolean;
};

export default function ConfirmDeleteDialog({
  open,
  onOpenChange,
  onConfirm,
  title,
  description,
  itemName,
  error,
  confirmLabel = 'Eliminar',
  loadingLabel = 'Eliminando…',
  tone = 'destructive',
  busy = false,
  confirmDisabled = false,
}: ConfirmDeleteDialogProps) {
  const [isConfirming, setIsConfirming] = useState(false);
  const isDeleting = isConfirming || busy;

  const handleRootOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && isDeleting) return;
    onOpenChange(nextOpen);
  };

  async function handleConfirm() {
    setIsConfirming(true);
    try {
      await onConfirm();
    } finally {
      setIsConfirming(false);
    }
  }

  return (
    <ResponsiveOverlay
      open={open}
      onOpenChange={handleRootOpenChange}
      title={title}
      description={description}
      busy={isDeleting}
    >
      <div className="flex min-w-0 flex-col gap-4">
        <div className="space-y-2 [overflow-wrap:anywhere]">
          {/* The dialog already announces this text as its description. */}
          <p className="text-sm text-muted-foreground" aria-hidden>
            {description}
          </p>
          {itemName ? (
            <p className="text-sm font-semibold text-foreground">{itemName}</p>
          ) : null}
          {error ? <OverlayErrorBanner>{error}</OverlayErrorBanner> : null}
        </div>

        <Button
          type="button"
          onClick={() => void handleConfirm()}
          disabled={isDeleting || confirmDisabled}
          variant={tone === 'destructive' ? 'destructive' : 'default'}
          className={OVERLAY_PRIMARY_BUTTON_CLASS}
        >
          {isDeleting ? (
            loadingLabel
          ) : (
            confirmLabel
          )}
        </Button>
      </div>
    </ResponsiveOverlay>
  );
}
