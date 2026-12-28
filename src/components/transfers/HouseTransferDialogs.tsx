'use client';

import { useEffect, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { HandCoins, Pencil, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog';
import { WalletSelect } from '@/components/glass/WalletSelect';
import { Money } from '@/components/money';
import {
  DateStepper,
  FormAmountHero,
  FormGroupedRow,
  GroupedRow,
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OVERLAY_ROW_INPUT_CLASS,
  OVERLAY_SECONDARY_BUTTON_CLASS,
  OverlayErrorBanner,
  OverlayHint,
  OverlayWarning,
} from '@/components/overlay/overlay-form';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import {
  transferBalanceChanges,
  transferNegativeWarnings,
  undoTransferCopy,
  wholeAmount,
  type TransferWallet,
} from '@/components/transfers/house-transfer-copy';
import { Button } from '@/components/ui/button';
import { Form, FormControl, FormField } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useFinanceContext } from '@/context/finance-context';
import { isGoalWalletType, isTransferableWalletType } from '@/domain/payment-method';
import {
  correctHouseTransfer,
  getHouseTransfer,
  receiveHouseTransfer,
  undoHouseTransfer,
} from '@/lib/api/house-transfers';
import { getPaymentMethodOptions } from '@/lib/api/wallets';
import { userFacingErrorMessage } from '@/lib/user-facing-error';
import { cn, formatCurrency, formatDate } from '@/lib/utils';
import {
  houseTransferFormSchema,
  type HouseTransferFormValues,
} from '@/schemas/house-transfer.schema';
import type { PaymentMethodOption } from '@/types/catalog';
import type { HouseTransferDetailDto } from '@/types/house-transfer';

type Step = 'view' | 'correct' | 'undo' | 'receive';

type HouseTransferDialogsProps = {
  transferId: number;
  open: boolean;
  onClose: () => void;
  /** After a correction, an undo or a receipt was saved. */
  onChanged: () => void;
};

const VALUE_CLASS = 'block min-w-0 text-right text-sm [overflow-wrap:anywhere]';

const toFormValues = (transfer: HouseTransferDetailDto): HouseTransferFormValues => ({
  amount: transfer.amount,
  date: transfer.date,
  note: transfer.note ?? '',
  userWalletId: transfer.personal?.walletId ?? null,
  houseWalletId: transfer.house?.walletId ?? null,
});

/** Active cash and debit wallets, the ones a transfer can use. */
const loadFundingWallets = async (type: 'user' | 'house', id: number) =>
  (await getPaymentMethodOptions({ type, id })).filter(
    (wallet) => isTransferableWalletType(wallet.type) && !isGoalWalletType(wallet.type),
  );

/** The wallet the transfer has stays in the menu even if it is archived or of another type. */
const withCurrent = (
  options: PaymentMethodOption[],
  current: TransferWallet | null,
): PaymentMethodOption[] =>
  current == null || options.some(({ id }) => id === current.walletId)
    ? options
    : [{ id: current.walletId, name: current.walletName, amount: current.balance }, ...options];

const toSelectable = (wallet: PaymentMethodOption) => ({
  id: wallet.id,
  name: wallet.name,
  isCard: false,
  providerIconKey: wallet.provider_icon_key ?? null,
  balance: wallet.amount,
});

const toTransferWallet = (
  options: PaymentMethodOption[],
  id: number | null,
): TransferWallet | null => {
  const wallet = options.find((option) => option.id === id);
  return wallet
    ? { walletId: wallet.id, walletName: wallet.name, balance: wallet.amount ?? 0 }
    : null;
};

/** A member-to-house transfer, from either side: what it is, plus Corregir, Deshacer and Recibir. */
export const HouseTransferDialogs = ({
  transferId,
  open,
  onClose,
  onChanged,
}: HouseTransferDialogsProps) => {
  const { context } = useFinanceContext();
  const [step, setStep] = useState<Step>('view');
  const [transfer, setTransfer] = useState<HouseTransferDetailDto | null>(null);
  const [wallets, setWallets] = useState<PaymentMethodOption[] | null>(null);
  const [ownWallets, setOwnWallets] = useState<PaymentMethodOption[]>([]);
  const [walletId, setWalletId] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isReceiving, setIsReceiving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const form = useForm<HouseTransferFormValues>({
    resolver: zodResolver(houseTransferFormSchema),
    defaultValues: { amount: 0, date: '', note: '', userWalletId: null, houseWalletId: null },
  });
  const [formAmount, formUserWalletId, formHouseWalletId] = useWatch({
    control: form.control,
    name: ['amount', 'userWalletId', 'houseWalletId'],
  });

  const forget = () => {
    setTransfer(null);
    setWallets(null);
    setOwnWallets([]);
    setWalletId(null);
    setLoadError(null);
    setError(null);
  };
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    // Cleared on opening, not on closing: the sheet keeps its content while it slides away.
    setWasOpen(open);
    if (open) {
      forget();
      setStep('view');
    }
  }

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const load = async () => {
      try {
        const loaded = await getHouseTransfer(transferId, context);
        const [funding, own] = await Promise.all([
          loaded.canReceive || loaded.canChange
            ? loadFundingWallets('house', loaded.houseId)
            : [],
          loaded.canChange ? loadFundingWallets('user', loaded.userId) : [],
        ]);
        if (cancelled) return;
        form.reset(toFormValues(loaded));
        setWallets(withCurrent(funding, loaded.house));
        setOwnWallets(withCurrent(own, loaded.personal));
        setWalletId(funding.length === 1 ? funding[0].id : null);
        setTransfer(loaded);
      } catch (err) {
        if (!cancelled) {
          setLoadError(userFacingErrorMessage(err, 'No se pudo cargar la transferencia.'));
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [attempt, context, form, open, transferId]);

  const goTo = (next: Step) => {
    setError(null);
    setStep(next);
  };
  const closeWhenDone = (nextOpen: boolean) => {
    if (!nextOpen) onClose();
  };
  const retry = () => {
    forget();
    setAttempt((count) => count + 1);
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
    onClose();
    onChanged();
  };

  const handleCorrect = async (values: HouseTransferFormValues) => {
    if (transfer == null) return;
    const before = toFormValues(transfer);
    const changes = {
      ...(values.amount !== before.amount ? { amount: values.amount } : {}),
      ...(values.date !== before.date ? { date: values.date } : {}),
      ...(values.note !== before.note ? { note: values.note } : {}),
      ...(values.userWalletId != null && values.userWalletId !== before.userWalletId
        ? { user_wallet_id: values.userWalletId }
        : {}),
      ...(values.houseWalletId != null && values.houseWalletId !== before.houseWalletId
        ? { house_wallet_id: values.houseWalletId }
        : {}),
    };
    if (Object.keys(changes).length === 0) {
      onClose();
      return;
    }
    await run(
      () => correctHouseTransfer(transferId, { version: transfer.version, ...changes }, context),
      'Transferencia corregida.',
      'No se pudo corregir la transferencia.',
    );
  };

  const handleUndo = async () => {
    if (transfer == null) return;
    await run(
      () => undoHouseTransfer(transferId, transfer.version, context),
      'Transferencia deshecha.',
      'No se pudo deshacer la transferencia.',
    );
  };

  const handleReceive = async () => {
    if (walletId == null) return;
    setIsReceiving(true);
    await run(
      () => receiveHouseTransfer(transferId, walletId, context),
      'Transferencia recibida.',
      'No se pudo recibir la transferencia.',
    );
    setIsReceiving(false);
  };

  const isIncome = context.type === 'house';
  const isSaving = form.formState.isSubmitting;
  const target = {
    amount: Number(formAmount) || 0,
    personal: toTransferWallet(ownWallets, formUserWalletId),
    house: toTransferWallet(wallets ?? [], formHouseWalletId),
  };
  const balanceChanges = transfer ? transferBalanceChanges(transfer, target) : [];
  const negativeWarnings = transfer ? transferNegativeWarnings(transfer, target) : [];
  const receiver = wallets?.find(({ id }) => id === walletId) ?? null;

  return (
    <>
      <ResponsiveOverlay
        open={open && step === 'view'}
        onOpenChange={closeWhenDone}
        title="Transferencia a la casa"
        description={
          transfer
            ? `${formatCurrency(transfer.amount)} de ${transfer.userName} para ${transfer.houseName}, ${formatDate(transfer.date)}`
            : 'Datos de la transferencia.'
        }
        dismissLabel="Cerrar"
      >
        <div className="flex min-w-0 flex-col gap-3">
          {loadError ? (
            <>
              <OverlayErrorBanner>{loadError}</OverlayErrorBanner>
              <Button type="button" className={OVERLAY_PRIMARY_BUTTON_CLASS} onClick={retry}>
                Reintentar
              </Button>
            </>
          ) : transfer == null ? (
            <OverlayHint role="status">Cargando…</OverlayHint>
          ) : (
            <>
              <div className="space-y-1 px-1 text-center">
                <Money
                  value={isIncome ? transfer.amount : -transfer.amount}
                  size="hero"
                  tone={isIncome ? 'positive' : 'negative'}
                  className="block"
                />
                {transfer.note ? (
                  <p className="text-body font-medium text-foreground [overflow-wrap:anywhere]">
                    {transfer.note}
                  </p>
                ) : null}
              </div>

              <div className={OVERLAY_GROUPED_CARD_CLASS}>
                <GroupedRow label="Fecha">
                  <span className={VALUE_CLASS}>{formatDate(transfer.date)}</span>
                </GroupedRow>
                <GroupedRow label="De">
                  <span className={VALUE_CLASS}>
                    {transfer.personal
                      ? `${transfer.userName} · ${transfer.personal.walletName}`
                      : transfer.userName}
                  </span>
                </GroupedRow>
                <GroupedRow label="Para">
                  <span className={VALUE_CLASS}>
                    {transfer.house
                      ? `${transfer.houseName} · ${transfer.house.walletName}`
                      : transfer.houseName}
                  </span>
                </GroupedRow>
              </div>

              {transfer.canReceive ? (
                <OverlayHint>
                  Este dinero todavía no entra a ninguna billetera de la casa.
                </OverlayHint>
              ) : null}
              {transfer.lockedReason ? (
                <OverlayHint role="status">{transfer.lockedReason}</OverlayHint>
              ) : null}

              {transfer.canReceive ? (
                <Button
                  type="button"
                  className={OVERLAY_PRIMARY_BUTTON_CLASS}
                  onClick={() => goTo('receive')}
                >
                  <HandCoins aria-hidden />
                  Recibir en la casa
                </Button>
              ) : null}
              {transfer.canChange ? (
                <>
                  <Button
                    type="button"
                    variant={transfer.canReceive ? 'ghost' : 'default'}
                    className={
                      transfer.canReceive
                        ? OVERLAY_SECONDARY_BUTTON_CLASS
                        : OVERLAY_PRIMARY_BUTTON_CLASS
                    }
                    onClick={() => goTo('correct')}
                  >
                    <Pencil aria-hidden />
                    Corregir
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className={cn(
                      OVERLAY_SECONDARY_BUTTON_CLASS,
                      'text-destructive hover:text-destructive',
                    )}
                    onClick={() => goTo('undo')}
                  >
                    <Undo2 aria-hidden />
                    Deshacer
                  </Button>
                </>
              ) : null}
            </>
          )}
        </div>
      </ResponsiveOverlay>

      <ResponsiveOverlay
        open={open && step === 'correct'}
        onOpenChange={closeWhenDone}
        title="Corregir transferencia"
        description="Cambia el monto, la fecha, la nota o las billeteras en tu cuenta y en la casa."
        busy={isSaving}
      >
        <Form {...form}>
          <form onSubmit={form.handleSubmit(handleCorrect)} className="flex flex-col gap-3">
            {error ? <OverlayErrorBanner>{error}</OverlayErrorBanner> : null}
            <FormField
              control={form.control}
              name="amount"
              render={({ field }) => (
                <FormAmountHero value={field.value} onChange={field.onChange} />
              )}
            />
            <div className={OVERLAY_GROUPED_CARD_CLASS}>
              <FormField
                control={form.control}
                name="note"
                render={({ field }) => (
                  <FormGroupedRow label="Nota">
                    <FormControl>
                      <Input
                        placeholder="Ej. renta, súper"
                        autoCapitalize="sentences"
                        autoComplete="off"
                        enterKeyHint="done"
                        spellCheck
                        className={OVERLAY_ROW_INPUT_CLASS}
                        {...field}
                      />
                    </FormControl>
                  </FormGroupedRow>
                )}
              />
              <FormField
                control={form.control}
                name="date"
                render={({ field }) => (
                  <FormGroupedRow label="Fecha">
                    <DateStepper value={field.value} onChange={field.onChange} />
                  </FormGroupedRow>
                )}
              />
            </div>
            {ownWallets.length > 0 ? (
              <FormField
                control={form.control}
                name="userWalletId"
                render={({ field }) => (
                  <WalletSelect
                    label="Sale de"
                    wallets={ownWallets.map(toSelectable)}
                    value={field.value}
                    onChange={field.onChange}
                    showInfo={false}
                  />
                )}
              />
            ) : null}
            {transfer && transfer.personal == null && formUserWalletId == null ? (
              <OverlayHint>
                No salió de ninguna billetera tuya. Elige una solo si falta descontarle el dinero.
              </OverlayHint>
            ) : null}
            {wallets && wallets.length > 0 ? (
              <FormField
                control={form.control}
                name="houseWalletId"
                render={({ field }) => (
                  <WalletSelect
                    label="Entra a"
                    wallets={wallets.map(toSelectable)}
                    value={field.value}
                    onChange={field.onChange}
                    showInfo={false}
                  />
                )}
              />
            ) : null}
            {negativeWarnings.map((warning) => (
              <OverlayWarning key={warning}>{warning}</OverlayWarning>
            ))}
            <OverlayHint role="status">
              {balanceChanges.length > 0
                ? balanceChanges.join(' ')
                : 'Se corrige en tu cuenta y en la casa. Con otra fecha, pasa a la quincena de ese día.'}
            </OverlayHint>
            <Button
              type="submit"
              disabled={isSaving}
              aria-busy={isSaving}
              className={OVERLAY_PRIMARY_BUTTON_CLASS}
            >
              {isSaving ? 'Guardando…' : 'Guardar'}
            </Button>
          </form>
        </Form>
      </ResponsiveOverlay>

      <ResponsiveOverlay
        open={open && step === 'receive'}
        onOpenChange={closeWhenDone}
        title="Recibir en la casa"
        description="Elige la billetera de la casa donde entra el dinero."
        busy={isReceiving}
      >
        <div className="flex min-w-0 flex-col gap-3">
          {error ? <OverlayErrorBanner>{error}</OverlayErrorBanner> : null}
          {wallets?.length === 0 ? (
            <OverlayHint role="status">
              La casa no tiene una billetera activa de efectivo o débito. Agrega una en Billeteras.
            </OverlayHint>
          ) : (
            <WalletSelect
              label="Billetera de la casa"
              wallets={(wallets ?? []).map(toSelectable)}
              value={walletId}
              onChange={setWalletId}
              showInfo={false}
            />
          )}
          {transfer && receiver ? (
            <OverlayHint role="status">
              {`Entran ${wholeAmount(transfer.amount)}: ${receiver.name} pasa de ${wholeAmount(receiver.amount ?? 0)} a ${wholeAmount((receiver.amount ?? 0) + transfer.amount)}.`}
            </OverlayHint>
          ) : null}
          <Button
            type="button"
            disabled={walletId == null || isReceiving}
            aria-busy={isReceiving}
            className={OVERLAY_PRIMARY_BUTTON_CLASS}
            onClick={() => void handleReceive()}
          >
            {isReceiving ? 'Recibiendo…' : 'Recibir'}
          </Button>
        </div>
      </ResponsiveOverlay>

      <ConfirmDeleteDialog
        open={open && step === 'undo'}
        onOpenChange={closeWhenDone}
        onConfirm={handleUndo}
        title="Deshacer transferencia"
        description={transfer ? undoTransferCopy(transfer) : ''}
        itemName={
          transfer
            ? `${transfer.note ?? 'Transferencia a la casa'} · ${formatCurrency(transfer.amount)}`
            : undefined
        }
        error={error}
        confirmLabel="Deshacer"
        loadingLabel="Deshaciendo…"
      />
    </>
  );
};
