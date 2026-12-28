'use client';

import type { FinanceContextType } from '@/types/finance-context';
import type { LiquidityDebtBreakdown } from '@/types/catalog';
import type { LiquidityPanelResponse } from '@/lib/finance/liquidity-panel-view';
import {
  buildOwnerQuery,
  clientFetchFromApi,
  clientReadFromApi,
} from '@/lib/api/client-fetch';

export type FetchLiquidityProjectionParams = {
  until?: string;
  omitZero?: boolean;
  stressCyclePercent?: number;
  includeUnpaid?: boolean;
  includeTemplates?: boolean;
};

const appendLiquiditySearchParams = (
  search: URLSearchParams,
  params: FetchLiquidityProjectionParams,
) => {
  if (params.until) {
    search.set('until', params.until);
  }
  if (params.omitZero === false) {
    search.set('omitZero', 'false');
  }
  if (
    params.stressCyclePercent != null &&
    params.stressCyclePercent > 0
  ) {
    search.set('stressCyclePercent', String(params.stressCyclePercent));
  }
  if (params.includeUnpaid === false) {
    search.set('includeUnpaid', 'false');
  }
  if (params.includeTemplates === true) {
    search.set('includeTemplates', 'true');
  }
};

export const emptyLiquidityDebtBreakdown = (): LiquidityDebtBreakdown => ({
  debtTotal: 0,
  plazosTotal: 0,
  restoTotal: 0,
  loansTotal: 0,
  cardCount: 0,
  loanCount: 0,
  topConcepts: [],
  accounts: [],
});

export async function fetchLiquidityDebtBreakdown(
  context?: FinanceContextType,
): Promise<LiquidityDebtBreakdown> {
  return clientFetchFromApi<LiquidityDebtBreakdown>(
    '/api/wallets/liquidity-debt-breakdown',
    undefined,
    context,
  );
}

/** Slim projection for the Análisis screen; the full one stays the API default. */
export async function fetchLiquidityPanel(
  params: FetchLiquidityProjectionParams,
  context: FinanceContextType | undefined,
  options: { reuse: boolean },
): Promise<LiquidityPanelResponse> {
  const search = new URLSearchParams({ view: 'panel' });
  appendLiquiditySearchParams(search, params);
  const ownerParams = buildOwnerQuery(context);
  ownerParams.forEach((v, k) => {
    search.set(k, v);
  });
  return clientReadFromApi<LiquidityPanelResponse>(
    `/api/wallets/liquidity-projection?${search.toString()}`,
    undefined,
    options,
  );
}
