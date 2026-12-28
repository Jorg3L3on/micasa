'use client';

import { CalendarPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  useCreatePlanningMonth,
  type PlanningMonthTarget,
} from '@/components/planner/use-create-planning-month';

export default function CreatePlanningMonthButton({ target }: { target: PlanningMonthTarget }) {
  const { create, submitting } = useCreatePlanningMonth(target);

  return (
    <Button
      type="button"
      variant="outline"
      onClick={() => void create()}
      disabled={submitting}
      aria-busy={submitting}
      className="h-11 w-full gap-1.5 @min-[42rem]:h-9 @min-[42rem]:w-auto"
    >
      <CalendarPlus className="size-4" aria-hidden />
      {submitting ? 'Creando…' : `Crear ${target.label.toLowerCase()}`}
    </Button>
  );
}
