'use client';

import { CalendarPlus } from 'lucide-react';
import { PageState } from '@/components/glass/PageState';
import {
  useCreatePlanningMonth,
  type PlanningMonthTarget,
} from '@/components/planner/use-create-planning-month';

/** The month has no quincenas yet: one explanation, one button. */
export const MissingMonthState = ({
  target,
  stay = false,
}: {
  target: PlanningMonthTarget;
  /** Reload this page after creating instead of opening Panel. */
  stay?: boolean;
}) => {
  const { create, submitting } = useCreatePlanningMonth(target, { stay });

  return (
    <PageState
      kind="empty"
      icon={CalendarPlus}
      title={`${target.label} aún no tiene planeación`}
      description="Se crean sus dos quincenas con tus gastos e ingresos programados."
      action={{
        label: submitting ? 'Creando…' : 'Crear mes',
        onClick: () => void create(),
      }}
    />
  );
};
