'use client';

import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { WalletProviderIcon } from '@/components/wallets/WalletProviderIcon';
import { inferLenderProviderIconKey } from '@/lib/finance/lender-identity';
import {
  fadeColor,
  getLenderColor,
  getLenderInitials,
} from '@/lib/ui/lender-color';
import { cn } from '@/lib/utils';

/** Money in the app: system font, even digits. */
export const MONEY_CLASS = 'font-sans tabular-nums';

/** Quiet button that sits on a glass card. */
export const CARD_BUTTON_CLASS =
  'inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-2xl border border-border bg-background px-3.5 text-sm font-medium text-foreground shadow-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 dark:border-white/10 dark:bg-white/[0.03] dark:hover:bg-white/[0.08]';

export const CARD_DIVIDER_CLASS = 'border-border/60 dark:border-white/10';

const FOCUS_CLASS =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50';

/** A whole row or card that is a button. */
export const ROW_BUTTON_CLASS = cn('w-full text-left', FOCUS_CLASS);

export const EyebrowDot = ({
  color,
  children,
  as: Tag = 'p',
}: {
  color: string;
  children: ReactNode;
  as?: 'p' | 'h3' | 'span';
}) => (
  <Tag className="eyebrow flex items-center gap-1.5 text-muted-foreground">
    <span
      aria-hidden
      className="size-1.5 shrink-0 rounded-full"
      style={{ backgroundColor: color }}
    />
    {children}
  </Tag>
);

type LenderLogoProps = {
  name: string;
  providerIconKey?: string | null;
  className?: string;
  iconClassName?: string;
};

/** Logo in a round tinted glass, or the lender's initials. */
export const LenderLogo = ({
  name,
  providerIconKey,
  className,
  iconClassName,
}: LenderLogoProps) => {
  const iconKey = inferLenderProviderIconKey(name, providerIconKey);
  if (iconKey) {
    return (
      <span aria-hidden className="inline-flex shrink-0">
        <WalletProviderIcon
          providerIconKey={iconKey}
          showTooltipLabel={false}
          className={cn('size-8 rounded-full', className)}
          iconClassName={cn('size-4', iconClassName)}
        />
      </span>
    );
  }
  const color = getLenderColor(name, providerIconKey);
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex size-8 shrink-0 items-center justify-center rounded-full text-caption font-bold tracking-wide',
        className,
      )}
      style={{
        color: `color-mix(in srgb, ${color} 65%, var(--foreground))`,
        backgroundColor: fadeColor(color, 0.15),
        boxShadow: `0 0 0 1px ${fadeColor(color, 0.3)}`,
      }}
    >
      {getLenderInitials(name)}
    </span>
  );
};

const RING_RADIUS = 22;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

/** Logo with a ring that fills as the lender is paid. Empty at 0; any payment shows at least a dot. */
export const LenderRing = ({
  name,
  providerIconKey,
  pct,
  color,
}: LenderLogoProps & { pct: number; color: string }) => (
  <span className="relative grid size-11 shrink-0 place-items-center md:size-[2.875rem]">
    <svg
      viewBox="0 0 48 48"
      aria-hidden
      className="absolute inset-0 size-full -rotate-90 overflow-visible"
      style={{ filter: `drop-shadow(0 0 3px ${fadeColor(color, 0.5)})` }}
    >
      <circle
        cx="24"
        cy="24"
        r={RING_RADIUS}
        fill="none"
        strokeWidth="3"
        className="stroke-muted dark:stroke-white/[0.08]"
      />
      {pct > 0 ? (
        <circle
          cx="24"
          cy="24"
          r={RING_RADIUS}
          fill="none"
          strokeWidth="3"
          strokeLinecap="round"
          stroke={color}
          strokeDasharray={`${Math.max(0.02, pct / 100) * RING_LENGTH} ${RING_LENGTH}`}
        />
      ) : null}
    </svg>
    <LenderLogo name={name} providerIconKey={providerIconKey} />
  </span>
);

/** Opens and closes with height. Closed content leaves the tab order. */
export const Foldable = ({
  id,
  open,
  children,
}: {
  id: string;
  open: boolean;
  children: ReactNode;
}) => (
  <div
    id={id}
    className={cn(
      'grid transition-[grid-template-rows] duration-300 ease-(--ease-out-soft) motion-reduce:transition-none',
      open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
    )}
  >
    <div
      className={cn(
        'min-h-0 overflow-hidden transition-[visibility] duration-300 motion-reduce:transition-none',
        open ? 'visible' : 'invisible',
      )}
    >
      {children}
    </div>
  </div>
);

export const FoldChevron = ({ open }: { open: boolean }) => (
  <ChevronDown
    aria-hidden
    className={cn(
      'size-4 shrink-0 text-muted-foreground transition-transform duration-300 motion-reduce:transition-none',
      open && 'rotate-180',
    )}
  />
);
