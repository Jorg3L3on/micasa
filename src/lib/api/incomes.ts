'use client';

import type { FinanceContextType } from '@/types/finance-context';
import { clientFetchFromApi } from '@/lib/api/client-fetch';
import type { EditIncomePayload } from '@/schemas/income.schema';
import type { IncomeDetailDto } from '@/types/income';

export type FortnightIncomeDto = {
  id: number;
  amount: number;
  source: string | null;
  received_at: string;
  fortnight_id: number;
  income_template_id: number | null;
  wallet_id: number | null;
  wallet_credited: boolean;
  category_id: number | null;
};

export type IncomeTemplateDto = {
  id: number;
  name: string;
  suggestedAmount: number | null;
  source: string | null;
  categoryId: number | null;
  walletId: number | null;
  categoryName: string | null;
  categoryIcon: string | null;
  appliesFirstFortnight: boolean;
  appliesSecondFortnight: boolean;
  active: boolean;
  userId: number | null;
  userName: string | null;
};

export async function getFortnightIncomes(
  fortnightId: number,
  context?: FinanceContextType,
): Promise<FortnightIncomeDto[]> {
  return clientFetchFromApi<FortnightIncomeDto[]>(
    `/api/incomes?fortnightId=${fortnightId}`,
    undefined,
    context,
  );
}

export async function listIncomeTemplates(
  context?: FinanceContextType,
): Promise<IncomeTemplateDto[]> {
  return clientFetchFromApi<IncomeTemplateDto[]>(
    '/api/income-templates',
    undefined,
    context,
  );
}

export async function createWalletIncome(
  walletId: number,
  data: {
    date: string;
    amount: number;
    source: string;
    category_id: number;
  },
  context?: FinanceContextType,
) {
  return clientFetchFromApi(`/api/wallets/${walletId}/incomes`, {
    method: 'POST',
    body: JSON.stringify(data),
  }, context);
}

export async function createIncome(
  data: {
    fortnight_id: number;
    amount: number;
    source?: string | null;
    received_at: string;
    transfer_from_user_id?: number;
    income_template_id?: number | null;
    wallet_id: number;
    category_id: number;
  },
  context?: FinanceContextType,
) {
  return clientFetchFromApi('/api/incomes', {
    method: 'POST',
    body: JSON.stringify(data),
  }, context);
}

export async function updateIncomeAmount(
  id: number,
  amount: number,
  context?: FinanceContextType,
  options?: {
    wallet_id?: number | null;
    force_wallet_credit?: boolean;
    category_id?: number;
    planned?: boolean;
  },
) {
  const payload: {
    amount: number;
    wallet_id?: number | null;
    force_wallet_credit?: boolean;
    category_id?: number;
    planned?: boolean;
  } = { amount };
  if (options?.planned === true) {
    payload.planned = true;
  }
  if (options && 'wallet_id' in options) {
    payload.wallet_id = options.wallet_id;
  }
  if (options?.force_wallet_credit === true) {
    payload.force_wallet_credit = true;
  }
  if (options?.category_id != null) {
    payload.category_id = options.category_id;
  }

  return clientFetchFromApi(`/api/incomes?id=${id}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  }, context);
}

export async function getIncomeDetail(id: number, context?: FinanceContextType) {
  return clientFetchFromApi<IncomeDetailDto>(`/api/incomes/${id}`, undefined, context);
}

/** Edits name, amount, date, wallet or category. Balances follow only if it was credited. */
export async function editIncome(
  id: number,
  data: EditIncomePayload,
  context?: FinanceContextType,
) {
  return clientFetchFromApi(`/api/incomes/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  }, context);
}

export async function deleteIncome(id: number, context?: FinanceContextType) {
  return clientFetchFromApi(`/api/incomes?id=${id}`, { method: 'DELETE' }, context);
}

/** Fortnight income that does not credit a wallet. */
export async function createPlannedIncome(
  data: {
    amount: number;
    source: string;
    received_at: string;
    category_id: number;
    wallet_id: number;
  },
  context?: FinanceContextType,
) {
  return clientFetchFromApi('/api/incomes', {
    method: 'POST',
    body: JSON.stringify({ ...data, planned: true }),
  }, context);
}

export async function createIncomeTemplate(
  data: {
    name: string;
    suggestedAmount?: number | null;
    source?: string | null;
    categoryId: number;
    walletId?: number | null;
    appliesFirstFortnight: boolean;
    appliesSecondFortnight: boolean;
    active?: boolean;
    userId?: number | null;
  },
  context?: FinanceContextType,
) {
  return clientFetchFromApi('/api/income-templates', {
    method: 'POST',
    body: JSON.stringify(data),
  }, context);
}

export async function updateIncomeTemplate(
  id: number,
  data: {
    name?: string;
    suggestedAmount?: number | null;
    source?: string | null;
    categoryId?: number;
    walletId?: number | null;
    appliesFirstFortnight?: boolean;
    appliesSecondFortnight?: boolean;
    active?: boolean;
    userId?: number | null;
  },
  context?: FinanceContextType,
) {
  return clientFetchFromApi(`/api/income-templates?id=${id}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  }, context);
}

/**
 * Activo toggle. The income PUT is partial (absent fields are left alone), so
 * sending `{ active }` alone changes nothing else.
 */
export async function setIncomeTemplateActive(
  id: number,
  active: boolean,
  context?: FinanceContextType,
) {
  return updateIncomeTemplate(id, { active }, context);
}

export async function deleteIncomeTemplate(
  id: number,
  context?: FinanceContextType,
) {
  return clientFetchFromApi(`/api/income-templates?id=${id}`, {
    method: 'DELETE',
  }, context);
}
