import type { Prisma } from '@/generated/prisma/client';
import { PaymentMethodType } from '@/generated/prisma/client';
import { loadLoanOutstandingByWallet } from '@/lib/finance/wallet-loan-outstanding';
import prisma from '@/lib/prisma';
import { formatCalendarDate, parseCalendarDate } from '@/lib/calendar-dates';
import type {
  CreateWalletInput,
  UpdateWalletInput,
} from '@/schemas/wallet.schema';
import type { OwnerFilter } from '@/lib/server/get-owner-context';
import { isCreditWalletType, isFundingWalletType, isGoalWalletType } from '@/lib/finance/wallet-accounting';

const resolveIncludeInLiquidity = (
  type: PaymentMethodType | string,
  includeInLiquidity?: boolean,
): boolean => {
  if (isGoalWalletType(type as PaymentMethodType)) return false;
  if (isCreditWalletType(type as PaymentMethodType)) return true;
  if (!isFundingWalletType(type as PaymentMethodType)) return true;
  return includeInLiquidity !== false;
};

const resolveCardTerms = (
  type: PaymentMethodType | string,
  minimumPayment?: number | null,
  aprAnnual?: number | null,
  catAnnual?: number | null,
) => {
  if (!isCreditWalletType(type as PaymentMethodType)) {
    return { minimum_payment: null, apr_annual: null, cat_annual: null };
  }
  return {
    minimum_payment: minimumPayment ?? null,
    apr_annual: aprAnnual ?? null,
    cat_annual: catAnnual ?? null,
  };
};

const resolveGoalFields = (
  type: PaymentMethodType | string,
  goalAmount?: number | null,
  goalDueDate?: string | null,
) => {
  if (!isGoalWalletType(type as PaymentMethodType)) {
    return { goal_amount: null, goal_due_date: null };
  }
  return {
    goal_amount: goalAmount ?? null,
    goal_due_date:
      goalDueDate == null || goalDueDate === ''
        ? null
        : parseCalendarDate(goalDueDate),
  };
};
import { resolveWalletAssignee } from '@/lib/server/wallets/resolve-wallet-assignee';
import { parseWalletProviderIconKey } from '@/lib/wallet-provider-icons';
import type { WalletListItem } from '@/types/catalog';
import { DomainError } from '@/lib/finance/domain-error';

const ASSIGNEE_INCLUDE = {
  assignee: { select: { id: true, name: true } },
} as const;

const mapWalletRowToListDto = (
  w: {
    id: number;
    name: string;
    provider_icon_key: string | null;
    amount: unknown;
    credit_limit: unknown;
    temporary_credit_limit?: unknown;
    temporary_credit_limit_as_of?: Date | null;
    type: string;
    active: boolean;
    include_in_liquidity: boolean;
    cutoff_day: number | null;
    due_day: number | null;
    minimum_payment?: unknown;
    apr_annual?: unknown;
    cat_annual?: unknown;
    goal_amount?: unknown;
    goal_due_date?: Date | null;
    created_at?: Date;
    assignee_user_id: number | null;
    assignee: { id: number; name: string } | null;
  },
  spent: number,
  loanOutstanding = 0,
) => {
  const amountNum = Number(w.amount);
  return {
    id: w.id,
    name: w.name,
    provider_icon_key: parseWalletProviderIconKey(w.provider_icon_key),
    amount: amountNum,
    credit_limit: w.credit_limit == null ? null : Number(w.credit_limit),
    temporary_credit_limit:
      w.temporary_credit_limit == null ? null : Number(w.temporary_credit_limit),
    temporary_credit_limit_as_of:
      w.temporary_credit_limit_as_of == null
        ? null
        : w.temporary_credit_limit_as_of.toISOString(),
    type: w.type,
    active: w.active,
    include_in_liquidity: w.include_in_liquidity,
    cutoff_day: w.cutoff_day,
    due_day: w.due_day,
    minimum_payment:
      w.minimum_payment == null ? null : Number(w.minimum_payment),
    apr_annual: w.apr_annual == null ? null : Number(w.apr_annual),
    cat_annual: w.cat_annual == null ? null : Number(w.cat_annual),
    goal_amount: w.goal_amount == null ? null : Number(w.goal_amount),
    goal_due_date:
      w.goal_due_date == null ? null : formatCalendarDate(w.goal_due_date),
    created_at: w.created_at ? w.created_at.toISOString() : null,
    spent_amount: spent,
    remaining_amount: amountNum - spent,
    loan_outstanding: loanOutstanding,
    assignee_user_id: w.assignee_user_id ?? null,
    assignee: w.assignee ? { id: w.assignee.id, name: w.assignee.name } : null,
  };
};

export async function listWallets(userId: number) {
  const memberships = await prisma.houseMember.findMany({
    where: {
      user_id: userId,
    },
    select: {
      house_id: true,
    },
  });
  const houseIds = memberships.map((m) => m.house_id);

  return prisma.wallet.findMany({
    where: {
      OR: [
        { user_id: userId },
        { house_id: { in: houseIds } },
      ],
    },
    orderBy: [
      { active: 'desc' },
      { name: 'asc' },
    ],
  });
}

export async function listWalletsByOwner(
  ownerFilter: OwnerFilter,
): Promise<WalletListItem[]> {
  const wallets = await prisma.wallet.findMany({
    where: ownerFilter,
    include: ASSIGNEE_INCLUDE,
    orderBy: [
      { active: 'desc' },
      { name: 'asc' },
    ],
  });

  wallets.sort((a, b) => {
    if (a.active !== b.active) {
      return a.active ? -1 : 1;
    }
    const ca = isCreditWalletType(a.type as PaymentMethodType);
    const cb = isCreditWalletType(b.type as PaymentMethodType);
    if (ca !== cb) {
      return ca ? 1 : -1;
    }
    return a.name.localeCompare(b.name, 'es', { sensitivity: 'base' });
  });

  const walletIds = wallets.map((w) => w.id);
  const expenseSums =
    walletIds.length === 0
      ? []
      : await prisma.expense.groupBy({
          by: ['wallet_id'],
          where: {
            wallet_id: { in: walletIds },
            is_paid: false,
          },
          _sum: { amount: true },
        });

  const spentMap = new Map(
    expenseSums.map((e) => [e.wallet_id, Number(e._sum.amount ?? 0)]),
  );

  const hasCreditWallet = wallets.some((w) =>
    isCreditWalletType(w.type as PaymentMethodType),
  );
  const loanMap = hasCreditWallet
    ? await loadLoanOutstandingByWallet(ownerFilter)
    : new Map<number, number>();

  return wallets.map((w) => {
    const spent = spentMap.get(w.id) ?? 0;
    const loans = isCreditWalletType(w.type as PaymentMethodType)
      ? (loanMap.get(w.id) ?? 0)
      : 0;
    return mapWalletRowToListDto(w, spent, loans);
  });
}

export async function createWalletForDefaultUser(data: CreateWalletInput) {
  const defaultUser = await prisma.user.findFirst({
    where: { active: true },
    select: { id: true },
  });

  if (!defaultUser) {
    throw new DomainError('NO_DEFAULT_USER', 'No active user found to own wallet');
  }

  const assignee_user_id = await resolveWalletAssignee(
    'user',
    defaultUser.id,
    data.assignee_user_id,
  );

  return prisma.wallet.create({
    data: {
      name: data.name,
      amount: data.amount,
      credit_limit: data.credit_limit,
      temporary_credit_limit: data.temporary_credit_limit ?? null,
      temporary_credit_limit_as_of:
        data.temporary_credit_limit != null && data.temporary_credit_limit > 0
          ? new Date()
          : null,
      type: data.type,
      provider_icon_key: data.provider_icon_key ?? null,
      active: data.active,
      include_in_liquidity: resolveIncludeInLiquidity(
        data.type,
        data.include_in_liquidity,
      ),
      cutoff_day: data.cutoff_day,
      due_day: data.due_day,
      ...resolveCardTerms(
        data.type,
        data.minimum_payment,
        data.apr_annual,
        data.cat_annual,
      ),
      ...resolveGoalFields(data.type, data.goal_amount, data.goal_due_date),
      user_id: defaultUser.id,
      house_id: null,
      assignee_user_id,
    },
  });
}

export async function createWalletForUser(
  userId: number,
  data: CreateWalletInput,
) {
  const assignee_user_id = await resolveWalletAssignee('user', userId, data.assignee_user_id);

  return prisma.wallet.create({
    data: {
      name: data.name,
      amount: data.amount,
      credit_limit: data.credit_limit,
      temporary_credit_limit: data.temporary_credit_limit ?? null,
      temporary_credit_limit_as_of:
        data.temporary_credit_limit != null && data.temporary_credit_limit > 0
          ? new Date()
          : null,
      type: data.type,
      provider_icon_key: data.provider_icon_key ?? null,
      active: data.active,
      include_in_liquidity: resolveIncludeInLiquidity(
        data.type,
        data.include_in_liquidity,
      ),
      cutoff_day: data.cutoff_day,
      due_day: data.due_day,
      ...resolveCardTerms(
        data.type,
        data.minimum_payment,
        data.apr_annual,
        data.cat_annual,
      ),
      ...resolveGoalFields(data.type, data.goal_amount, data.goal_due_date),
      user_id: userId,
      house_id: null,
      assignee_user_id,
    },
  });
}

export async function createWalletForOwner(
  ownerType: 'user' | 'house',
  ownerId: number,
  data: CreateWalletInput,
) {
  const assignee_user_id = await resolveWalletAssignee(
    ownerType,
    ownerId,
    data.assignee_user_id,
  );

  const isGoal = isGoalWalletType(data.type);

  return prisma.wallet.create({
    data: {
      name: data.name,
      amount: data.amount,
      credit_limit: isGoal ? null : data.credit_limit,
      temporary_credit_limit: isGoal
        ? null
        : (data.temporary_credit_limit ?? null),
      temporary_credit_limit_as_of:
        !isGoal &&
        data.temporary_credit_limit != null &&
        data.temporary_credit_limit > 0
          ? new Date()
          : null,
      type: data.type,
      provider_icon_key: data.provider_icon_key ?? null,
      active: data.active,
      include_in_liquidity: resolveIncludeInLiquidity(
        data.type,
        data.include_in_liquidity,
      ),
      cutoff_day: isGoal ? null : data.cutoff_day,
      due_day: isGoal ? null : data.due_day,
      ...resolveCardTerms(
        data.type,
        data.minimum_payment,
        data.apr_annual,
        data.cat_annual,
      ),
      ...resolveGoalFields(data.type, data.goal_amount, data.goal_due_date),
      user_id: ownerType === 'user' ? ownerId : null,
      house_id: ownerType === 'house' ? ownerId : null,
      assignee_user_id,
    },
    include: ASSIGNEE_INCLUDE,
  });
}

export async function updateWalletMetadataForOwner(
  id: number,
  data: UpdateWalletInput,
  ownerFilter: OwnerFilter,
) {
  const existing = await prisma.wallet.findFirst({
    where: { id, ...ownerFilter },
  });
  if (!existing) {
    throw new DomainError('P2025', 'Wallet not found');
  }

  const {
    assignee_user_id: assigneePatch,
    minimum_payment: minimumPaymentPatch,
    apr_annual: aprAnnualPatch,
    cat_annual: catAnnualPatch,
    ...rest
  } = data;
  const ownerType = existing.house_id != null ? 'house' : 'user';
  const ownerId = existing.house_id ?? existing.user_id;
  if (ownerId == null) {
    throw new DomainError('P2025', 'Wallet has no owner');
  }

  let assignee_user_id: number | null | undefined;
  if (assigneePatch !== undefined) {
    assignee_user_id = await resolveWalletAssignee(
      ownerType,
      ownerId,
      assigneePatch,
      existing.assignee_user_id,
    );
  }

  const effectiveType = (data.type ?? existing.type) as PaymentMethodType;
  const {
    goal_amount: goalAmountPatch,
    goal_due_date: goalDueDatePatch,
    ...restWithoutGoals
  } = rest;
  const prismaData: Record<string, unknown> = {
    ...restWithoutGoals,
    ...(assigneePatch !== undefined ? { assignee_user_id } : {}),
  };

  if (
    data.type !== undefined ||
    goalAmountPatch !== undefined ||
    goalDueDatePatch !== undefined
  ) {
    const goals = resolveGoalFields(
      effectiveType,
      goalAmountPatch !== undefined
        ? goalAmountPatch
        : existing.goal_amount == null
          ? null
          : Number(existing.goal_amount),
      goalDueDatePatch !== undefined
        ? goalDueDatePatch
        : existing.goal_due_date == null
          ? null
          : formatCalendarDate(existing.goal_due_date),
    );
    prismaData.goal_amount = goals.goal_amount;
    prismaData.goal_due_date = goals.goal_due_date;
  }

  if (
    data.type !== undefined ||
    minimumPaymentPatch !== undefined ||
    aprAnnualPatch !== undefined ||
    catAnnualPatch !== undefined
  ) {
    const terms = resolveCardTerms(
      effectiveType,
      minimumPaymentPatch !== undefined
        ? minimumPaymentPatch
        : existing.minimum_payment == null
          ? null
          : Number(existing.minimum_payment),
      aprAnnualPatch !== undefined
        ? aprAnnualPatch
        : existing.apr_annual == null
          ? null
          : Number(existing.apr_annual),
      catAnnualPatch !== undefined
        ? catAnnualPatch
        : existing.cat_annual == null
          ? null
          : Number(existing.cat_annual),
    );
    prismaData.minimum_payment = terms.minimum_payment;
    prismaData.apr_annual = terms.apr_annual;
    prismaData.cat_annual = terms.cat_annual;
  }

  if (data.include_in_liquidity !== undefined || data.type !== undefined) {
    prismaData.include_in_liquidity = resolveIncludeInLiquidity(
      effectiveType,
      data.include_in_liquidity ?? existing.include_in_liquidity,
    );
  }

  if (data.temporary_credit_limit !== undefined) {
    if (data.temporary_credit_limit == null) {
      prismaData.temporary_credit_limit_as_of = null;
    } else {
      const prev =
        existing.temporary_credit_limit == null
          ? null
          : Number(existing.temporary_credit_limit);
      if (prev !== data.temporary_credit_limit) {
        prismaData.temporary_credit_limit_as_of = new Date();
      }
    }
  }

  return prisma.wallet.update({
    where: { id },
    data: prismaData as Prisma.WalletUpdateInput,
    include: ASSIGNEE_INCLUDE,
  });
}

export async function deleteWalletIfUnusedForOwner(
  id: number,
  ownerFilter: OwnerFilter,
) {
  const existing = await prisma.wallet.findFirst({
    where: { id, ...ownerFilter },
  });
  if (!existing) {
    throw new DomainError('P2025', 'Wallet not found');
  }
  const byWallet = { where: { wallet_id: id }, select: { id: true } } as const;
  const asCardWallet = { where: { credit_card_wallet_id: id }, select: { id: true } } as const;
  const asSource = { where: { source_wallet_id: id }, select: { id: true } } as const;
  const related = await Promise.all([
    prisma.expense.findFirst(byWallet),
    prisma.expenseTemplate.findFirst(byWallet),
    prisma.incomeTemplate.findFirst(byWallet),
    prisma.income.findFirst(byWallet),
    prisma.budgetAllocation.findFirst(byWallet),
    prisma.creditCardStatementImport.findFirst(byWallet),
    prisma.creditCardPayment.findFirst({
      where: { OR: [{ credit_card_wallet_id: id }, { source_wallet_id: id }] },
      select: { id: true },
    }),
    prisma.creditCardPaymentPlan.findFirst(asCardWallet),
    prisma.creditCardScheduledPayment.findFirst(asCardWallet),
    prisma.creditCardInstallmentPlan.findFirst(asCardWallet),
    prisma.loan.findFirst({
      where: { OR: [{ source_wallet_id: id }, { linked_wallet_id: id }] },
      select: { id: true },
    }),
    prisma.loanPayment.findFirst(asSource),
    prisma.lenderPayment.findFirst(asSource),
    prisma.walletTransfer.findFirst({
      where: { OR: [{ from_wallet_id: id }, { to_wallet_id: id }] },
      select: { id: true },
    }),
  ]);

  if (related.some(Boolean)) {
    throw new DomainError(
      'WALLET_IN_USE',
      'La billetera tiene registros asociados (gastos, ingresos, transferencias, préstamos, pagos de tarjeta o programados) y no puede eliminarse. Desactívala desde Editar si ya no la usas.',
    );
  }

  await prisma.wallet.delete({ where: { id } });
}


/** Current balance (funding/goal) or debt (cards) of an owned wallet; null when not found. */
export async function getWalletAmountForOwner(
  id: number,
  ownerFilter: OwnerFilter,
): Promise<number | null> {
  const wallet = await prisma.wallet.findFirst({
    where: { id, ...ownerFilter },
    select: { amount: true },
  });
  return wallet ? Number(wallet.amount) : null;
}
