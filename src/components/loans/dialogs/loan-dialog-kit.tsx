'use client';

import { useState, type ReactNode } from 'react';
import { useLoanDialogs } from '@/components/loans/dialogs/loan-dialogs-context';
import { LenderLogo, MONEY_CLASS } from '@/components/loans/loan-look';
import { nextDateText } from '@/components/loans/loan-text';
import {
  AURA_TAB_INDICATOR_CLASS,
  GLASS_TAB_ACTIVE_LABEL_CLASS,
} from '@/components/monthly/monthly-panel-shell';
import {
  DateStepper,
  GroupedRow,
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_ROW_INPUT_CLASS,
  OVERLAY_ROW_TRIGGER_CLASS,
} from '@/components/overlay/overlay-form';
import { useOverlaySelectOpenChange } from '@/components/overlay/responsive-overlay';
import { SegmentedControl, type SegmentedOption } from '@/components/segmented-control';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ToggleField } from '@/components/ui/toggle';
import { todayCalendarDate } from '@/lib/calendar-dates';
import { daysBetweenYmd } from '@/lib/finance/loan-list-summary';
import { wholeAmount } from '@/lib/money';
import { cn, formatCurrency } from '@/lib/utils';
import type { PaymentMethodOption } from '@/types/catalog';

/** Parts shared by the Préstamos dialogs. */

/** Wallet value for "each installment leaves its own wallet". */
export const EACH_LOAN_WALLET = 'each';

export type PayDraft = {
  walletId: string;
  paidAt: string;
  note: string;
  /** Already paid some other way: no wallet moves. */
  external: boolean;
};

export const usePayDraft = (walletId: string, external = false) => {
  const [draft, setDraft] = useState<PayDraft>(() => ({
    walletId,
    paidAt: todayCalendarDate(),
    note: '',
    external,
  }));
  const update = (change: Partial<PayDraft>) =>
    setDraft((current) => ({ ...current, ...change }));
  return [draft, update] as const;
};

/** The wallet these loans are paid from, when all of them share one. */
export const sharedWalletId = (
  loans: readonly { sourceWalletId: number | null; linkedWalletId: number | null }[],
  wallets: readonly PaymentMethodOption[],
): string => {
  const ids = new Set(
    loans.flatMap((loan) => loan.sourceWalletId ?? loan.linkedWalletId ?? []),
  );
  const [first] = ids;
  return ids.size === 1 && wallets.some((wallet) => wallet.id === first)
    ? String(first)
    : '';
};

/** Message when the chosen wallet cannot cover the amount. */
export const shortWalletText = (
  wallets: readonly PaymentMethodOption[],
  draft: Pick<PayDraft, 'walletId' | 'external'>,
  amount: number,
): string | null => {
  if (draft.external) return null;
  const wallet = wallets.find((row) => String(row.id) === draft.walletId);
  if (!wallet || (wallet.amount ?? 0) + 0.001 >= amount) return null;
  return `${wallet.name} tiene ${wholeAmount(wallet.amount ?? 0)}. Elige otra billetera o marca que ya lo pagaste.`;
};

type PayFieldsProps = {
  draft: PayDraft;
  onChange: (change: Partial<PayDraft>) => void;
  wallets: readonly PaymentMethodOption[];
  /** Offers "La de cada préstamo". */
  eachLoanOption?: boolean;
  showWallet?: boolean;
  showDate?: boolean;
  /** Shows the "Ya lo pagué" switch. */
  showExternal?: boolean;
};

/** Where the money leaves from, when, and whether it already happened. */
export const PayFields = ({
  draft,
  onChange,
  wallets,
  eachLoanOption = false,
  showWallet = true,
  showDate = true,
  showExternal = true,
}: PayFieldsProps) => {
  const handleSelectOpenChange = useOverlaySelectOpenChange();
  const wallet = wallets.find((row) => String(row.id) === draft.walletId);
  return (
    <div className={OVERLAY_GROUPED_CARD_CLASS}>
      {showWallet && !draft.external ? (
        <GroupedRow label="Sale de">
          <Select
            value={draft.walletId || undefined}
            onOpenChange={handleSelectOpenChange}
            onValueChange={(walletId) => onChange({ walletId })}
          >
            <SelectTrigger
              aria-label="Billetera de donde sale el pago"
              className={cn(
                OVERLAY_ROW_TRIGGER_CLASS,
                'h-auto min-h-11 py-1 text-left data-[size=default]:h-auto',
              )}
            >
              <SelectValue placeholder="Elige una billetera">
                {draft.walletId === EACH_LOAN_WALLET ? (
                  <span>La de cada préstamo</span>
                ) : wallet ? (
                  <span className="min-w-0">
                    <span className="block truncate">{wallet.name}</span>
                    <span className="block text-xs text-muted-foreground tabular-nums">
                      Tiene {wholeAmount(wallet.amount ?? 0)}
                    </span>
                  </span>
                ) : null}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {eachLoanOption ? (
                <SelectItem value={EACH_LOAN_WALLET}>
                  <span>
                    <span className="block font-medium">La de cada préstamo</span>
                    <span className="block text-xs text-muted-foreground">
                      Cada cuota sale de su propia billetera
                    </span>
                  </span>
                </SelectItem>
              ) : null}
              {wallets.map((row) => (
                <SelectItem key={row.id} value={String(row.id)}>
                  <span>
                    <span className="block font-medium">{row.name}</span>
                    <span className="block text-xs text-muted-foreground tabular-nums">
                      {formatCurrency(row.amount ?? 0)}
                    </span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </GroupedRow>
      ) : null}
      {showDate ? (
        <GroupedRow label="Fecha">
          <DateStepper
            value={draft.paidAt}
            onChange={(paidAt) => onChange({ paidAt })}
            label="Fecha del pago"
            showIcon={false}
          />
        </GroupedRow>
      ) : null}
      <GroupedRow label="Nota" htmlFor="loan-pay-note">
        <Input
          id="loan-pay-note"
          value={draft.note}
          maxLength={500}
          onChange={(event) => onChange({ note: event.target.value })}
          placeholder="Opcional"
          className={OVERLAY_ROW_INPUT_CLASS}
        />
      </GroupedRow>
      {showExternal ? (
        <ToggleField
          className="px-3 py-2.5"
          label="Ya lo pagué"
          helper="No se descuenta de ninguna billetera"
          checked={draft.external}
          onCheckedChange={(external) => onChange({ external })}
        />
      ) : null}
    </div>
  );
};

export const DialogIdentity = ({
  name,
  subtitle,
  lenderName,
  providerIconKey,
}: {
  name: string;
  subtitle: string;
  lenderName: string;
  providerIconKey: string | null;
}) => (
  <div className="flex items-center gap-2.5">
    <LenderLogo
      name={lenderName}
      providerIconKey={providerIconKey}
      className="size-9"
      iconClassName="size-[1.125rem]"
    />
    <div className="min-w-0">
      <p className="truncate text-sm font-semibold">{name}</p>
      <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">{subtitle}</p>
    </div>
  </div>
);

/** Big figure with a line under it, at the top of a dialog. */
export const DialogAmount = ({ amount, children }: { amount: number; children: ReactNode }) => (
  <div className="rounded-xl border border-border/60 bg-card px-3.5 py-3">
    <p className={cn('text-[clamp(1.5rem,8vw,2rem)] leading-tight font-bold', MONEY_CLASS)}>
      {formatCurrency(amount)}
    </p>
    <p className="mt-1 text-xs text-muted-foreground tabular-nums">{children}</p>
  </div>
);

/** Row with a checkbox. The whole row toggles it. */
export const CheckRow = ({
  checked,
  onChange,
  title,
  detail,
  leading,
  trailing,
  disabled,
  className,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  title: string;
  detail: string;
  leading?: ReactNode;
  trailing?: ReactNode;
  disabled?: boolean;
  className?: string;
}) => (
  <label
    className={cn('flex min-h-14 cursor-pointer items-center gap-3 px-3.5 py-2', className)}
  >
    <Checkbox
      checked={checked}
      disabled={disabled}
      onCheckedChange={(value) => onChange(value === true)}
      aria-label={title}
    />
    {leading}
    <span className="min-w-0 flex-1">
      <span className="block truncate text-sm font-medium">{title}</span>
      <span className="mt-0.5 block text-xs text-muted-foreground tabular-nums">{detail}</span>
    </span>
    {trailing != null ? (
      <span className={cn('shrink-0 text-sm font-semibold', MONEY_CLASS)}>{trailing}</span>
    ) : null}
  </label>
);

export const CHECK_CARD_CLASS = 'rounded-xl border border-border/60 bg-card';

/** One option of a radio list. */
export const RadioRow = ({
  name,
  checked,
  onSelect,
  title,
  detail,
  leading,
}: {
  name: string;
  checked: boolean;
  onSelect: () => void;
  title: string;
  detail: string;
  leading: ReactNode;
}) => (
  <label className="flex min-h-14 cursor-pointer items-center gap-3 px-3.5 py-2 has-focus-visible:bg-accent">
    {leading}
    <span className="min-w-0 flex-1">
      <span className="block truncate text-sm font-medium">{title}</span>
      <span className="mt-0.5 block text-xs text-muted-foreground tabular-nums">{detail}</span>
    </span>
    <input
      type="radio"
      name={name}
      checked={checked}
      onChange={onSelect}
      className="size-5 shrink-0 appearance-none rounded-full border-2 border-muted-foreground/50 transition-[border-width,border-color] checked:border-[6px] checked:border-primary motion-reduce:transition-none"
    />
  </label>
);

/** Tabs inside a dialog, full width. */
export const DialogTabs = <Value extends string>({
  value,
  onChange,
  options,
  ariaLabel,
}: {
  value: Value;
  onChange: (value: Value) => void;
  options: readonly (SegmentedOption & { value: Value })[];
  ariaLabel: string;
}) => (
  <SegmentedControl
    value={value}
    onValueChange={(next) => onChange(next as Value)}
    options={options}
    ariaLabel={ariaLabel}
    stretch
    wrapperClassName="w-full"
    listClassName="w-full"
    triggerClassName="min-w-0 px-1.5 text-sm sm:px-3"
    indicatorClassName={AURA_TAB_INDICATOR_CLASS}
    activeLabelClassName={GLASS_TAB_ACTIVE_LABEL_CLASS}
  />
);

/** Label at the left, value at the right. */
export const FactRow = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex min-h-11 items-center justify-between gap-4 px-3.5 py-2 text-sm">
    <dt className="shrink-0 text-muted-foreground">{label}</dt>
    <dd className="min-w-0 text-right font-semibold tabular-nums">{children}</dd>
  </div>
);

/** "10 / dic" column of the calendar and history lists. */
export const DayBadge = ({ ymd }: { ymd: string }) => {
  const { todayYmd } = useLoanDialogs();
  const [day, month, year] = nextDateText(
    ymd,
    Math.abs(daysBetweenYmd(todayYmd, ymd)),
  ).split(' ');
  return (
    <span className="w-9 shrink-0 text-center leading-tight">
      <span className="block text-sm font-semibold tabular-nums">{day}</span>
      <span className="block text-caption text-muted-foreground">{month}</span>
      {year ? (
        <span className="block text-caption text-muted-foreground tabular-nums">{year}</span>
      ) : null}
    </span>
  );
};
