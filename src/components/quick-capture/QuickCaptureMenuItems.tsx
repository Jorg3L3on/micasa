'use client';

import { ArrowDownCircle, ArrowUpCircle, type LucideIcon } from 'lucide-react';
import { useOptionalQuickCapture } from '@/components/quick-capture/QuickCaptureHost';
import { GLASS_MENU_ICON_PILL_CLASS, GLASS_MENU_ITEM_CLASS } from '@/components/toolbar-glass';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';

const QuickCaptureMenuItem = ({
  icon: Icon,
  title,
  hint,
  onSelect,
}: {
  icon: LucideIcon;
  title: string;
  hint: string;
  onSelect: () => void;
}) => (
  <DropdownMenuItem className={GLASS_MENU_ITEM_CLASS} onSelect={onSelect}>
    <span className={GLASS_MENU_ICON_PILL_CLASS} aria-hidden>
      <Icon />
    </span>
    <span className="min-w-0">
      <span className="block text-sm font-semibold">{title}</span>
      <span className="block text-xs text-muted-foreground">{hint}</span>
    </span>
  </DropdownMenuItem>
);

/** Gasto or Ingreso: the same menu under the dock "+" and the header "+". */
export const QuickCaptureMenuItems = () => {
  const quickCapture = useOptionalQuickCapture();
  return (
    <>
      <QuickCaptureMenuItem
        icon={ArrowDownCircle}
        title="Gasto"
        hint="Planear o marcar como pagado"
        onSelect={() => quickCapture?.openExpense()}
      />
      <QuickCaptureMenuItem
        icon={ArrowUpCircle}
        title="Ingreso"
        hint="Una sola vez"
        onSelect={() => quickCapture?.openIncome()}
      />
    </>
  );
};
