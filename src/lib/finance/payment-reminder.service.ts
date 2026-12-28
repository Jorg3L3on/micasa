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

/**
 * Devices notified at the same time. Each one is marked right after its own
 * send, so this is also the most DB connections the job can hold (pool max: 10).
 */
const SEND_CONCURRENCY = 10;

/** A push service that has not answered by then stops blocking the others. */
export const SEND_TIMEOUT_MS = 10_000;

class SendTimeoutError extends Error {}

const withTimeout = async (work: Promise<void>, ms: number) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SendTimeoutError("Push timeout")), ms);
  });
  try {
    await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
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

  const markSent = (device: DeviceRow) => {
    const update = () =>
      db.pushSubscription.update({
        where: { id: device.id },
        data: { last_sent_at: now },
      });
    // One retry: a dropped connection can hit several marks at once, and an
    // unmarked device would be notified again if the job runs twice today.
    return update().catch(update);
  };

  const notify = async (device: DeviceRow) => {
    if (
      device.last_sent_at &&
      formatCalendarDate(device.last_sent_at) === today
    ) {
      summary.skipped += 1;
      return;
    }
    const message = buildReminderMessage(byUser.get(device.user_id) ?? []);
    try {
      await withTimeout(
        opts.send(device, JSON.stringify({ ...message, url: "/" })),
        SEND_TIMEOUT_MS,
      );
      await markSent(device);
      summary.sent += 1;
    } catch (error) {
      try {
        if (isGone(error)) {
          await db.pushSubscription.delete({ where: { id: device.id } });
          summary.removed += 1;
          return;
        }
        // The push may have been delivered without its answer reaching us:
        // count it as failed, but mark it so a second run never duplicates it.
        if (error instanceof SendTimeoutError) await markSent(device);
      } catch {
        // Its own bookkeeping failed; the other devices go on.
      }
      summary.failed += 1;
    }
  };

  // The workers share one iterator, so each device is taken exactly once.
  const queue = devices.values();
  await Promise.all(
    Array.from({ length: SEND_CONCURRENCY }, async () => {
      for (const device of queue) await notify(device);
    }),
  );
  return summary;
}
