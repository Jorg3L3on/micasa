'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import type { FinanceContextType } from '@/types/finance-context';
import { clientFetchFromApi } from '@/lib/api/client-fetch';
import { formatCurrency } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { walletErrorMessage } from '@/components/wallets/wallet-error-copy';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import {
  AmountRow,
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OverlayErrorBanner,
  OverlayHint,
  OverlayWarning,
} from '@/components/overlay/overlay-form';

const DETAIL_BALANCE_INPUT_ID = 'wallet-detail-balance-input';

export type WalletBalanceDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  walletId: number;
  walletName: string;
  currentAmount: number;
  context: FinanceContextType;
  /** Called after a successful PATCH with the persisted amount. */
  onSuccess: (newAmount: number) => void;
  /**
   * `credit`: saldo utilizado en TC / tienda (no crea movimientos).
   * `funding` (default): efectivo / débito.
   */
  variant?: 'funding' | 'credit';
  /** Si la tarjeta tiene límite, no permitir deuda mayor al límite. */
  creditLimit?: number | null;
};

/**
 * Shared overlay to adjust wallet balance / credit debt (Dialog desktop,
 * Sheet mobile). Used from wallet lists, strips, liquidity, and detail pages.
 */
export default function WalletBalanceDialog({
  open,
  onOpenChange,
  walletId,
  walletName,
  currentAmount,
  context,
  onSuccess,
  variant = 'funding',
  creditLimit = null,
}: WalletBalanceDialogProps) {
  /** Null until there is a value to save. */
  const [balanceInput, setBalanceInput] = useState<number | null>(null);
  const [savingBalance, setSavingBalance] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    // A negative balance is not a valid new value: the field starts empty.
    setBalanceInput(currentAmount < 0 ? null : currentAmount);
    setError(null);
  }, [open, currentAmount]);

  const isCredit = variant === 'credit';
  const dialogTitle = isCredit ? 'Ajustar deuda' : 'Ajustar saldo';
  const dialogDescription = isCredit
    ? `${walletName} — deuda actual en libros: ${formatCurrency(currentAmount)}. No registra movimientos ni pagos: solo alinea el saldo utilizado con el emisor si difiere de compras y pagos cargados en MiCasa.`
    : `${walletName} — saldo actual en libros: ${formatCurrency(currentAmount)}.`;
  const amountLabel = isCredit ? 'Nueva deuda' : 'Nuevo saldo';

  const handleSaveBalance = useCallback(async () => {
    const parsed = balanceInput;
    if (parsed == null || !Number.isFinite(parsed) || parsed < 0) {
      setError('Escribe un saldo de cero o más.');
      return;
    }

    if (
      isCredit &&
      creditLimit != null &&
      Number.isFinite(creditLimit) &&
      parsed > creditLimit
    ) {
      setError('La deuda no puede superar la línea de crédito.');
      return;
    }

    try {
      setSavingBalance(true);
      setError(null);
      await clientFetchFromApi(
        `/api/wallets?id=${walletId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ amount: parsed }),
        },
        context,
      );
      toast.success(isCredit ? 'Deuda actualizada' : 'Saldo actualizado');
      onSuccess(parsed);
      onOpenChange(false);
    } catch (err) {
      // The sheet stays open, so the typed amount is not lost.
      setError(walletErrorMessage(err, 'No se pudo actualizar el saldo. Intenta de nuevo.'));
    } finally {
      setSavingBalance(false);
    }
  }, [
    balanceInput,
    context,
    creditLimit,
    isCredit,
    onOpenChange,
    onSuccess,
    walletId,
  ]);

  return (
    <ResponsiveOverlay
      open={open}
      onOpenChange={onOpenChange}
      title={dialogTitle}
      description={dialogDescription}
      busy={savingBalance}
    >
      <div className="flex flex-col gap-3">
        <OverlayHint role="status">
          {walletName} —{' '}
          {isCredit ? 'deuda actual en libros' : 'saldo actual en libros'}:{' '}
          <span className="font-sans font-semibold tabular-nums text-foreground">
            {formatCurrency(currentAmount)}
          </span>
        </OverlayHint>

        <div className={OVERLAY_GROUPED_CARD_CLASS}>
          <AmountRow
            id={DETAIL_BALANCE_INPUT_ID}
            label={amountLabel}
            value={balanceInput ?? 0}
            onChange={(val) => {
              setBalanceInput(val);
              setError(null);
            }}
            disabled={savingBalance}
            enterKeyHint="done"
            ariaLabel={isCredit ? 'Nueva deuda utilizada' : 'Nuevo saldo'}
          />
        </div>

        {error ? <OverlayErrorBanner>{error}</OverlayErrorBanner> : null}
        {balanceInput === 0 && currentAmount !== 0 ? (
          <OverlayWarning>
            {isCredit ? 'La deuda' : 'El saldo'} quedará en {formatCurrency(0)}.
          </OverlayWarning>
        ) : null}

        {isCredit ? (
          <OverlayHint>
            No registra movimientos ni pagos: solo alinea el saldo utilizado con
            el emisor si difiere de compras y pagos cargados en MiCasa.
          </OverlayHint>
        ) : null}

        <Button
          type="button"
          onClick={handleSaveBalance}
          disabled={savingBalance || balanceInput == null}
          className={OVERLAY_PRIMARY_BUTTON_CLASS}
        >
          {savingBalance ? 'Guardando…' : 'Guardar'}
        </Button>
      </div>
    </ResponsiveOverlay>
  );
}
