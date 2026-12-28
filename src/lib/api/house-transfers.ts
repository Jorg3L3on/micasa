'use client';

import { clientFetchFromApi } from '@/lib/api/client-fetch';
import type {
  CorrectHouseTransferPayload,
  CreateHouseTransferPayload,
} from '@/schemas/house-transfer.schema';
import type { FinanceContextType } from '@/types/finance-context';
import type { HouseTransferDetailDto } from '@/types/house-transfer';

export async function getHouseTransfer(id: number, context?: FinanceContextType) {
  return clientFetchFromApi<HouseTransferDetailDto>(`/api/transfers/${id}`, undefined, context);
}

/** Always from the personal side, whatever context is on screen. */
export async function createHouseTransfer(data: CreateHouseTransferPayload) {
  return clientFetchFromApi<{ id: number }>(
    '/api/transfers',
    { method: 'POST', body: JSON.stringify(data) },
    { type: 'user', id: data.user_id },
  );
}

export async function correctHouseTransfer(
  id: number,
  data: CorrectHouseTransferPayload,
  context?: FinanceContextType,
) {
  return clientFetchFromApi(`/api/transfers/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  }, context);
}

export async function undoHouseTransfer(id: number, version: string, context?: FinanceContextType) {
  return clientFetchFromApi(
    `/api/transfers/${id}?version=${encodeURIComponent(version)}`,
    { method: 'DELETE' },
    context,
  );
}

export async function receiveHouseTransfer(
  id: number,
  walletId: number,
  context?: FinanceContextType,
) {
  return clientFetchFromApi(`/api/transfers/${id}/receive`, {
    method: 'POST',
    body: JSON.stringify({ wallet_id: walletId }),
  }, context);
}
