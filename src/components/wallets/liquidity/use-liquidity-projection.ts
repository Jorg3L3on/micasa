'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useFinanceContext } from '@/context/finance-context';
import { fetchLiquidityProjection } from '@/lib/api/liquidity';
import type { LiquidityProjectionResponse } from '@/types/catalog';

export const useLiquidityProjection = () => {
  const { context } = useFinanceContext();
  const [data, setData] = useState<LiquidityProjectionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedMonthKey, setSelectedMonthKey] = useState('');

  /** The owner on screen: a late answer for another one is dropped. */
  const shownContextRef = useRef(context);
  const reload = useCallback(async (options?: { silent?: boolean; reuse?: boolean }) => {
    if (!context || (context.type === 'user' && context.id === 0)) {
      setLoading(false);
      return;
    }
    try {
      if (!options?.silent) {
        setLoading(true);
        setError(null);
      }
      const res = await fetchLiquidityProjection(
        {
          omitZero: true,
          includeUnpaid: true,
          includeTemplates: true,
        },
        context,
        { reuse: options?.reuse ?? false },
      );
      if (shownContextRef.current !== context) return;
      setData(res);
      setError(null);
    } catch (loadError) {
      if (shownContextRef.current !== context) return;
      if (options?.silent) throw loadError;
      setError(loadError instanceof Error ? loadError.message : 'No se pudo cargar tu panorama');
      setData(null);
    } finally {
      if (shownContextRef.current === context) setLoading(false);
    }
  }, [context]);

  useEffect(() => {
    shownContextRef.current = context;
    void reload({ reuse: true });
  }, [context, reload]);

  return {
    data,
    loading,
    error,
    reload,
    selectedMonthKey,
    setSelectedMonthKey,
  };
};
