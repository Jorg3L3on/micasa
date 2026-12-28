'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import {
  GroupedRow,
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OVERLAY_ROW_INPUT_CLASS,
  OverlayErrorBanner,
} from '@/components/overlay/overlay-form';
import { clientFetchFromApi } from '@/lib/api/client-fetch';

export type CreatedHouse = { id: number; name: string };

type CreateHouseDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (house: CreatedHouse) => void;
};

export function CreateHouseDialog({
  open,
  onOpenChange,
  onCreated,
}: CreateHouseDialogProps) {
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setName('');
      setError(null);
    }
  }, [open]);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const trimmed = name.trim();
      if (!trimmed) {
        setError('El nombre es requerido');
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const house = await clientFetchFromApi<CreatedHouse>('/api/houses', {
          method: 'POST',
          body: JSON.stringify({ name: trimmed }),
        });
        onOpenChange(false);
        toast.success('Casa creada');
        onCreated?.(house);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Error al crear la casa');
      } finally {
        setLoading(false);
      }
    },
    [name, onOpenChange, onCreated]
  );

  return (
    <ResponsiveOverlay
      open={open}
      onOpenChange={onOpenChange}
      title="Agregar casa"
      description="Crea un hogar compartido para planear gastos con otras personas."
      busy={loading}
    >
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-3">
        <div className={OVERLAY_GROUPED_CARD_CLASS}>
          <GroupedRow label="Nombre" htmlFor="create-house-name">
            <Input
              id="create-house-name"
              name="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nombre de la casa"
              disabled={loading}
              required
              minLength={1}
              maxLength={100}
              enterKeyHint="done"
              autoComplete="off"
              aria-invalid={!!error}
              className={OVERLAY_ROW_INPUT_CLASS}
            />
          </GroupedRow>
        </div>
        {error ? <OverlayErrorBanner>{error}</OverlayErrorBanner> : null}
        <Button
          type="submit"
          disabled={loading}
          aria-busy={loading}
          className={OVERLAY_PRIMARY_BUTTON_CLASS}
        >
          {loading ? 'Agregando…' : 'Agregar casa'}
        </Button>
      </form>
    </ResponsiveOverlay>
  );
}
