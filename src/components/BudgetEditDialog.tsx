'use client';

import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  BudgetAllocationFields,
  BudgetBasicsFields,
  budgetBasicsSchema,
  createAllocationDraft,
  findAllocationProblem,
  resolveAllocations,
  useBudgetOptions,
} from '@/components/BudgetFields';
import {
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OverlayErrorBanner,
  OverlaySectionLabel,
} from '@/components/overlay/overlay-form';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { walletErrorMessage } from '@/components/wallets/wallet-error-copy';
import { useFinanceContext } from '@/context/finance-context';
import type { Step1Input, Step1Values, Step2Values } from '@/schemas/budget.schema';
import type { BudgetListItem } from '@/types/catalog';

type Props = {
  /** Mounted once per edit, so the form always starts from the saved budget. */
  budget: BudgetListItem;
  onClose: () => void;
  /** Throws when the budget could not be saved. */
  onSave: (basics: Step1Values, allocations: Step2Values['allocations']) => Promise<void>;
};

/** Amount and allocations are saved together: the API needs them to add up. */
export default function BudgetEditDialog({ budget, onClose, onSave }: Props) {
  const { context } = useFinanceContext();
  const options = useBudgetOptions(true, context);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [rows, setRows] = useState(() =>
    budget.allocations.length > 0
      ? budget.allocations.map(({ wallet_id, category_id, amount }) =>
        createAllocationDraft({ wallet_id, category_id, amount }),
      )
      : [createAllocationDraft()],
  );
  const form = useForm<Step1Input>({
    resolver: zodResolver(budgetBasicsSchema),
    defaultValues: {
      name: budget.name,
      allocated_amount: budget.allocated_amount,
      frequency: budget.frequency as Step1Input['frequency'],
      recurrent: budget.recurrent,
      start_date: budget.start_date?.slice(0, 10) ?? null,
      end_date: budget.end_date?.slice(0, 10) ?? null,
    },
  });
  const total = Number(useWatch({ control: form.control, name: 'allocated_amount' })) || 0;

  const handleSubmit = form.handleSubmit(async (raw) => {
    const values = budgetBasicsSchema.parse(raw);
    const problem = findAllocationProblem(rows, values.allocated_amount, options.categories);
    setError(problem);
    if (problem) return;
    try {
      setSaving(true);
      await onSave(values, resolveAllocations(rows, values.allocated_amount));
    } catch (err) {
      setError(walletErrorMessage(err, 'No se pudo guardar el presupuesto. Intenta de nuevo.'));
      setSaving(false);
    }
  });

  return (
    <ResponsiveOverlay
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Editar presupuesto"
      description="Cambia el nombre, el monto, la frecuencia y dónde aplica."
      busy={saving}
    >
      {({ handleSelectOpenChange }) => (
        <Form {...form}>
          <form onSubmit={handleSubmit} className="flex flex-col gap-3">
            <BudgetBasicsFields form={form} onSelectOpenChange={handleSelectOpenChange} />
            <OverlaySectionLabel>Dónde aplica</OverlaySectionLabel>
            <BudgetAllocationFields
              rows={rows}
              onChange={(next) => {
                setRows(next);
                setError(null);
              }}
              total={total}
              options={options}
              onSelectOpenChange={handleSelectOpenChange}
            />
            {error ? <OverlayErrorBanner>{error}</OverlayErrorBanner> : null}
            <Button
              type="submit"
              className={OVERLAY_PRIMARY_BUTTON_CLASS}
              disabled={saving || options.status !== 'ready'}
            >
              {saving ? 'Guardando…' : 'Guardar cambios'}
            </Button>
          </form>
        </Form>
      )}
    </ResponsiveOverlay>
  );
}
