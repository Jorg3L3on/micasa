'use client';

import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { AuditHistoryOverlay } from '@/components/audit/AuditHistoryOverlay';
import { InstallmentForm } from '@/components/loans/dialogs/InstallmentForm';
import { LenderMergeForm, LenderSplitForm } from '@/components/loans/dialogs/LenderOrganize';
import { LenderPayForm } from '@/components/loans/dialogs/LenderPayForm';
import { confirmTitle, LoanConfirm } from '@/components/loans/dialogs/LoanConfirm';
import { LenderCreateForm, LoanCreateForm } from '@/components/loans/dialogs/LoanCreateForm';
import { LoanDetail, LoanMenu } from '@/components/loans/dialogs/LoanDetail';
import { LoanEditForm } from '@/components/loans/dialogs/LoanEditForm';
import { LoanHistory, UndoPaymentForm } from '@/components/loans/dialogs/LoanHistory';
import { MonthPayForm } from '@/components/loans/dialogs/MonthPayForm';
import { PayoffDone } from '@/components/loans/dialogs/PayoffDone';
import { PayoffForm } from '@/components/loans/dialogs/PayoffForm';
import {
  LoanDialogsProvider,
  type LoanDialog,
  type LoanDialogData,
  type LoanDialogsApi,
} from '@/components/loans/dialogs/loan-dialogs-context';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import { formatMonthPhrase } from '@/lib/calendar-dates';

type LoanDialogsProps = LoanDialogData & {
  /** Open dialogs, the last one on screen. */
  stack: readonly LoanDialog[];
  onStackChange: (update: (stack: readonly LoanDialog[]) => readonly LoanDialog[]) => void;
  onRefresh: () => Promise<void>;
};

type DialogView = {
  title: string;
  description: string;
  body: ReactNode;
  /** Only shows information: "Cerrar" instead of "Cancelar". */
  readOnly?: boolean;
  hideHeader?: boolean;
  action?: ReactNode;
};

/** What a dialog shows, or null when its loan or lender is gone. */
const resolveView = (
  dialog: LoanDialog,
  { loans, lenders, todayYmd }: LoanDialogData,
): DialogView | null => {
  const loanOf = (id: number | undefined) => loans.find((row) => row.id === id);
  const lenderOf = (id: number | null) => lenders.find((row) => row.id === id);

  switch (dialog.kind) {
    case 'create':
      return {
        title: 'Agregar préstamo',
        description: 'Quién te prestó, cuánto pagas y desde cuándo.',
        body: <LoanCreateForm lenderId={dialog.lenderId} />,
      };
    case 'lender':
      return {
        title: 'Agregar prestamista',
        description: 'El banco, tienda o persona a quien le debes.',
        body: <LenderCreateForm />,
      };
    case 'month':
      return {
        title: `Pagar ${formatMonthPhrase(Number(todayYmd.slice(5, 7)))}`,
        description: 'Paga juntas todas las cuotas del mes.',
        body: <MonthPayForm external={dialog.external} />,
      };
    case 'detail': {
      const loan = loanOf(dialog.loanId);
      return loan
        ? {
            title: 'Detalle del préstamo',
            description: `Lo que falta de ${loan.name} y su calendario de pagos.`,
            body: <LoanDetail loan={loan} />,
            readOnly: true,
            action: <LoanMenu loan={loan} />,
          }
        : null;
    }
    case 'installment': {
      const loan = loanOf(dialog.loanId);
      const payment = loan?.payments?.find((row) => row.id === dialog.paymentId);
      return loan && payment
        ? {
            title: `Cuota ${payment.sequence} de ${loan.paymentCount}`,
            description: `Registra qué pasó con esta cuota de ${loan.name}.`,
            body: <InstallmentForm loan={loan} payment={payment} />,
          }
        : null;
    }
    case 'edit': {
      const loan = loanOf(dialog.loanId);
      return loan
        ? {
            title: 'Editar préstamo',
            description: `Cambia los datos de ${loan.name} sin mover sus cuotas.`,
            body: <LoanEditForm loan={loan} />,
          }
        : null;
    }
    case 'confirm': {
      const loan = loanOf(dialog.loanId);
      return loan
        ? {
            title: confirmTitle(dialog.action, loan),
            description: 'Confirma antes de seguir.',
            body: <LoanConfirm action={dialog.action} loan={loan} />,
            hideHeader: true,
          }
        : null;
    }
    case 'history':
      return {
        title: 'Historial',
        description: 'Los pagos que ya hiciste, del más nuevo al más viejo.',
        body: (
          <LoanHistory lender={lenderOf(dialog.lenderId) ?? null} loanId={dialog.loanId} />
        ),
        readOnly: true,
      };
    default:
      break;
  }

  const lender = lenderOf(dialog.lenderId);
  if (!lender) return null;
  switch (dialog.kind) {
    case 'undo': {
      const payment = lender.recentPayments?.[0];
      return payment
        ? {
            title: payment.payoff ? 'Deshacer liquidación' : 'Deshacer pago',
            description: `Regresa el último pago a ${lender.name}.`,
            body: <UndoPaymentForm lender={lender} payment={payment} />,
          }
        : null;
    }
    case 'pay':
      return {
        title: `Pagar a ${lender.name}`,
        description: 'Un solo pago para las cuotas que tocan.',
        body: <LenderPayForm lender={lender} />,
      };
    case 'payoff':
      return {
        title: 'Liquidar',
        description: 'Cierra el préstamo hoy por lo que te pidan.',
        body: <PayoffForm lender={lender} loanId={dialog.loanId} />,
      };
    case 'payoffDone':
      return {
        title: 'Préstamo liquidado',
        description: 'Lo que ahorraste y lo que te falta.',
        body: (
          <PayoffDone
            lender={lender}
            lenderPaymentId={dialog.lenderPaymentId}
            outcome={dialog.outcome}
          />
        ),
        hideHeader: true,
      };
    case 'merge':
      return {
        title: 'Fusionar',
        description: `Junta ${lender.name} con otro prestamista.`,
        body: <LenderMergeForm lender={lender} />,
      };
    case 'split':
      return {
        title: 'Separar contratos',
        description: `Mueve contratos de ${lender.name} a otro prestamista.`,
        body: <LenderSplitForm lender={lender} />,
      };
  }
};

const scrollToTop = (node: HTMLDivElement | null) => {
  const scroller = node?.closest('[data-slot="dialog-content"], .overflow-y-auto');
  if (scroller) scroller.scrollTop = 0;
};

const lastOf = (stack: readonly LoanDialog[]): LoanDialog | null => stack.at(-1) ?? null;

/** One window for every loan dialog: the content changes, the window stays. */
export default function LoanDialogs({
  stack,
  onStackChange,
  onRefresh,
  ...data
}: LoanDialogsProps) {
  const [busy, setBusy] = useState(false);
  const [changes, setChanges] = useState<
    { type: 'Loan' | 'Lender'; id: number; name: string; open: boolean } | null
  >(null);
  const current = lastOf(stack);
  // Keeps the last content while the window closes.
  const [shown, setShown] = useState<LoanDialog | null>(current);
  if (current && current !== shown) setShown(current);
  const view = shown ? resolveView(shown, data) : null;

  const close = () => onStackChange(() => []);
  const back = () => onStackChange((rows) => rows.slice(0, -1));
  const api: LoanDialogsApi = {
    ...data,
    go: (dialog) => onStackChange((rows) => [...rows, dialog]),
    replace: (dialog) => onStackChange((rows) => [...rows.slice(0, -1), dialog]),
    back,
    close,
    finish: async (message, then = 'close') => {
      // Going back shows the loan again, so its new figures have to be there.
      if (then === 'back') await onRefresh();
      (then === 'back' ? back : close)();
      toast.success(message);
      if (then === 'close') await onRefresh();
    },
    refresh: onRefresh,
    showChanges: (entity) => {
      close();
      setChanges({ ...entity, open: true });
    },
    setBusy,
  };

  return (
    <LoanDialogsProvider value={api}>
      <ResponsiveOverlay
        open={current != null && view != null}
        onOpenChange={(open) => {
          if (!open) back();
        }}
        title={view?.title ?? ''}
        description={view?.description ?? ''}
        busy={busy}
        dismissLabel={stack.length > 1 ? 'Volver' : view?.readOnly ? 'Cerrar' : 'Cancelar'}
        headerAction={view?.action}
        hideHeader={view?.hideHeader}
      >
        <div key={shown ? JSON.stringify(shown) : 'none'} ref={scrollToTop} className="min-w-0">
          {view?.body}
        </div>
      </ResponsiveOverlay>
      {changes ? (
        <AuditHistoryOverlay
          open={changes.open}
          onOpenChange={(open) => setChanges({ ...changes, open })}
          entityType={changes.type}
          entityId={changes.id}
          title={`Cambios de ${changes.name}`}
        />
      ) : null}
    </LoanDialogsProvider>
  );
}
