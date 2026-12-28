'use client';

import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ToggleField } from '@/components/ui/toggle';
import { createWalletTransfer } from '@/lib/api/wallets';
import { todayCalendarDate } from '@/lib/calendar-dates';
import { isGoalWalletType, isTransferableWalletType } from '@/domain/payment-method';
import { wholeAmount } from '@/lib/money';
import { cn, formatCurrency } from '@/lib/utils';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import {
  AmountRow,
  DateStepper,
  GroupedRow,
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OVERLAY_ROW_INPUT_CLASS,
  OVERLAY_ROW_TRIGGER_CLASS,
  OverlayErrorBanner,
  OverlayHint,
  OverlaySectionLabel,
  OverlayWarning,
} from '@/components/overlay/overlay-form';
import { walletErrorMessage } from '@/components/wallets/wallet-error-copy';
import type { FinanceContextType } from '@/types/finance-context';

export type WalletTransferOption = {
  id: number;
  name: string;
  type: string;
  amount: number;
  active: boolean;
};

export type WalletTransferDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  wallets: WalletTransferOption[];
  /** Pre-select source wallet when opened from a card/detail. */
  defaultFromWalletId?: number | null;
  /** Pre-select the destination (e.g. "Ahorrar" on a goal). */
  defaultToWalletId?: number | null;
  context: FinanceContextType;
  onSuccess: () => Promise<void> | void;
};

const DIALOG_DESCRIPTION =
  'Mueve saldo entre tus billeteras y metas. No crea ingresos ni gastos en el panel.';

const WALLET_TRIGGER_CLASS = 'data-[size=default]:h-auto data-[size=default]:min-h-11';

/** Chosen wallet inside a row: the name gives way, the balance never does. */
const WalletLine = ({ wallet }: { wallet: WalletTransferOption }) => (
  <span className="flex min-w-0 flex-col items-start text-left leading-tight">
    <span className="max-w-full truncate text-sm font-medium" title={wallet.name}>
      {wallet.name}
    </span>
    <span className="text-caption tabular-nums text-muted-foreground">
      {formatCurrency(wallet.amount)}
    </span>
  </span>
);

/** Menu of both selects: wallets first, goals in their own group. */
const WalletOptions = ({ wallets }: { wallets: WalletTransferOption[] }) => {
  const groups = [
    { label: 'Efectivo y débito', items: wallets.filter((w) => !isGoalWalletType(w.type)) },
    { label: 'Metas', items: wallets.filter((w) => isGoalWalletType(w.type)) },
  ].filter((group) => group.items.length > 0);

  return (
    <SelectContent>
      {groups.map((group) => (
        <SelectGroup key={group.label}>
          <SelectLabel>{group.label}</SelectLabel>
          {group.items.map((w) => (
            <SelectItem key={w.id} value={String(w.id)} className="min-h-11 py-2">
              <WalletLine wallet={w} />
            </SelectItem>
          ))}
        </SelectGroup>
      ))}
    </SelectContent>
  );
};

const WalletTransferDialog = ({
  open,
  onOpenChange,
  wallets,
  defaultFromWalletId = null,
  defaultToWalletId = null,
  context,
  onSuccess,
}: WalletTransferDialogProps) => {
  const fundingWallets = useMemo(
    () =>
      wallets.filter((w) => w.active && isTransferableWalletType(w.type)),
    [wallets],
  );

  const [amount, setAmount] = useState('');
  const [fromWalletId, setFromWalletId] = useState<string>('');
  const [toWalletId, setToWalletId] = useState<string>('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(todayCalendarDate());
  const [addFee, setAddFee] = useState(false);
  const [feeAmount, setFeeAmount] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmNegativeOpen, setConfirmNegativeOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    setAmount('');
    setNote('');
    setDate(todayCalendarDate());
    setAddFee(false);
    setFeeAmount('');
    setConfirmNegativeOpen(false);
    setError(null);

    const preferredFrom =
      defaultFromWalletId != null &&
      fundingWallets.some((w) => w.id === defaultFromWalletId)
        ? defaultFromWalletId
        : fundingWallets.find(
            (w) => w.id !== defaultToWalletId && !isGoalWalletType(w.type),
          )?.id ?? fundingWallets.find((w) => w.id !== defaultToWalletId)?.id;
    setFromWalletId(preferredFrom != null ? String(preferredFrom) : '');
    // The destination is only preset when the caller names it (Ahorrar on a goal).
    setToWalletId(
      defaultToWalletId != null &&
        fundingWallets.some((w) => w.id === defaultToWalletId)
        ? String(defaultToWalletId)
        : '',
    );
  }, [open, defaultFromWalletId, defaultToWalletId, fundingWallets]);

  const fromWallet = fundingWallets.find((w) => String(w.id) === fromWalletId);
  const toWallet = fundingWallets.find((w) => String(w.id) === toWalletId);
  const toOptions = fundingWallets.filter((w) => String(w.id) !== fromWalletId);
  const fromLocked = defaultFromWalletId != null;

  const parsedAmount = Number(amount.replace(/[,\s]/g, '')) || 0;
  const parsedFee =
    addFee ? Number(feeAmount.replace(/[,\s]/g, '')) || 0 : 0;
  const sourceDebit = parsedAmount + parsedFee;
  const wouldGoNegative =
    fromWallet != null && fromWallet.amount < sourceDebit && sourceDebit > 0;
  const fromIsGoal = fromWallet != null && isGoalWalletType(fromWallet.type);
  const goalExceedsSaved = fromIsGoal && wouldGoNegative;

  const validate = (): string | null => {
    if (parsedAmount <= 0) return 'Escribe el monto a transferir.';
    if (!fromWallet) return 'Elige de qué billetera sale el dinero.';
    if (!toWallet) return 'Elige a qué billetera llega el dinero.';
    if (addFee && parsedFee <= 0) return 'Escribe la comisión o quítala.';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return 'Elige una fecha válida.';
    return null;
  };

  const submitTransfer = async () => {
    try {
      setSubmitting(true);
      setError(null);
      await createWalletTransfer(
        {
          from_wallet_id: Number(fromWalletId),
          to_wallet_id: Number(toWalletId),
          amount: parsedAmount,
          fee_amount: parsedFee,
          note: note.trim() || null,
          transferred_at: date,
          exclude_from_report: true,
        },
        context,
      );
      toast.success('Transferencia registrada');
      onOpenChange(false);
      await onSuccess();
    } catch (err) {
      setError(walletErrorMessage(err, 'No se pudo transferir. Intenta de nuevo.'));
    } finally {
      setSubmitting(false);
      setConfirmNegativeOpen(false);
    }
  };

  const handleSubmitClick = () => {
    const problem = validate();
    setError(problem);
    if (problem || goalExceedsSaved) return;
    if (wouldGoNegative) {
      setConfirmNegativeOpen(true);
      return;
    }
    void submitTransfer();
  };

  const canTransfer = fundingWallets.length >= 2;
  const savingInto = wallets.find((w) => w.id === defaultToWalletId);

  const renderFormBody = (
    handleSelectOpenChange: (nextOpen: boolean) => void,
  ) => (
    <div className="flex flex-col gap-3">
      {!canTransfer ? (
        <OverlayHint>
          {savingInto
            ? `Para ahorrar en ${savingInto.name} necesitas otra cuenta de donde sacar el dinero. Agrega o activa una billetera de efectivo o débito.`
            : 'Necesitas al menos dos billeteras activas de efectivo o débito, o una meta, para transferir.'}
        </OverlayHint>
      ) : (
        <>
          <div className={OVERLAY_GROUPED_CARD_CLASS}>
            <AmountRow
              id="wallet-transfer-amount"
              value={parsedAmount}
              onChange={(val) => {
                setAmount(val === 0 ? '' : String(val));
                setError(null);
              }}
              disabled={submitting}
              ariaLabel="Monto a transferir"
            />

            <GroupedRow label="Desde">
              {fromLocked && fromWallet ? (
                <div className="flex min-h-11 items-center">
                  <WalletLine wallet={fromWallet} />
                </div>
              ) : (
                <Select
                  value={fromWalletId}
                  onOpenChange={handleSelectOpenChange}
                  onValueChange={(value) => {
                    setFromWalletId(value);
                    setError(null);
                    if (toWalletId === value) setToWalletId('');
                  }}
                  disabled={submitting}
                >
                  <SelectTrigger
                    aria-label="Billetera origen"
                    className={cn(OVERLAY_ROW_TRIGGER_CLASS, WALLET_TRIGGER_CLASS)}
                  >
                    <SelectValue placeholder="Elige una billetera">
                      {fromWallet ? <WalletLine wallet={fromWallet} /> : null}
                    </SelectValue>
                  </SelectTrigger>
                  <WalletOptions wallets={fundingWallets} />
                </Select>
              )}
            </GroupedRow>

            <GroupedRow label="Hacia">
              <Select
                value={toWalletId}
                onOpenChange={handleSelectOpenChange}
                onValueChange={(value) => {
                  setToWalletId(value);
                  setError(null);
                }}
                disabled={submitting}
              >
                <SelectTrigger
                  aria-label="Billetera destino"
                  className={cn(OVERLAY_ROW_TRIGGER_CLASS, WALLET_TRIGGER_CLASS)}
                >
                  <SelectValue placeholder="Elige una billetera">
                    {toWallet ? <WalletLine wallet={toWallet} /> : null}
                  </SelectValue>
                </SelectTrigger>
                <WalletOptions wallets={toOptions} />
              </Select>
            </GroupedRow>

            <GroupedRow label="Nota">
              <Input
                id="wallet-transfer-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Opcional"
                disabled={submitting}
                className={OVERLAY_ROW_INPUT_CLASS}
                autoCapitalize="sentences"
                enterKeyHint="next"
              />
            </GroupedRow>

            <GroupedRow label="Fecha">
              <DateStepper value={date} onChange={setDate} disabled={submitting} />
            </GroupedRow>
          </div>

          {error ? <OverlayErrorBanner>{error}</OverlayErrorBanner> : null}
          {wouldGoNegative && !fromIsGoal && fromWallet ? (
            <OverlayWarning>
              {fromWallet.name} tiene {wholeAmount(fromWallet.amount)} y quedará en{' '}
              {wholeAmount(fromWallet.amount - sourceDebit)}.
            </OverlayWarning>
          ) : null}
          {goalExceedsSaved ? (
            <OverlayErrorBanner>
              El monto no puede ser mayor al ahorro de la meta.
            </OverlayErrorBanner>
          ) : null}
          {fromIsGoal && fromWallet ? (
            <OverlayHint>
              Máximo ahorrado:{' '}
              <span className="font-sans tabular-nums text-foreground">
                {formatCurrency(fromWallet.amount)}
              </span>
            </OverlayHint>
          ) : null}

          <ToggleField
            label="Agregar comisión"
            checked={addFee}
            onCheckedChange={(checked) => {
              setAddFee(checked);
              if (!checked) setFeeAmount('');
            }}
            disabled={submitting}
            layout="row"
            className="px-3"
          />

          {addFee ? (
            <>
              <OverlaySectionLabel>Comisión</OverlaySectionLabel>
              <div className={OVERLAY_GROUPED_CARD_CLASS}>
                <AmountRow
                  id="wallet-transfer-fee"
                  value={parsedFee}
                  onChange={(val) => setFeeAmount(val === 0 ? '' : String(val))}
                  disabled={submitting}
                  enterKeyHint="done"
                  ariaLabel="Comisión de transferencia"
                />
              </div>
              {parsedAmount > 0 ? (
                <OverlayHint>
                  Origen descuenta{' '}
                  <span className="font-sans tabular-nums text-foreground">
                    {formatCurrency(sourceDebit)}
                  </span>
                  ; destino recibe{' '}
                  <span className="font-sans tabular-nums text-foreground">
                    {formatCurrency(parsedAmount)}
                  </span>
                  .
                </OverlayHint>
              ) : null}
            </>
          ) : null}
        </>
      )}

      <Button
        type="button"
        onClick={handleSubmitClick}
        disabled={submitting || !canTransfer || goalExceedsSaved}
        className={OVERLAY_PRIMARY_BUTTON_CLASS}
      >
        {submitting ? 'Transfiriendo…' : 'Transferir'}
      </Button>
    </div>
  );

  return (
    <>
      <ResponsiveOverlay
        open={open}
        onOpenChange={onOpenChange}
        title="Transferir saldo"
        description={DIALOG_DESCRIPTION}
        busy={submitting}
      >
        {({ handleSelectOpenChange }) =>
          open ? renderFormBody(handleSelectOpenChange) : null
        }
      </ResponsiveOverlay>

      <ConfirmDeleteDialog
        open={confirmNegativeOpen}
        onOpenChange={setConfirmNegativeOpen}
        onConfirm={submitTransfer}
        title="Saldo insuficiente"
        description={
          fromWallet
            ? `${fromWallet.name} tiene ${wholeAmount(fromWallet.amount)} y se descontarán ${formatCurrency(sourceDebit)}. El saldo quedará negativo. ¿Continuar?`
            : 'El saldo de origen quedará negativo. ¿Continuar?'
        }
        confirmLabel="Transferir de todos modos"
        loadingLabel="Transfiriendo…"
        tone="default"
        busy={submitting}
      />
    </>
  );
};

export default WalletTransferDialog;
