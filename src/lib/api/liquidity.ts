'use client';

import type { FinanceContextType } from '@/types/finance-context';
import type { LiquidityDebtBreakdown } from '@/types/catalog';
import type { LiquidityPanelResponse } from '@/lib/finance/liquidity-panel-view';
import {
  buildOwnerQuery,
  getClientApiBaseUrl,
  clientFetchFromApi,
  clientReadFromApi,
} from '@/lib/api/client-fetch';
import {
  NETWORK_ERROR_MESSAGE,
  isBrowserNetworkError,
} from '@/lib/user-facing-error';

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

export const downloadLiquidityProjectionCsv = async (
  params: FetchLiquidityProjectionParams,
  context?: FinanceContextType,
): Promise<void> => {
  const search = new URLSearchParams();
  appendLiquiditySearchParams(search, params);
  search.set('format', 'csv');
  const ownerParams = buildOwnerQuery(context);
  ownerParams.forEach((v, k) => {
    search.set(k, v);
  });
  const qs = search.toString();
  const path = `/api/wallets/liquidity-projection?${qs}`;
  const baseUrl = getClientApiBaseUrl();
  let res: Response;
  try {
    res = await fetch(`${baseUrl}${path}`, { credentials: 'include' });
  } catch (error) {
    if (isBrowserNetworkError(error)) {
      throw new Error(NETWORK_ERROR_MESSAGE);
    }
    throw error;
  }
  if (!res.ok) {
    let message = 'No se pudo descargar el CSV';
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) {
        message = isBrowserNetworkError(new Error(body.error))
          ? NETWORK_ERROR_MESSAGE
          : body.error;
      }
    } catch {
      /* ignore */
    }
    throw new Error(message);
  }
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition');
  const match = disposition?.match(/filename="([^"]+)"/);
  const filename = match?.[1] ?? 'liquidez.csv';
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
};
