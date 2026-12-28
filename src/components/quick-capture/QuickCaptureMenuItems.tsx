'use client';

import { ArrowDownCircle, ArrowUpCircle, House, type LucideIcon } from 'lucide-react';
import { useOptionalQuickCapture } from '@/components/quick-capture/QuickCaptureHost';
import { GLASS_MENU_ICON_PILL_CLASS, GLASS_MENU_ITEM_CLASS } from '@/components/toolbar-glass';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { useAppShell } from '@/context/app-shell-context';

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

/** Gasto, Ingreso and, with a house, a transfer to it: the same menu under the dock "+" and the header "+". */
export const QuickCaptureMenuItems = () => {
  const quickCapture = useOptionalQuickCapture();
  const { houses } = useAppShell();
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
      {houses.length > 0 ? (
        <QuickCaptureMenuItem
          icon={House}
          title="Transferencia a la casa"
          hint="De tu billetera a la casa"
          onSelect={() => quickCapture?.openHouseTransfer()}
        />
      ) : null}
    </>
  );
};
