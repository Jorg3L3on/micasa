'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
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
  OVERLAY_SECONDARY_BUTTON_CLASS,
  OverlayErrorBanner,
  OverlaySectionLabel,
} from '@/components/overlay/overlay-form';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { walletErrorMessage } from '@/components/wallets/wallet-error-copy';
import { useFinanceContext } from '@/context/finance-context';
import type { Step1Input, Step1Values, Step2Values } from '@/schemas/budget.schema';

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Throws when the budget could not be saved. */
  onCreate: (basics: Step1Values, allocations: Step2Values['allocations']) => Promise<void>;
};

const EMPTY_BASICS: Step1Input = {
  name: '',
  allocated_amount: 0,
  frequency: 'BIWEEKLY',
  recurrent: true,
  start_date: null,
  end_date: null,
};

export default function BudgetFormDialog({ open, onOpenChange, onCreate }: Props) {
  const { context } = useFinanceContext();
  const options = useBudgetOptions(open, context);
  const [basics, setBasics] = useState<Step1Values | null>(null);
  const [step, setStep] = useState<1 | 2>(1);
  const [rows, setRows] = useState(() => [createAllocationDraft()]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const form = useForm<Step1Input>({
    resolver: zodResolver(budgetBasicsSchema),
    defaultValues: EMPTY_BASICS,
  });

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      form.reset(EMPTY_BASICS);
      setBasics(null);
      setStep(1);
      setRows([createAllocationDraft()]);
      setError(null);
    }
    onOpenChange(nextOpen);
  };

  const handleNext = form.handleSubmit((values) => {
    setBasics(budgetBasicsSchema.parse(values));
    setError(null);
    setStep(2);
  });

  const handleCreate = async () => {
    if (!basics) return;
    const problem = findAllocationProblem(rows, basics.allocated_amount, options.categories);
    setError(problem);
    if (problem) return;
    try {
      setSaving(true);
      await onCreate(basics, resolveAllocations(rows, basics.allocated_amount));
      handleOpenChange(false);
    } catch (err) {
      setError(walletErrorMessage(err, 'No se pudo crear el presupuesto. Intenta de nuevo.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <ResponsiveOverlay
      open={open}
      onOpenChange={handleOpenChange}
      title="Agregar presupuesto"
      description={
        step === 1
          ? 'Paso 1 de 2: nombre, monto y frecuencia.'
          : 'Paso 2 de 2: billetera y categoría donde aplica.'
      }
      busy={saving}
    >
      {({ handleSelectOpenChange }) =>
        step === 1 || !basics ? (
          <Form {...form}>
            <form onSubmit={handleNext} className="flex flex-col gap-3">
              <OverlaySectionLabel>Paso 1 de 2 · Qué y cuánto</OverlaySectionLabel>
              <BudgetBasicsFields form={form} onSelectOpenChange={handleSelectOpenChange} />
              <Button type="submit" className={OVERLAY_PRIMARY_BUTTON_CLASS}>
                Siguiente
              </Button>
            </form>
          </Form>
        ) : (
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void handleCreate();
            }}
          >
            <OverlaySectionLabel>Paso 2 de 2 · Dónde aplica</OverlaySectionLabel>
            <BudgetAllocationFields
              rows={rows}
              onChange={(next) => {
                setRows(next);
                setError(null);
              }}
              total={basics.allocated_amount}
              options={options}
              onSelectOpenChange={handleSelectOpenChange}
            />
            {error ? <OverlayErrorBanner>{error}</OverlayErrorBanner> : null}
            <Button
              type="submit"
              disabled={saving || options.status !== 'ready'}
              className={OVERLAY_PRIMARY_BUTTON_CLASS}
            >
              {saving ? 'Creando…' : 'Agregar presupuesto'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              className={OVERLAY_SECONDARY_BUTTON_CLASS}
              disabled={saving}
              onClick={() => {
                setError(null);
                setStep(1);
              }}
            >
              Anterior
            </Button>
          </form>
        )
      }
    </ResponsiveOverlay>
  );
}
