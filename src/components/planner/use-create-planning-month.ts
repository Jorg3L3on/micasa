'use client';

import { useCallback, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { createMonthFortnights } from '@/lib/api/fortnights';
import { parseOwnerQuery } from '@/lib/api/client-fetch';

export type PlanningMonthTarget = { year: number; month: number; label: string };

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Creates the two quincenas of a month, then opens it in Panel (or reloads this page with `stay`). */
export const useCreatePlanningMonth = (
  target: PlanningMonthTarget | null,
  { stay = false }: { stay?: boolean } = {},
) => {
  const router = useRouter();
  const queryString = useSearchParams()?.toString() ?? '';
  const [submitting, setSubmitting] = useState(false);

  const create = useCallback(async () => {
    if (!target || submitting) return;
    setSubmitting(true);
    try {
      const { year, month, label } = target;
      const result = await createMonthFortnights(year, month, parseOwnerQuery(queryString));
      const expenses = result.expensesCreated?.total ?? 0;
      const incomes = result.incomeCreated?.total ?? 0;
      const parts = [
        expenses > 0 ? count(expenses, 'gasto', 'gastos') : null,
        incomes > 0 ? count(incomes, 'ingreso', 'ingresos') : null,
      ].filter(Boolean);
      toast.success(`${label} creado${parts.length > 0 ? ` con ${parts.join(' y ')}` : ''}`);
      if (!stay) {
        const query = queryString ? `?${queryString}` : '';
        router.push(`/monthly/${year}/${String(month).padStart(2, '0')}${query}`);
      }
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'No se pudo crear el mes');
    } finally {
      setSubmitting(false);
    }
  }, [queryString, router, stay, submitting, target]);

  return { create, submitting };
};
