'use client';

import { useState } from 'react';
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog';
import { Button } from '@/components/ui/button';
import { useOnboarding } from '@/components/onboarding/OnboardingContext';
import { ONBOARDING_STEP } from '@/components/onboarding/onboarding-navigation';

/**
 * "Omitir por ahora" next to Continuar on Gastos fijos: drops the drafted fixed
 * costs and moves on, even while a row is incomplete. Asks first when something
 * would be lost. Renders nothing on other steps.
 */
export function OnboardingSkipAction({ disabled }: { disabled?: boolean }) {
  const { currentStep, expenseTemplates, setExpenseTemplates, goNext } = useOnboarding();
  const [confirmOpen, setConfirmOpen] = useState(false);
  if (currentStep !== ONBOARDING_STEP.expenses) return null;

  const typed = expenseTemplates.filter((expense) => expense.amount > 0).length;

  const skip = () => {
    setConfirmOpen(false);
    setExpenseTemplates([]);
    goNext();
  };

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        disabled={disabled}
        onClick={() => (typed > 0 ? setConfirmOpen(true) : skip())}
        className="h-11 rounded-xl px-2.5 font-medium text-muted-foreground hover:text-foreground sm:px-3"
      >
        <span>
          Omitir<span className="hidden sm:inline"> por ahora</span>
        </span>
      </Button>
      <ConfirmDeleteDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        onConfirm={skip}
        title="¿Omitir gastos fijos?"
        description={
          typed === 1
            ? 'Quitaremos el gasto que escribiste. Puedes agregarlo después desde tu panel.'
            : `Quitaremos los ${typed} gastos que escribiste. Puedes agregarlos después desde tu panel.`
        }
        confirmLabel="Omitir"
        loadingLabel="Omitiendo…"
      />
    </>
  );
}
