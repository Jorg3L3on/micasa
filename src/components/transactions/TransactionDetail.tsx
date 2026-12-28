'use client';

import { useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog';
import EditExpenseAmountDialog from '@/components/EditExpenseAmountDialog';
import { IncomeDialogs } from '@/components/incomes/IncomeDialogs';
import { CategoryLabel } from '@/components/categories/CategoryLabel';
import { Money } from '@/components/money';
import {
  GroupedRow,
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OVERLAY_SECONDARY_BUTTON_CLASS,
} from '@/components/overlay/overlay-form';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import { HouseTransferDialogs } from '@/components/transfers/HouseTransferDialogs';
import { Button } from '@/components/ui/button';
import { useFinanceContext } from '@/context/finance-context';
import { deleteTransaction, updateExpenseAmount } from '@/lib/api/transactions';
import { userFacingErrorMessage } from '@/lib/user-facing-error';
import { cn, formatDate } from '@/lib/utils';
import type { ExpenseAmountFormValues } from '@/schemas/expense.schema';
import type { TransactionsPageRow } from '@/types/transactions-page';

export type TransactionDetailStep = 'view' | 'edit' | 'delete';

type TransactionDetailProps = {
  row: TransactionsPageRow;
  /** Null while the last overlay closes. */
  step: TransactionDetailStep | null;
  onStepChange: (step: TransactionDetailStep | null) => void;
  /** After an edit or a delete was saved. */
  onChanged: () => void;
};

const VALUE_CLASS = 'block min-w-0 text-right text-sm [overflow-wrap:anywhere]';

/** One row of Operaciones. Half of a house transfer opens the whole transfer. */
export const TransactionDetail = (props: TransactionDetailProps) =>
  props.row.transferId != null ? (
    <HouseTransferDialogs
      transferId={props.row.transferId}
      open={props.step != null}
      onClose={() => props.onStepChange(null)}
      onChanged={props.onChanged}
    />
  ) : (
    <MovementDetail {...props} />
  );

/** What the movement is, plus Editar and Eliminar. */
const MovementDetail = ({
  row,
  step,
  onStepChange,
  onChanged,
}: TransactionDetailProps) => {
  const { context } = useFinanceContext();
  const [error, setError] = useState<string | null>(null);
  const isExpense = row.type === 'expense';
  const amount = Math.abs(Number(row.amount));

  const goTo = (next: TransactionDetailStep | null) => {
    setError(null);
    onStepChange(next);
  };
  const closeWhenDone = (open: boolean) => {
    if (!open) goTo(null);
  };

  const run = async (write: () => Promise<unknown>, done: string, fallback: string) => {
    setError(null);
    try {
      await write();
    } catch (err) {
      console.error(fallback, err);
      setError(userFacingErrorMessage(err, fallback));
      return;
    }
    toast.success(done);
    onStepChange(null);
    onChanged();
  };

  const handleSave = (data: ExpenseAmountFormValues) =>
    run(
      () =>
        // No wallet: a paid expense keeps the one it was paid with.
        updateExpenseAmount(
          row.id,
          {
            amount: data.amount,
            description: data.description,
            payment_date: data.payment_date,
          },
          context,
        ),
      'Gasto actualizado.',
      'No se pudo actualizar el gasto.',
    );

  const handleDelete = () =>
    run(
      () => deleteTransaction(row.id, context),
      'Gasto eliminado.',
      'No se pudo eliminar el gasto.',
    );

  return (
    <>
      <ResponsiveOverlay
        open={step === 'view'}
        onOpenChange={closeWhenDone}
        title={isExpense ? 'Gasto' : 'Ingreso'}
        description={`${row.description}, ${formatDate(row.date)}`}
        dismissLabel="Cerrar"
      >
        <div className="flex min-w-0 flex-col gap-3">
          <div className="space-y-1 px-1 text-center">
            <Money
              value={isExpense ? -amount : amount}
              size="hero"
              tone={isExpense ? 'negative' : 'positive'}
              className="block"
            />
            <p className="text-body font-medium text-foreground [overflow-wrap:anywhere]">
              {row.description}
            </p>
          </div>

          <div className={OVERLAY_GROUPED_CARD_CLASS}>
            <GroupedRow label="Fecha">
              <span className={VALUE_CLASS}>{formatDate(row.date)}</span>
            </GroupedRow>
            <GroupedRow label="Billetera">
              <span className={VALUE_CLASS}>{row.paymentMethod}</span>
            </GroupedRow>
            {row.category ? (
              <GroupedRow label="Categoría">
                <span className={cn(VALUE_CLASS, 'flex justify-end')}>
                  <CategoryLabel name={row.category} icon={row.categoryIcon} />
                </span>
              </GroupedRow>
            ) : null}
          </div>

          <Button
            type="button"
            className={OVERLAY_PRIMARY_BUTTON_CLASS}
            onClick={() => goTo('edit')}
          >
            <Pencil aria-hidden />
            Editar
          </Button>
          <Button
            type="button"
            variant="ghost"
            className={cn(
              OVERLAY_SECONDARY_BUTTON_CLASS,
              'text-destructive hover:text-destructive',
            )}
            onClick={() => goTo('delete')}
          >
            <Trash2 aria-hidden />
            Eliminar
          </Button>
        </div>
      </ResponsiveOverlay>

      {isExpense ? (
        <>
          <EditExpenseAmountDialog
            open={step === 'edit'}
            onOpenChange={closeWhenDone}
            onSave={handleSave}
            defaultAmount={amount}
            defaultDescription={row.description}
            defaultPaymentDate={row.date}
            isPaid
            error={error}
          />
          <ConfirmDeleteDialog
            open={step === 'delete'}
            onOpenChange={closeWhenDone}
            onConfirm={handleDelete}
            title="Eliminar gasto"
            description={
              row.movesWallet
                ? 'El gasto se borra y el saldo de su billetera se ajusta. No se puede deshacer.'
                : 'El gasto se borra. No se descontó de una billetera, así que ningún saldo cambia. No se puede deshacer.'
            }
            itemName={row.description}
            error={error}
          />
        </>
      ) : (
        <IncomeDialogs
          incomeId={row.id}
          step={step === 'view' ? null : step}
          onStepChange={onStepChange}
          onChanged={onChanged}
        />
      )}
    </>
  );
};
