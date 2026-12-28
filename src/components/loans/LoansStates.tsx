'use client';

import { HandCoins, RotateCw } from 'lucide-react';
import { CARD_BUTTON_CLASS } from '@/components/loans/loan-look';
import { MONTHLY_LIQUID_PANEL_CLASS } from '@/components/monthly/monthly-panel-shell';
import { Button } from '@/components/ui/button';
import { AURA_TONE_HEX } from '@/lib/ui/aura-palette';
import { fadeColor } from '@/lib/ui/lender-color';
import { cn } from '@/lib/utils';

/** Three lenders, each one partly paid. */
const RINGS = [
  { radius: 78, share: 0.31, color: AURA_TONE_HEX.blue },
  { radius: 60, share: 0.56, color: AURA_TONE_HEX.amber },
  { radius: 42, share: 0.68, color: AURA_TONE_HEX.violet },
];

export const LoansEmptyState = ({
  actionLabel,
  onAdd,
}: {
  actionLabel: string;
  onAdd: () => void;
}) => (
  <section className={cn(MONTHLY_LIQUID_PANEL_CLASS, 'px-5 py-10 text-center')}>
    <div className="relative mx-auto grid size-42 place-items-center" aria-hidden>
      <svg
        viewBox="0 0 168 168"
        className="absolute inset-0 size-full -rotate-90 overflow-visible"
        style={{ filter: `drop-shadow(0 0 10px ${fadeColor(AURA_TONE_HEX.blue, 0.45)})` }}
      >
        {RINGS.map(({ radius, share, color }) => {
          const length = 2 * Math.PI * radius;
          return (
            <g key={radius} fill="none" strokeWidth="7">
              <circle
                cx="84"
                cy="84"
                r={radius}
                className="stroke-muted dark:stroke-white/[0.07]"
              />
              <circle
                cx="84"
                cy="84"
                r={radius}
                stroke={color}
                strokeLinecap="round"
                strokeDasharray={`${share * length} ${length}`}
              />
            </g>
          );
        })}
      </svg>
      <HandCoins className="size-7.5" />
    </div>
    <h2 className="mt-6 text-lg font-semibold">Aún no registras préstamos</h2>
    <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-pretty text-muted-foreground">
      Agrega uno y verás cuánto debes a cada quien, qué cuota sigue y en qué mes terminas de pagar.
    </p>
    <Button type="button" className="mt-5 h-11 rounded-xl px-6" onClick={onAdd}>
      {actionLabel}
    </Button>
  </section>
);

export const LoansErrorState = ({ onRetry }: { onRetry: () => void }) => (
  <section role="alert" className={cn(MONTHLY_LIQUID_PANEL_CLASS, 'px-5 py-10 text-center')}>
    <span className="mx-auto grid size-12 place-items-center rounded-full border border-destructive/40 bg-destructive/15 text-destructive">
      <RotateCw aria-hidden className="size-5" />
    </span>
    <h2 className="mt-4 text-lg font-semibold">No pudimos cargar tus préstamos</h2>
    <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-pretty text-muted-foreground">
      Tus datos están a salvo. Revisa tu conexión y vuelve a intentar.
    </p>
    <button type="button" onClick={onRetry} className={cn(CARD_BUTTON_CLASS, 'mt-5 px-6')}>
      Reintentar
    </button>
  </section>
);
