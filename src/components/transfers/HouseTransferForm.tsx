'use client';

import type { ReactNode } from 'react';
import type { UseFormReturn } from 'react-hook-form';
import { WalletSelect } from '@/components/glass/WalletSelect';
import {
  DateStepper,
  FormAmountHero,
  FormGroupedRow,
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OVERLAY_ROW_INPUT_CLASS,
  OverlayErrorBanner,
  OverlayHint,
  OverlayWarning,
} from '@/components/overlay/overlay-form';
import { toSelectable } from '@/components/transfers/house-transfer-wallets';
import { Button } from '@/components/ui/button';
import { Form, FormControl, FormField } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import type { HouseTransferFormValues } from '@/schemas/house-transfer.schema';
import type { PaymentMethodOption } from '@/types/catalog';

type HouseTransferFormProps = {
  form: UseFormReturn<HouseTransferFormValues>;
  onSubmit: (values: HouseTransferFormValues) => Promise<void>;
  error: string | null;
  /** First row of the card: which house, when there are several. */
  houseRow?: ReactNode;
  /** Under the card: where that date lands. */
  dateNote?: ReactNode;
  /** An empty list hides its select. */
  ownWallets: PaymentMethodOption[];
  houseWallets: PaymentMethodOption[];
  ownWalletNote?: ReactNode;
  houseWalletNote?: ReactNode;
  warnings: string[];
  /** What saving does to each balance. */
  summary: string;
  /** Still loading, or something is missing that this form cannot fix. */
  disabled?: boolean;
};

/** The fields of a member-to-house transfer: the same ones to make it and to correct it. */
export const HouseTransferForm = ({
  form,
  onSubmit,
  error,
  houseRow,
  dateNote,
  ownWallets,
  houseWallets,
  ownWalletNote,
  houseWalletNote,
  warnings,
  summary,
  disabled = false,
}: HouseTransferFormProps) => {
  const isSaving = form.formState.isSubmitting;

  const walletField = (
    name: 'userWalletId' | 'houseWalletId',
    label: string,
    wallets: PaymentMethodOption[],
  ) =>
    wallets.length > 0 ? (
      <FormField
        control={form.control}
        name={name}
        render={({ field, fieldState }) => (
          <div className="min-w-0">
            <WalletSelect
              label={label}
              wallets={wallets.map(toSelectable)}
              value={field.value}
              onChange={field.onChange}
              showInfo={false}
            />
            {fieldState.error ? (
              <p role="alert" className="mt-1.5 px-1 text-sm text-destructive">
                {fieldState.error.message}
              </p>
            ) : null}
          </div>
        )}
      />
    ) : null;

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="flex flex-col gap-3">
        {error ? <OverlayErrorBanner>{error}</OverlayErrorBanner> : null}
        <FormField
          control={form.control}
          name="amount"
          render={({ field }) => <FormAmountHero value={field.value} onChange={field.onChange} />}
        />
        <div className={OVERLAY_GROUPED_CARD_CLASS}>
          {houseRow}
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
        {dateNote}
        {walletField('userWalletId', 'Sale de', ownWallets)}
        {ownWalletNote}
        {walletField('houseWalletId', 'Entra a', houseWallets)}
        {houseWalletNote}
        {warnings.map((warning) => (
          <OverlayWarning key={warning}>{warning}</OverlayWarning>
        ))}
        <OverlayHint role="status">{summary}</OverlayHint>
        <Button
          type="submit"
          disabled={isSaving || disabled}
          aria-busy={isSaving}
          className={OVERLAY_PRIMARY_BUTTON_CLASS}
        >
          {isSaving ? 'Guardando…' : 'Guardar'}
        </Button>
      </form>
    </Form>
  );
};
