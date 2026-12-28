'use client';

import type { KeyboardEvent } from 'react';
import type { UseFormReturn } from 'react-hook-form';
import { CategoryGroupedSelect } from '@/components/categories/CategoryGroupedSelect';
import {
  DateStepper,
  FieldClearButton,
  FormGroupedRow,
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_ROW_INPUT_CLASS,
  OVERLAY_ROW_TRIGGER_CLASS,
} from '@/components/overlay/overlay-form';
import { FormControl, FormField } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { WalletIdentity } from '@/components/wallets/WalletIdentity';
import { formatCurrency } from '@/lib/utils';
import type { AddIncomeFormValues } from '@/schemas/transaction.schema';
import type { CategoryOption, PaymentMethodOption } from '@/types/catalog';

type IncomeFormFieldsProps = {
  form: UseFormReturn<AddIncomeFormValues>;
  /** Cash and debit wallets only: the server takes no other. */
  wallets: PaymentMethodOption[];
  categories: CategoryOption[];
  loading: boolean;
  loadFailed: boolean;
  onSelectOpenChange: (open: boolean) => void;
  onNameKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
};

/** Name, date, wallet and category of an income. Shared by adding and editing one. */
export const IncomeFormFields = ({
  form,
  wallets,
  categories,
  loading,
  loadFailed,
  onSelectOpenChange,
  onNameKeyDown,
}: IncomeFormFieldsProps) => (
  <div className={OVERLAY_GROUPED_CARD_CLASS}>
    <FormField
      control={form.control}
      name="name"
      render={({ field }) => (
        <FormGroupedRow label="Nombre">
          <div className="flex items-center gap-1">
            <FormControl>
              <Input
                placeholder="Ej. sueldo, reembolso"
                autoCapitalize="sentences"
                autoComplete="off"
                enterKeyHint="done"
                spellCheck
                className={OVERLAY_ROW_INPUT_CLASS}
                onKeyDown={onNameKeyDown}
                {...field}
              />
            </FormControl>
            {field.value ? (
              <FieldClearButton
                label="Borrar nombre"
                onClear={() => field.onChange('')}
              />
            ) : null}
          </div>
        </FormGroupedRow>
      )}
    />

    <FormField
      control={form.control}
      name="date"
      render={({ field }) => (
        <FormGroupedRow label="Fecha">
          <DateStepper
            value={field.value}
            onChange={field.onChange}
          />
        </FormGroupedRow>
      )}
    />

    <FormField
      control={form.control}
      name="walletId"
      render={({ field }) => {
        const selected = wallets.find(
          (pm) => pm.id === Number(field.value),
        );
        return (
          <FormGroupedRow label="Billetera">
            <Select
              value={field.value ? String(field.value) : undefined}
              onOpenChange={onSelectOpenChange}
              onValueChange={(value) => {
                  // Radix reports an empty value while its options arrive.
                  if (value) field.onChange(parseInt(value, 10));
                }}
              disabled={loading || wallets.length === 0}
            >
              <FormControl>
                <SelectTrigger className={OVERLAY_ROW_TRIGGER_CLASS}>
                  <SelectValue
                    placeholder={!loading && !loadFailed && wallets.length === 0 ? 'Sin billeteras' : 'Selecciona'}
                  >
                    {selected ? (
                      <WalletIdentity
                        name={selected.name}
                        providerIconKey={selected.provider_icon_key}
                        iconClassName="h-8 w-8 rounded-lg"
                      />
                    ) : null}
                  </SelectValue>
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                {wallets.map((pm) => (
                  <SelectItem key={pm.id} value={String(pm.id)}>
                    <span className="flex w-full items-center justify-between gap-3">
                      <WalletIdentity
                        name={pm.name}
                        providerIconKey={pm.provider_icon_key}
                        iconClassName="h-5 w-5 rounded-md"
                      />
                      <span className="font-sans text-xs tabular-nums text-muted-foreground">
                        {formatCurrency(pm.amount ?? 0)}
                      </span>
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormGroupedRow>
        );
      }}
    />

    <FormField
      control={form.control}
      name="categoryId"
      render={({ field }) => (
        <FormGroupedRow label="Categoría">
          <CategoryGroupedSelect
            categories={categories}
            value={field.value ? Number(field.value) : undefined}
            onValueChange={(id) => {
                if (id) field.onChange(id);
              }}
            onOpenChange={onSelectOpenChange}
            disabled={loading}
            includeCategoryId={
              field.value ? Number(field.value) : null
            }
            placeholder="Selecciona"
            ariaLabel="Categoría"
            triggerClassName={OVERLAY_ROW_TRIGGER_CLASS}
          />
        </FormGroupedRow>
      )}
    />
  </div>
);
