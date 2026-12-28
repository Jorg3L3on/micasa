'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import WalletForm from '@/components/WalletForm';
import { GoalCloseDialog, type GoalCloseAction } from '@/components/wallets/GoalCloseDialog';
import WalletBalanceDialog from '@/components/wallets/WalletBalanceDialog';
import WalletQuickIncomeDialog from '@/components/wallets/WalletQuickIncomeDialog';
import WalletTransferDialog from '@/components/wallets/WalletTransferDialog';
import type { GoalWallet } from '@/components/wallets/goal-view';
import { walletErrorMessage } from '@/components/wallets/wallet-error-copy';
import { deleteWallet, updateWallet, updateWalletStatus } from '@/lib/api/wallets';
import type { WalletFormValues } from '@/schemas/wallet.schema';
import type { FinanceContextType } from '@/types/finance-context';
import type { WalletListItem } from '@/types/catalog';

type DialogKind = 'save' | 'transfer' | 'adjust' | 'edit' | GoalCloseAction;

type OpenDialog = {
  kind: DialogKind;
  goal: GoalWallet;
  /** What the person was doing when they chose to move the money first. */
  afterTransfer?: GoalCloseAction;
};

type GoalAction = (goal: GoalWallet) => void;

export type GoalActions = Record<
  'save' | 'transfer' | 'adjust' | 'edit' | 'archive' | 'remove' | 'restore',
  GoalAction
>;

type Options = {
  context: FinanceContextType;
  wallets: WalletListItem[];
  /** Loads the page again and answers with the fresh wallets, or null if it failed. */
  reload: () => Promise<WalletListItem[] | null>;
  onDeleted?: () => void;
};

/** Everything a goal can do, with its dialogs. Shared by the list and the goal page. */
export const useGoalActions = ({
  context,
  wallets,
  reload,
  onDeleted,
}: Options): { actions: GoalActions; dialogs: ReactNode } => {
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  // Kept apart from `dialog` so the content stays while the sheet closes.
  const [isOpen, setIsOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const show = (next: OpenDialog) => {
    setFormError(null);
    setDialog(next);
    setIsOpen(true);
  };

  const actions = useMemo<GoalActions>(() => {
    const opener =
      (kind: DialogKind): GoalAction =>
        (goal) =>
          show({ kind, goal });
    return {
      save: opener('save'),
      transfer: opener('transfer'),
      adjust: opener('adjust'),
      edit: opener('edit'),
      archive: opener('archive'),
      remove: opener('delete'),
      restore: (goal) => {
        void (async () => {
          try {
            await updateWalletStatus(goal.id, true, context);
          } catch (err) {
            toast.error(walletErrorMessage(err, 'No se pudo restaurar la meta'));
            return;
          }
          toast.success('Meta restaurada');
          await reload();
        })();
      },
    };
  }, [context, reload]);

  const goal = dialog?.goal;
  const isShown = (kind: DialogKind) => isOpen && dialog?.kind === kind;

  const archive = async (target: GoalWallet) => {
    await updateWalletStatus(target.id, false, context);
    toast.success('Meta archivada');
    await reload();
  };

  const handleClose = async (action: GoalCloseAction, target: GoalWallet) => {
    if (action === 'archive') {
      await archive(target);
      return;
    }
    await deleteWallet(target.id, context);
    toast.success('Meta eliminada');
    if (onDeleted) onDeleted();
    else await reload();
  };

  const handleTransferred = async (current: OpenDialog) => {
    const fresh = await reload();
    if (!current.afterTransfer) return;
    const updated = fresh?.find((wallet) => wallet.id === current.goal.id);
    if (!updated) return;
    // Money left behind, or a delete: ask again with the new balance.
    if (current.afterTransfer === 'delete' || updated.amount > 0) {
      show({ kind: current.afterTransfer, goal: updated });
      return;
    }
    try {
      await archive(updated);
    } catch (err) {
      toast.error(walletErrorMessage(err, 'No se pudo archivar la meta'));
    }
  };

  const handleEdit = async (target: GoalWallet, data: WalletFormValues) => {
    setFormError(null);
    try {
      await updateWallet(
        target.id,
        { ...data, type: 'GOAL', include_in_liquidity: false },
        context,
      );
    } catch (err) {
      setFormError(walletErrorMessage(err, 'No se pudo guardar. Intenta de nuevo.'));
      throw err;
    }
    toast.success('Meta actualizada');
    setIsOpen(false);
    await reload();
  };

  const closeKind = dialog?.kind === 'delete' ? 'delete' : 'archive';

  const dialogs =
    dialog && goal ? (
      <>
        <WalletQuickIncomeDialog
          open={isShown('save')}
          onOpenChange={setIsOpen}
          walletId={goal.id}
          walletName={goal.name}
          context={context}
          onSuccess={async () => {
            await reload();
          }}
        />
        <WalletTransferDialog
          open={isShown('transfer')}
          onOpenChange={setIsOpen}
          wallets={wallets}
          defaultFromWalletId={goal.id}
          context={context}
          onSuccess={() => handleTransferred(dialog)}
        />
        <WalletBalanceDialog
          open={isShown('adjust')}
          onOpenChange={setIsOpen}
          walletId={goal.id}
          walletName={goal.name}
          currentAmount={goal.amount}
          context={context}
          onSuccess={() => void reload()}
        />
        <WalletForm
          key={goal.id}
          open={isShown('edit')}
          onOpenChange={setIsOpen}
          onSave={(data) => handleEdit(goal, data)}
          mode="edit"
          allowedTypes={['GOAL']}
          defaultValues={{
            name: goal.name,
            amount: goal.amount,
            credit_limit: null,
            temporary_credit_limit: null,
            type: 'GOAL',
            provider_icon_key: (goal.provider_icon_key ??
              null) as WalletFormValues['provider_icon_key'],
            active: goal.active,
            include_in_liquidity: false,
            cutoff_day: null,
            due_day: null,
            goal_amount: goal.goal_amount ?? null,
            goal_due_date: goal.goal_due_date ?? null,
            assignee_user_id: goal.assignee_user_id ?? null,
          }}
          error={formError}
        />
        <GoalCloseDialog
          key={`${goal.id}-${closeKind}`}
          open={isShown('archive') || isShown('delete')}
          onOpenChange={setIsOpen}
          goal={goal}
          action={closeKind}
          onTransfer={() => show({ kind: 'transfer', goal, afterTransfer: closeKind })}
          onConfirm={() => handleClose(closeKind, goal)}
        />
      </>
    ) : null;

  return { actions, dialogs };
};
