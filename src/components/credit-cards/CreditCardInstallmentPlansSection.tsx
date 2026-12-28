'use client';

import { useState } from 'react';
import { CheckCircle2, CreditCard, MoreVertical, Pencil, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog';
import { CreditCardInstallmentPlanDialog } from '@/components/credit-cards/CreditCardInstallmentPlanDialog';
import { GlassCard } from '@/components/glass/GlassCard';
import { Money } from '@/components/money';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { deleteCreditCardInstallmentPlan } from '@/lib/api/credit-cards';
import { formatDate } from '@/lib/utils';
import type { FinanceContextType } from '@/types/finance-context';
import type { CreditCardInstallmentPlanItem, CreditCardStatementPurchaseItem } from '@/types/catalog';

type CreditCardInstallmentPlansSectionProps = {
  creditCardId: number;
  context: FinanceContextType;
  defaultDueDay?: number | null;
  items: CreditCardInstallmentPlanItem[];
  createOpen: boolean;
  onCreateOpenChange: (open: boolean) => void;
  onChanged: () => void | Promise<void>;
  onSettle: (plan: CreditCardInstallmentPlanItem) => void;
  /** Purchases a meses of the card, to warn when a plan looks like one of them. */
  purchases: CreditCardStatementPurchaseItem[];
};

const PlanRow = ({
  item,
  onEdit,
  onSettle,
  onDelete,
}: {
  item: CreditCardInstallmentPlanItem;
  onEdit: () => void;
  onSettle: () => void;
  onDelete: () => void;
}) => (
  <li className="py-3 first:pt-0 last:pb-0">
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold" title={item.name}>
          {item.name}
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {item.paidInstallments} de {item.totalInstallments} pagadas · termina{' '}
          {item.endMonthLabel}
        </p>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="-mr-2 -mt-2 size-11 shrink-0"
            aria-label={`Opciones para ${item.name}`}
          >
            <MoreVertical className="size-4" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={onEdit}>
            <Pencil aria-hidden />
            Editar
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onSettle}>
            <CheckCircle2 aria-hidden />
            Ya lo terminé de pagar
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onClick={onDelete}>
            <Trash2 aria-hidden />
            Eliminar
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>

    <div className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-muted/50" aria-hidden>
      <div
        className="h-full rounded-full bg-status-info"
        style={{ width: `${Math.max(item.progressPct, 2)}%` }}
      />
    </div>

    <dl className="mt-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-xs">
      <div className="flex items-baseline gap-1.5">
        <dt className="text-muted-foreground">Al mes</dt>
        <dd>
          <Money value={item.installmentAmount} tone="neutral" />
        </dd>
      </div>
      <div className="flex items-baseline gap-1.5">
        <dt className="text-muted-foreground">Saldo del plan</dt>
        <dd>
          <Money value={item.remainingBalance} tone="neutral" />
        </dd>
      </div>
    </dl>
    <p className="mt-1 text-xs text-muted-foreground">
      {item.nextDueDate ? `Próxima ${formatDate(item.nextDueDate)}` : 'Sin cuotas pendientes'}
      {item.alreadyInCardBalance ? ' · ya está en el saldo de la tarjeta' : ''}
    </p>
  </li>
);

export const CreditCardInstallmentPlansSection = ({
  creditCardId,
  context,
  defaultDueDay,
  items,
  createOpen,
  onCreateOpenChange,
  onChanged,
  onSettle,
  purchases,
}: CreditCardInstallmentPlansSectionProps) => {
  const [editingPlan, setEditingPlan] = useState<CreditCardInstallmentPlanItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CreditCardInstallmentPlanItem | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const dialogOpen = createOpen || editingPlan != null;

  const handleDialogOpenChange = (open: boolean) => {
    if (open) return;
    setEditingPlan(null);
    onCreateOpenChange(false);
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    setDeleteError(null);
    try {
      await deleteCreditCardInstallmentPlan(creditCardId, deleteTarget.id, context);
    } catch {
      setDeleteError('No se pudo eliminar el plan. Intenta de nuevo.');
      return;
    }
    toast.success('Plan eliminado');
    setDeleteTarget(null);
    await onChanged();
  };

  return (
    <>
      {items.length > 0 ? (
        <GlassCard icon={CreditCard} title="Planes a meses">
          <ul className="divide-y divide-border/40">
            {items.map((item) => (
              <PlanRow
                key={item.id}
                item={item}
                onEdit={() => setEditingPlan(item)}
                onSettle={() => onSettle(item)}
                onDelete={() => {
                  setDeleteError(null);
                  setDeleteTarget(item);
                }}
              />
            ))}
          </ul>
        </GlassCard>
      ) : null}

      <CreditCardInstallmentPlanDialog
        // Remounts per target so the fields start from the chosen plan.
        key={dialogOpen ? (editingPlan ? `edit-${editingPlan.id}` : 'create') : 'closed'}
        open={dialogOpen}
        onOpenChange={handleDialogOpenChange}
        creditCardId={creditCardId}
        context={context}
        defaultDueDay={defaultDueDay}
        plan={editingPlan}
        purchases={purchases}
        onSuccess={onChanged}
      />

      <ConfirmDeleteDialog
        open={deleteTarget != null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        onConfirm={handleDeleteConfirm}
        title="Eliminar plan de cuotas"
        description="Se eliminará el plan y sus cuotas futuras. Las cuotas ya pagadas no se revierten en el saldo de la tarjeta."
        itemName={deleteTarget?.name}
        error={deleteError}
      />
    </>
  );
};
