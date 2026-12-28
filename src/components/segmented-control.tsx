import type { ReactNode } from 'react';
import {
  AURA_TAB_INDICATOR_CLASS,
  GLASS_TAB_ACTIVE_LABEL_CLASS,
} from '@/components/monthly/monthly-panel-shell';
import { Tabs, TabsList, TabsTrigger } from '@/components/motion/tabs';
import { cn } from '@/lib/utils';

export type SegmentedOption = {
  value: string;
  label: ReactNode;
  ariaLabel?: string;
  title?: string;
  disabled?: boolean;
};

type SegmentedControlProps = {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  options: readonly SegmentedOption[];
  ariaLabel: string;
  className?: string;
  frameClassName?: string;
  listClassName?: string;
  wrapperClassName?: string;
  triggerClassName?: string;
  /** Defaults to the glass pill with the aura halo (Panel). */
  indicatorClassName?: string;
  activeLabelClassName?: string;
  /** The options fill the row and share it equally. */
  stretch?: boolean;
  /** Tabs style. Defaults to the rounded pill. */
  variant?: 'pill' | 'underline' | 'segment';
  /**
   * Render only the pill list. The parent must already be motion `Tabs`
   * so the triggers share that context (detail pages nest the list in a hero).
   */
  embedded?: boolean;
  /** Rendered beside the list inside `frameClassName` (sort menu, etc.). */
  accessory?: ReactNode;
  /** How an overflowing list hints at hidden tabs (see `TabsList`). */
  overflowControls?: 'arrows' | 'fade';
  children?: ReactNode;
};

/**
 * Two or three views on the motion tabs. Reduced motion comes from Tabs
 * (MotionConfig duration 0).
 */
export const SegmentedControl = ({
  value,
  defaultValue,
  onValueChange,
  options,
  ariaLabel,
  className,
  frameClassName,
  listClassName,
  wrapperClassName,
  triggerClassName,
  variant = 'pill',
  indicatorClassName = variant === 'underline' ? undefined : AURA_TAB_INDICATOR_CLASS,
  activeLabelClassName = GLASS_TAB_ACTIVE_LABEL_CLASS,
  stretch = false,
  embedded = false,
  accessory,
  overflowControls,
  children,
}: SegmentedControlProps) => {
  const list = (
    <TabsList
      aria-label={ariaLabel}
      className={cn(stretch && 'min-w-full', listClassName)}
      wrapperClassName={wrapperClassName}
      overflowControls={overflowControls}
    >
      {options.map((option) => (
        <TabsTrigger
          key={option.value}
          value={option.value}
          stretch={stretch}
          aria-label={option.ariaLabel}
          title={option.title}
          disabled={option.disabled}
          indicatorClassName={indicatorClassName}
          activeLabelClassName={activeLabelClassName}
          className={cn('min-h-11 sm:min-h-9', triggerClassName)}
        >
          {option.label}
        </TabsTrigger>
      ))}
    </TabsList>
  );

  const framed = frameClassName ? (
    <div className={frameClassName}>
      {list}
      {accessory}
    </div>
  ) : (
    list
  );

  if (embedded) {
    return (
      <>
        {framed}
        {children}
      </>
    );
  }

  return (
    <Tabs
      value={value}
      defaultValue={defaultValue}
      onValueChange={onValueChange}
      variant={variant}
      className={className}
    >
      {framed}
      {children}
    </Tabs>
  );
};
