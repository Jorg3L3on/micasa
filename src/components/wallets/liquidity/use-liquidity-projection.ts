'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useFinanceContext } from '@/context/finance-context';
import { fetchLiquidityPanel } from '@/lib/api/liquidity';
import type { LiquidityPanelResponse } from '@/lib/finance/liquidity-panel-view';

export const useLiquidityProjection = () => {
  const { context } = useFinanceContext();
  const [data, setData] = useState<LiquidityPanelResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedMonthKey, setSelectedMonthKey] = useState('');
  const latestRequest = useRef(0);

  const reload = useCallback(async (options?: { silent?: boolean; reuse?: boolean }) => {
    // No owner yet: stay in loading, so the page never goes blank between the skeleton and the data.
    if (!context || (context.type === 'user' && context.id === 0)) return;
    // Only the newest answer counts: an older one may be from before a change or for another owner.
    const request = ++latestRequest.current;
    try {
      if (!options?.silent) {
        setLoading(true);
        setError(null);
      }
      const res = await fetchLiquidityPanel(
        {
          omitZero: true,
          includeUnpaid: true,
          includeTemplates: true,
        },
        context,
        { reuse: options?.reuse ?? false },
      );
      if (request !== latestRequest.current) return;
      setData(res);
      setError(null);
    } catch (loadError) {
      if (request !== latestRequest.current) return;
      if (options?.silent) throw loadError;
      setError(loadError instanceof Error ? loadError.message : 'No se pudo cargar tu panorama');
      setData(null);
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  }, [context]);

  useEffect(() => {
    void reload({ reuse: true });
  }, [reload]);

  return {
    data,
    loading,
    error,
    reload,
    selectedMonthKey,
    setSelectedMonthKey,
  };
};
