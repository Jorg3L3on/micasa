'use client';

import { useState } from 'react';
import {
  DateStepper,
  GroupedRow,
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OverlayErrorBanner,
  OverlayHint,
} from '@/components/overlay/overlay-form';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import { Button } from '@/components/ui/button';
import { walletErrorMessage } from '@/components/wallets/wallet-error-copy';
import { todayCalendarDate } from '@/lib/calendar-dates';

type Props = {
  name: string;
  onClose: () => void;
  /** Throws when the template could not be reactivated. */
  onReactivate: (effectiveDate: string) => Promise<void>;
};

export default function BudgetReactivateDialog({ name, onClose, onReactivate }: Props) {
  const [date, setDate] = useState(() => todayCalendarDate());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async () => {
    try {
      setSaving(true);
      setError(null);
      await onReactivate(date);
    } catch (err) {
      setError(walletErrorMessage(err, 'No se pudo reactivar la plantilla. Intenta de nuevo.'));
      setSaving(false);
    }
  };

  return (
    <ResponsiveOverlay
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Reactivar plantilla"
      description={`Elige desde cuándo vuelve ${name}.`}
      busy={saving}
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void handleSubmit();
        }}
      >
        <div className={OVERLAY_GROUPED_CARD_CLASS}>
          <GroupedRow label="Desde">
            <DateStepper
              label="Fecha de reactivación"
              value={date}
              onChange={setDate}
              disabled={saving}
            />
          </GroupedRow>
        </div>
        <OverlayHint>
          {name} empieza de nuevo en el periodo que incluye esta fecha.
        </OverlayHint>
        {error ? <OverlayErrorBanner>{error}</OverlayErrorBanner> : null}
        <Button type="submit" className={OVERLAY_PRIMARY_BUTTON_CLASS} disabled={saving}>
          {saving ? 'Reactivando…' : 'Reactivar'}
        </Button>
      </form>
    </ResponsiveOverlay>
  );
}
