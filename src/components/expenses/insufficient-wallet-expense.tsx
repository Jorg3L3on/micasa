'use client';

import { useEffect, useRef } from 'react';
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog';
import { wholeAmount } from '@/lib/money';
import { formatCurrency } from '@/lib/utils';

export const insufficientWalletExpenseMessage = (
  walletName: string,
  balance: number,
  amount: number,
) =>
  `${walletName} tiene ${wholeAmount(balance)}. Este gasto de ${formatCurrency(amount)} supera el saldo, así que no se descontará de esa billetera. Si continúas, el gasto se registra y el saldo no cambia.`;

export function InsufficientWalletExpenseNotice({
  walletName,
  balance,
  amount,
}: {
  walletName: string;
  balance: number;
  amount: number;
}) {
  return (
    <p
      role="status"
      className="rounded-lg border border-status-pending/30 bg-status-pending/10 px-3 py-2 text-xs leading-snug text-status-pending"
    >
      {walletName} tiene {wholeAmount(balance)}. Este gasto supera el saldo,
      así que no se descontará de esa billetera.
    </p>
  );
}

/**
 * The sheet rises where Guardar was, so the second tap of a double tap lands on
 * its button or its backdrop: neither counts as an answer.
 */
const DOUBLE_TAP_MS = 600;

export function InsufficientWalletExpenseDialog({
  open,
  onOpenChange,
  walletName,
  balance,
  amount,
  busy,
  onAccept,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  walletName: string;
  balance: number;
  amount: number;
  busy?: boolean;
  onAccept: () => void;
}) {
  const openedAtRef = useRef(0);
  useEffect(() => {
    if (open) openedAtRef.current = performance.now();
  }, [open]);
  const isDoubleTap = () => performance.now() - openedAtRef.current < DOUBLE_TAP_MS;

  return (
    <ConfirmDeleteDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && isDoubleTap()) return;
        onOpenChange(next);
      }}
      onConfirm={() => {
        if (isDoubleTap()) return;
        return onAccept();
      }}
      title="Saldo insuficiente"
      description={insufficientWalletExpenseMessage(walletName, balance, amount)}
      confirmLabel="Registrar sin descontar"
      loadingLabel="Guardando…"
      tone="default"
      busy={busy}
    />
  );
}
