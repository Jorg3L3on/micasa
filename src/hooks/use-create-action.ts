'use client';

import { useMemo, type ReactNode } from 'react';
import { useOptionalQuickCapture } from '@/components/quick-capture/QuickCaptureHost';
import { useToolbarActions } from '@/context/toolbar-actions-context';
import { PAGE_CREATE_ACTION } from '@/lib/ui/page-create-action';

export type CreateAction = {
  label: string;
  /** Without it the "+" opens the menu Gasto / Ingreso. */
  onClick?: () => void;
  icon?: ReactNode;
};

/**
 * Header "+": the page alta when one is registered, otherwise Agregar gasto o ingreso.
 */
export const useCreateAction = (): CreateAction | null => {
  const { primaryAction } = useToolbarActions();
  const quickCapture = useOptionalQuickCapture();
  const hasQuickCapture = quickCapture != null;

  return useMemo(() => {
    if (primaryAction) return primaryAction;
    return hasQuickCapture ? { label: PAGE_CREATE_ACTION.expenseOrIncome.label } : null;
  }, [primaryAction, hasQuickCapture]);
};
