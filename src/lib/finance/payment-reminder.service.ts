import prisma from "@/lib/prisma";
import {
  addCalendarDays,
  endOfCalendarDay,
  formatCalendarDate,
  startOfCalendarDay,
  todayCalendarDate,
} from "@/lib/calendar-dates";

export type PushTarget = { endpoint: string; p256dh: string; auth: string };
export type PushSender = (target: PushTarget, payload: string) => Promise<void>;

type DuePayment = {
  description: string;
  amount: unknown;
  user_id: number | null;
  house_id: number | null;
};
type DeviceRow = PushTarget & {
  id: number;
  user_id: number;
  last_sent_at: Date | null;
};

/** The slice of the database this job touches, so tests can pass a fake. */
export type PaymentReminderDb = {
  expense: { findMany(args: Record<string, unknown>): Promise<DuePayment[]> };
  houseMember: {
    findMany(
      args: Record<string, unknown>,
    ): Promise<{ user_id: number; house_id: number }[]>;
  };
  pushSubscription: {
    findMany(args: Record<string, unknown>): Promise<DeviceRow[]>;
    update(args: Record<string, unknown>): Promise<unknown>;
    delete(args: Record<string, unknown>): Promise<unknown>;
  };
};

export type PaymentReminderSummary = {
  payments: number;
  users: number;
  sent: number;
  skipped: number;
  failed: number;
  removed: number;
};

const formatMoney = (value: unknown) =>
  new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" }).format(
    Number(value),
  );

export function buildReminderMessage(
  items: { description: string; amount: unknown }[],
) {
  if (items.length === 1) {
    const [item] = items;
    return {
      title: `Mañana pagas ${item.description}`,
      body: formatMoney(item.amount),
    };
  }
  return {
    title: `Mañana tienes ${items.length} pagos`,
    body: items
      .map((i) => `${i.description}: ${formatMoney(i.amount)}`)
      .join(" · "),
  };
}

const isGone = (error: unknown) => {
  const status = (error as { statusCode?: number } | null)?.statusCode;
  return status === 404 || status === 410;
};

/**
 * Sends one notification per user with the unpaid payments due tomorrow (Mexico City).
 * House payments go to every member; personal ones only to their owner.
 * A device that already got one today is skipped, so running twice never duplicates.
 */
export async function sendPaymentReminders(opts: {
  send: PushSender;
  now?: Date;
  db?: PaymentReminderDb;
}): Promise<PaymentReminderSummary> {
  const db = opts.db ?? (prisma as unknown as PaymentReminderDb);
  const now = opts.now ?? new Date();
  const today = todayCalendarDate(now);
  const tomorrow = addCalendarDays(today, 1);

  const due = await db.expense.findMany({
    where: {
      is_paid: false,
      payment_date: {
        gte: startOfCalendarDay(tomorrow),
        lte: endOfCalendarDay(tomorrow),
      },
    },
    select: { description: true, amount: true, user_id: true, house_id: true },
  });

  const houseIds = [
    ...new Set(
      due.map((p) => p.house_id).filter((id): id is number => id != null),
    ),
  ];
  const members = houseIds.length
    ? await db.houseMember.findMany({
        where: { house_id: { in: houseIds } },
        select: { user_id: true, house_id: true },
      })
    : [];

  const byUser = new Map<number, DuePayment[]>();
  const add = (userId: number, payment: DuePayment) => {
    const list = byUser.get(userId) ?? [];
    list.push(payment);
    byUser.set(userId, list);
  };
  for (const payment of due) {
    if (payment.house_id != null) {
      for (const m of members.filter((m) => m.house_id === payment.house_id))
        add(m.user_id, payment);
    } else if (payment.user_id != null) {
      add(payment.user_id, payment);
    }
  }

  const summary: PaymentReminderSummary = {
    payments: due.length,
    users: byUser.size,
    sent: 0,
    skipped: 0,
    failed: 0,
    removed: 0,
  };
  if (byUser.size === 0) return summary;

  const devices = await db.pushSubscription.findMany({
    where: { user_id: { in: [...byUser.keys()] } },
    select: {
      id: true,
      user_id: true,
      endpoint: true,
      p256dh: true,
      auth: true,
      last_sent_at: true,
    },
  });

  for (const device of devices) {
    if (
      device.last_sent_at &&
      formatCalendarDate(device.last_sent_at) === today
    ) {
      summary.skipped += 1;
      continue;
    }
    const message = buildReminderMessage(byUser.get(device.user_id) ?? []);
    try {
      await opts.send(device, JSON.stringify({ ...message, url: "/" }));
      await db.pushSubscription.update({
        where: { id: device.id },
        data: { last_sent_at: now },
      });
      summary.sent += 1;
    } catch (error) {
      if (isGone(error)) {
        await db.pushSubscription.delete({ where: { id: device.id } });
        summary.removed += 1;
      } else {
        summary.failed += 1;
      }
    }
  }
  return summary;
}
