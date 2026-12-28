'use client';

import { ArrowDownCircle, ArrowUpCircle } from 'lucide-react';
import { GlassInset } from '@/components/glass/GlassInset';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';

type QuickCaptureChooserProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChooseExpense: () => void;
  onChooseIncome: () => void;
};

export const QuickCaptureChooser = ({
  open,
  onOpenChange,
  onChooseExpense,
  onChooseIncome,
}: QuickCaptureChooserProps) => {
  return (
    <ResponsiveOverlay
      open={open}
      onOpenChange={onOpenChange}
      title="Agregar"
      description="Elige si vas a registrar un gasto o un ingreso."
    >
      {() => (
        <div className="flex flex-col gap-2">
          <GlassInset
            as="button"
            className="flex items-center gap-3"
            onClick={onChooseExpense}
            aria-label="Agregar gasto"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-status-info/15 ring-1 ring-status-info/25">
              <ArrowDownCircle
                className="h-4 w-4 text-status-info"
                aria-hidden
              />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold">Gasto</span>
              <span className="block text-xs text-muted-foreground">
                Planear o marcar como pagado
              </span>
            </span>
          </GlassInset>
          <GlassInset
            as="button"
            className="flex items-center gap-3"
            onClick={onChooseIncome}
            aria-label="Agregar ingreso"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-status-info/15 ring-1 ring-status-info/25">
              <ArrowUpCircle
                className="h-4 w-4 text-status-info"
                aria-hidden
              />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold">Ingreso</span>
              <span className="block text-xs text-muted-foreground">
                Una sola vez
              </span>
            </span>
          </GlassInset>
        </div>
      )}
    </ResponsiveOverlay>
  );
};
