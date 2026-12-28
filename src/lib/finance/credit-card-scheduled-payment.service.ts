import prisma from '@/lib/prisma';
import { PaymentMethodType, type Prisma } from '@/generated/prisma/client';
import {
  parseCalendarDate,
  todayCalendarDate,
  startOfCalendarDay,
  endOfCalendarDay,
  wallClockDay,
  wallClockDayRange,
} from '@/lib/calendar-dates';
import type { OwnerFilter } from '@/lib/server/get-owner-context';
import type {
  CreateCreditCardScheduledPaymentInput,
  UpdateCreditCardScheduledPaymentInput,
} from '@/schemas/credit-card-scheduled-payment.schema';
import { ensureCreditWalletType } from '@/lib/finance/wallet-accounting';
import {
  getFortnightYmdBounds,
  ymdFallsInFortnight,
} from '@/lib/fortnight-calendar';
import { DomainError } from '@/lib/finance/domain-error';
import {
  cardPaymentMatchWindow,
  pickCardPaymentMatch,
} from '@/lib/finance/card-payment-match';

export type CreditCardScheduledPaymentItem = {
  id: number;
  creditCardWalletId: number;
  dueDate: string;
  amount: number;
  label: string | null;
  status: 'SCHEDULED' | 'PAID';
  paidAt: string | null;
};

const creditCardWalletTypes: PaymentMethodType[] = [
  PaymentMethodType.CREDIT_CARD,
  PaymentMethodType.DEPARTMENT_STORE_CARD,
];

function decimalToNumber(value: unknown): number {
  if (
    typeof value === 'object' &&
    value != null &&
    'toNumber' in value &&
    typeof (value as { toNumber: () => number }).toNumber === 'function'
  ) {
    return (value as { toNumber: () => number }).toNumber();
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

const mapRow = (row: {
  id: number;
  credit_card_wallet_id: number;
  due_date: Date;
  amount: unknown;
  label: string | null;
  status: 'SCHEDULED' | 'PAID';
  paid_at: Date | null;
}): CreditCardScheduledPaymentItem => ({
  id: row.id,
  creditCardWalletId: row.credit_card_wallet_id,
  dueDate: wallClockDay(row.due_date),
  amount: decimalToNumber(row.amount),
  label: row.label,
  status: row.status,
  paidAt: row.paid_at ? wallClockDay(row.paid_at) : null,
});

async function assertCreditCardWallet(
  walletId: number,
  ownerFilter: OwnerFilter,
) {
  const wallet = await prisma.wallet.findFirst({
    where: {
      id: walletId,
      ...ownerFilter,
      type: { in: creditCardWalletTypes },
    },
    select: {
      id: true,
      type: true,
      user_id: true,
      house_id: true,
    },
  });

  if (!wallet) {
    throw new DomainError('WALLET_NOT_FOUND', 'Tarjeta no encontrada');
  }

  ensureCreditWalletType(wallet);
  return wallet;
}

export async function listScheduledPaymentsForCard(
  walletId: number,
  ownerFilter: OwnerFilter,
): Promise<CreditCardScheduledPaymentItem[]> {
  await assertCreditCardWallet(walletId, ownerFilter);

  const rows = await prisma.creditCardScheduledPayment.findMany({
    where: {
      credit_card_wallet_id: walletId,
      ...ownerFilter,
    },
    orderBy: [{ due_date: 'asc' }, { id: 'asc' }],
  });

  return rows.map(mapRow);
}

export async function getNextUncoveredScheduledPayment(
  walletId: number,
  ownerFilter: OwnerFilter,
  asOfYmd: string = todayCalendarDate(),
  untilYmd?: string,
): Promise<CreditCardScheduledPaymentItem | null> {
  const asOf = parseCalendarDate(asOfYmd);
  const row = await prisma.creditCardScheduledPayment.findFirst({
    where: {
      credit_card_wallet_id: walletId,
      ...ownerFilter,
      status: 'SCHEDULED',
      due_date: untilYmd
        ? wallClockDayRange(asOf, parseCalendarDate(untilYmd))
        : { gte: asOf },
    },
    orderBy: [{ due_date: 'asc' }, { id: 'asc' }],
  });

  return row ? mapRow(row) : null;
}

export async function createScheduledPayment(
  walletId: number,
  ownerFilter: OwnerFilter,
  input: CreateCreditCardScheduledPaymentInput,
): Promise<CreditCardScheduledPaymentItem> {
  const wallet = await assertCreditCardWallet(walletId, ownerFilter);

  const row = await prisma.creditCardScheduledPayment.create({
    data: {
      credit_card_wallet_id: walletId,
      due_date: parseCalendarDate(input.due_date),
      amount: input.amount,
      label: input.label ?? null,
      user_id: wallet.user_id,
      house_id: wallet.house_id,
    },
  });

  return mapRow(row);
}

export async function updateScheduledPayment(
  paymentId: number,
  walletId: number,
  ownerFilter: OwnerFilter,
  input: UpdateCreditCardScheduledPaymentInput,
): Promise<CreditCardScheduledPaymentItem> {
  const existing = await prisma.creditCardScheduledPayment.findFirst({
    where: {
      id: paymentId,
      credit_card_wallet_id: walletId,
      ...ownerFilter,
    },
  });

  if (!existing) {
    throw new DomainError('NOT_FOUND', 'Cuota programada no encontrada');
  }

  if (existing.status === 'PAID') {
    throw new DomainError('ALREADY_PAID', 'No se puede editar una cuota ya cubierta');
  }

  const row = await prisma.creditCardScheduledPayment.update({
    where: { id: paymentId },
    data: {
      ...(input.due_date != null
        ? { due_date: parseCalendarDate(input.due_date) }
        : {}),
      ...(input.amount != null ? { amount: input.amount } : {}),
      ...(input.label !== undefined ? { label: input.label } : {}),
    },
  });

  return mapRow(row);
}

/** `walletId` null = any card of the owner (the MCP `delete` tool has only the id). */
export async function deleteScheduledPayment(
  paymentId: number,
  walletId: number | null,
  ownerFilter: OwnerFilter,
): Promise<void> {
  const existing = await prisma.creditCardScheduledPayment.findFirst({
    where: {
      id: paymentId,
      ...(walletId != null ? { credit_card_wallet_id: walletId } : {}),
      ...ownerFilter,
    },
  });

  if (!existing) {
    throw new DomainError('NOT_FOUND', 'Cuota programada no encontrada');
  }

  if (existing.status === 'PAID') {
    throw new DomainError('ALREADY_PAID', 'No se puede eliminar una cuota ya cubierta');
  }

  await prisma.creditCardScheduledPayment.delete({ where: { id: paymentId } });
}

export async function markScheduledPaymentPaid(
  scheduledPaymentId: number,
  creditCardPaymentId?: number,
  tx: Prisma.TransactionClient = prisma,
): Promise<CreditCardScheduledPaymentItem | null> {
  const existing = await tx.creditCardScheduledPayment.findUnique({
    where: { id: scheduledPaymentId },
  });

  if (!existing || existing.status === 'PAID') {
    return null;
  }

  const row = await tx.creditCardScheduledPayment.update({
    where: { id: scheduledPaymentId },
    data: {
      status: 'PAID',
      paid_at: new Date(),
      ...(creditCardPaymentId != null
        ? { credit_card_payment_id: creditCardPaymentId }
        : {}),
    },
  });

  return mapRow(row);
}

/**
 * Marks the scheduled row a card payment settles (due ±7 days, see
 * {@link pickCardPaymentMatch}). Runs on the payment's transaction so the
 * payment and the match commit together.
 */
export async function coverScheduledPaymentForCardPayment(
  tx: Prisma.TransactionClient,
  walletId: number,
  ownerFilter: OwnerFilter,
  paidAtYmd: string,
  amount: number,
  creditCardPaymentId?: number,
): Promise<CreditCardScheduledPaymentItem | null> {
  const candidates = await tx.creditCardScheduledPayment.findMany({
    where: {
      credit_card_wallet_id: walletId,
      ...ownerFilter,
      status: 'SCHEDULED',
      due_date: cardPaymentMatchWindow(paidAtYmd),
    },
    orderBy: [{ due_date: 'asc' }, { id: 'asc' }],
  });

  const target = pickCardPaymentMatch(
    candidates.map((row) => ({ id: row.id, amount: decimalToNumber(row.amount) })),
    amount,
  );
  if (!target) {
    return null;
  }

  return markScheduledPaymentPaid(target.id, creditCardPaymentId, tx);
}

export type PlannerScheduledCardPaymentItem = CreditCardScheduledPaymentItem & {
  walletName: string;
  walletType: string;
  providerIconKey: string | null;
};

export async function listScheduledPaymentsForPlannerMonth(
  ownerFilter: OwnerFilter,
  year: number,
  month: number,
): Promise<{
  first: PlannerScheduledCardPaymentItem[];
  second: PlannerScheduledCardPaymentItem[];
}> {
  const firstBounds = getFortnightYmdBounds(year, month, 'FIRST');
  const secondBounds = getFortnightYmdBounds(year, month, 'SECOND');
  const from = startOfCalendarDay(firstBounds.startYmd);
  const to = endOfCalendarDay(secondBounds.endYmd);

  const rows = await prisma.creditCardScheduledPayment.findMany({
    where: {
      ...ownerFilter,
      status: 'SCHEDULED',
      due_date: wallClockDayRange(from, to),
      credit_card_wallet: {
        active: true,
        type: { in: creditCardWalletTypes },
      },
    },
    include: {
      credit_card_wallet: {
        select: {
          name: true,
          type: true,
          provider_icon_key: true,
          cutoff_day: true,
          due_day: true,
        },
      },
    },
    orderBy: [{ due_date: 'asc' }, { id: 'asc' }],
  });

  const mapped: PlannerScheduledCardPaymentItem[] = rows.map((row) => ({
    ...mapRow(row),
    walletName: row.credit_card_wallet.name,
    walletType: row.credit_card_wallet.type,
    providerIconKey: row.credit_card_wallet.provider_icon_key ?? null,
  }));

  return {
    first: mapped.filter((item) =>
      ymdFallsInFortnight(item.dueDate, year, month, 'FIRST'),
    ),
    second: mapped.filter((item) =>
      ymdFallsInFortnight(item.dueDate, year, month, 'SECOND'),
    ),
  };
}
