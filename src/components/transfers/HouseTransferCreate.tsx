'use client';

import { useEffect, useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useSession } from 'next-auth/react';
import { toast } from 'sonner';
import {
  GroupedRow,
  OVERLAY_ROW_TRIGGER_CLASS,
  OVERLAY_SECONDARY_BUTTON_CLASS,
  OverlayErrorBanner,
  OverlayHint,
} from '@/components/overlay/overlay-form';
import {
  ResponsiveOverlay,
  useOverlaySelectOpenChange,
} from '@/components/overlay/responsive-overlay';
import {
  transferBalanceChanges,
  transferNegativeWarnings,
} from '@/components/transfers/house-transfer-copy';
import {
  loadFundingWallets,
  toTransferWallet,
} from '@/components/transfers/house-transfer-wallets';
import { HouseTransferDialogs } from '@/components/transfers/HouseTransferDialogs';
import { HouseTransferForm } from '@/components/transfers/HouseTransferForm';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useAppShell } from '@/context/app-shell-context';
import { useFinanceContext } from '@/context/finance-context';
import { createHouseTransfer } from '@/lib/api/house-transfers';
import { todayCalendarDate } from '@/lib/calendar-dates';
import { formatFortnightOrdinalTitle, getCalendarFortnightRefForYmd } from '@/lib/fortnight-calendar';
import { userFacingErrorMessage } from '@/lib/user-facing-error';
import {
  houseTransferFormSchema,
  type HouseTransferFormValues,
} from '@/schemas/house-transfer.schema';
import type { PaymentMethodOption } from '@/types/catalog';

/** Nothing has moved yet. */
const BEFORE = { amount: 0, personal: null, house: null };

type HouseOption = { id: number; name: string };

const HouseRow = ({
  houses,
  value,
  onChange,
}: {
  houses: readonly HouseOption[];
  value: number | null;
  onChange: (id: number) => void;
}) => {
  const onOpenChange = useOverlaySelectOpenChange();
  return (
    <GroupedRow label="Casa" htmlFor="house-transfer-house">
      <Select
        value={value != null ? String(value) : ''}
        onValueChange={(next) => {
          if (next) onChange(Number(next));
        }}
        onOpenChange={onOpenChange}
      >
        <SelectTrigger id="house-transfer-house" className={OVERLAY_ROW_TRIGGER_CLASS}>
          <SelectValue placeholder="Elige la casa" />
        </SelectTrigger>
        <SelectContent>
          {houses.map((house) => (
            <SelectItem key={house.id} value={String(house.id)}>
              {house.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </GroupedRow>
  );
};

type SheetProps = {
  open: boolean;
  onClose: () => void;
  onSaved: (transfer: { id: number; houseId: number }) => void;
};

/** One filled-in form: mounted again each time it opens. */
const HouseTransferSheet = ({ open, onClose, onSaved }: SheetProps) => {
  const { data: session } = useSession();
  const userId = Number(session?.user?.id) || null;
  const { context } = useFinanceContext();
  const { houses } = useAppShell();
  const [chosenHouseId, setChosenHouseId] = useState<number | null>(null);
  // With several houses and none on screen, the person picks: money must not go to a guess.
  const house =
    houses.find(({ id }) => id === (chosenHouseId ?? (context.type === 'house' ? context.id : 0))) ??
    (houses.length === 1 ? houses[0] : null);
  const houseId = house?.id ?? null;

  const [ownWallets, setOwnWallets] = useState<PaymentMethodOption[] | null>(null);
  const [houseSide, setHouseSide] = useState<{
    houseId: number;
    wallets: PaymentMethodOption[];
  } | null>(null);
  const houseWallets = houseSide?.houseId === houseId ? (houseSide?.wallets ?? null) : null;
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  /** Kept for every retry of this form, so the server makes one transfer. */
  const [submissionId] = useState(() => globalThis.crypto?.randomUUID?.());
  const isSending = useRef(false);

  const form = useForm<HouseTransferFormValues>({
    resolver: zodResolver(houseTransferFormSchema),
    defaultValues: {
      amount: 0,
      date: todayCalendarDate(),
      note: '',
      userWalletId: null,
      houseWalletId: null,
    },
  });
  const [amount, date, userWalletId, houseWalletId] = useWatch({
    control: form.control,
    name: ['amount', 'date', 'userWalletId', 'houseWalletId'],
  });

  useEffect(() => {
    if (!open || userId == null) return;
    let cancelled = false;
    const load = async () => {
      try {
        const [own, ofHouse] = await Promise.all([
          loadFundingWallets('user', userId),
          houseId != null ? loadFundingWallets('house', houseId) : null,
        ]);
        if (cancelled) return;
        setOwnWallets(own);
        if (own.length === 1) form.setValue('userWalletId', own[0].id);
        if (houseId != null && ofHouse) {
          setHouseSide({ houseId, wallets: ofHouse });
          form.setValue('houseWalletId', ofHouse.length === 1 ? ofHouse[0].id : null);
        }
      } catch (err) {
        console.error('Error loading the wallets of a transfer:', err);
        if (!cancelled) {
          setLoadError(userFacingErrorMessage(err, 'No se pudieron cargar las billeteras.'));
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [attempt, form, houseId, open, userId]);

  const chooseHouse = (id: number) => {
    setChosenHouseId(id);
    setLoadError(null);
    form.setValue('houseWalletId', null);
    form.clearErrors('houseWalletId');
  };

  const handleCreate = async (values: HouseTransferFormValues) => {
    if (userId == null || houseId == null || houseWallets == null || isSending.current) return;
    if (values.userWalletId == null) {
      form.setError('userWalletId', { message: 'Elige de qué billetera sale el dinero.' });
      return;
    }
    if (values.houseWalletId == null && houseWallets.length > 0) {
      form.setError('houseWalletId', { message: 'Elige a qué billetera de la casa entra.' });
      return;
    }
    isSending.current = true;
    setError(null);
    try {
      const { id } = await createHouseTransfer({
        amount: values.amount,
        user_id: userId,
        house_id: houseId,
        user_wallet_id: values.userWalletId,
        house_wallet_id: values.houseWalletId,
        date: values.date,
        note: values.note,
        submission_id: submissionId,
      });
      onSaved({ id, houseId });
    } catch (err) {
      console.error('Error creating a house transfer:', err);
      setError(userFacingErrorMessage(err, 'No se pudo guardar la transferencia.'));
      // Not after a save: the sheet still takes taps while it slides away.
      isSending.current = false;
    }
  };

  const target = {
    amount: Number(amount) || 0,
    personal: toTransferWallet(ownWallets ?? [], userWalletId),
    house: toTransferWallet(houseWallets ?? [], houseWalletId),
  };
  const withoutHouseWallets = houseWallets?.length === 0;
  const isComplete = target.personal != null && (target.house != null || withoutHouseWallets);
  const balanceChanges = isComplete ? transferBalanceChanges(BEFORE, target) : [];
  const { year, month, period } = getCalendarFortnightRefForYmd(date);

  return (
    <ResponsiveOverlay
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title="Transferir a la casa"
      description="Pasa dinero de una billetera tuya a la casa."
      busy={form.formState.isSubmitting}
    >
      {loadError ? (
        <div className="mb-3 flex flex-col gap-3">
          <OverlayErrorBanner>{loadError}</OverlayErrorBanner>
          <Button
            type="button"
            variant="ghost"
            className={OVERLAY_SECONDARY_BUTTON_CLASS}
            onClick={() => {
              setLoadError(null);
              setAttempt((count) => count + 1);
            }}
          >
            Reintentar
          </Button>
        </div>
      ) : null}
      <HouseTransferForm
        form={form}
        onSubmit={handleCreate}
        error={error}
        houseRow={
          houses.length > 1 ? (
            <HouseRow houses={houses} value={houseId} onChange={chooseHouse} />
          ) : null
        }
        dateNote={
          <OverlayHint role="status">
            {`Va a: ${formatFortnightOrdinalTitle(period, month, year)}, en tu cuenta y en la casa. Si esa quincena no existe, se crea.`}
          </OverlayHint>
        }
        ownWallets={ownWallets ?? []}
        houseWallets={houseWallets ?? []}
        ownWalletNote={
          ownWallets?.length === 0 ? (
            <OverlayHint role="status">
              No tienes una billetera activa de efectivo o débito en tu cuenta. Agrega una en
              Billeteras para poder transferir.
            </OverlayHint>
          ) : null
        }
        houseWalletNote={
          house && withoutHouseWallets ? (
            <OverlayHint role="status">
              {`${house.name} no tiene una billetera activa de efectivo o débito. Puedes guardar: el dinero queda pendiente hasta que la casa lo reciba en una.`}
            </OverlayHint>
          ) : null
        }
        warnings={target.personal ? transferNegativeWarnings(BEFORE, target) : []}
        summary={
          balanceChanges.length > 0
            ? balanceChanges.join(' ')
            : `Se guarda como gasto tuyo y como ingreso de ${house?.name ?? 'la casa'}.`
        }
        disabled={houseId == null || houseWallets == null || !ownWallets?.length}
      />
    </ResponsiveOverlay>
  );
};

type HouseTransferCreateProps = {
  open: boolean;
  /** Another value starts an empty form. */
  session: number;
  onClose: () => void;
  /** After it was saved, corrected or undone. */
  onChanged: () => void;
};

/** "Transferencia a la casa" of the "+" menu, plus the way to correct or undo what it just saved. */
export const HouseTransferCreate = ({
  open,
  session,
  onClose,
  onChanged,
}: HouseTransferCreateProps) => {
  const { context } = useFinanceContext();
  const [viewedId, setViewedId] = useState<number | null>(null);
  const [isViewing, setIsViewing] = useState(false);

  const handleSaved = ({ id, houseId }: { id: number; houseId: number }) => {
    onClose();
    // Another house than the one on screen cannot show it.
    const isVisible = context.type === 'user' || context.id === houseId;
    toast.success(
      'Transferencia guardada.',
      isVisible
        ? {
            action: {
              label: 'Ver',
              onClick: () => {
                setViewedId(id);
                setIsViewing(true);
              },
            },
          }
        : undefined,
    );
    onChanged();
  };

  return (
    <>
      <HouseTransferSheet key={session} open={open} onClose={onClose} onSaved={handleSaved} />
      {viewedId != null ? (
        <HouseTransferDialogs
          transferId={viewedId}
          open={isViewing}
          onClose={() => setIsViewing(false)}
          onChanged={onChanged}
        />
      ) : null}
    </>
  );
};
