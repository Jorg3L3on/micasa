import { describe, expect, it, vi } from "vitest";
import {
  sendPaymentReminders,
  type PaymentReminderDb,
} from "./payment-reminder.service";

// 2026-12-24 12:00 in Mexico City; "tomorrow" is the 25th.
const NOW = new Date("2026-12-24T18:00:00.000Z");

function makeDb(opts: {
  expenses: {
    description: string;
    amount: number;
    user_id: number | null;
    house_id: number | null;
  }[];
  members?: { user_id: number; house_id: number }[];
  devices: { id: number; user_id: number; last_sent_at?: Date | null }[];
}) {
  const devices = opts.devices.map((d) => ({
    endpoint: `https://push.test/${d.id}`,
    p256dh: "k",
    auth: "a",
    last_sent_at: null as Date | null,
    ...d,
  }));
  const db = {
    expense: { findMany: vi.fn(async () => opts.expenses) },
    houseMember: { findMany: vi.fn(async () => opts.members ?? []) },
    pushSubscription: {
      findMany: vi.fn(async (args: { where: { user_id: { in: number[] } } }) =>
        devices.filter((d) => args.where.user_id.in.includes(d.user_id)),
      ),
      update: vi.fn(
        async (args: {
          where: { id: number };
          data: { last_sent_at: Date };
        }) => {
          const d = devices.find((x) => x.id === args.where.id)!;
          d.last_sent_at = args.data.last_sent_at;
        },
      ),
      delete: vi.fn(async () => undefined),
    },
  };
  return db as typeof db & PaymentReminderDb;
}

describe("sendPaymentReminders", () => {
  it("sends a notice with the name and amount of tomorrow's payment", async () => {
    const db = makeDb({
      expenses: [
        { description: "Renta", amount: 8500, user_id: 1, house_id: null },
      ],
      devices: [{ id: 1, user_id: 1 }],
    });
    const send = vi.fn(async (_target: unknown, _payload: string) => undefined);
    const summary = await sendPaymentReminders({ send, now: NOW, db });
    expect(summary.sent).toBe(1);
    const payload = JSON.parse(send.mock.calls[0][1]);
    expect(payload.title).toBe("Mañana pagas Renta");
    expect(payload.body).toContain("8,500.00");
  });

  it("does not duplicate the notice when run twice the same day", async () => {
    const db = makeDb({
      expenses: [
        { description: "Renta", amount: 8500, user_id: 1, house_id: null },
      ],
      devices: [{ id: 1, user_id: 1 }],
    });
    const send = vi.fn(async (_target: unknown, _payload: string) => undefined);
    await sendPaymentReminders({ send, now: NOW, db });
    const second = await sendPaymentReminders({ send, now: NOW, db });
    expect(send).toHaveBeenCalledTimes(1);
    expect(second.skipped).toBe(1);
  });

  it("notifies every house member for a house payment and only the owner for a personal one", async () => {
    const db = makeDb({
      expenses: [
        { description: "Luz", amount: 600, user_id: null, house_id: 7 },
        { description: "Gym", amount: 400, user_id: 1, house_id: null },
      ],
      members: [
        { user_id: 1, house_id: 7 },
        { user_id: 2, house_id: 7 },
      ],
      devices: [
        { id: 1, user_id: 1 },
        { id: 2, user_id: 2 },
        { id: 3, user_id: 3 },
      ],
    });
    const sent: Record<string, string> = {};
    await sendPaymentReminders({
      now: NOW,
      db,
      send: async (target, payload) => {
        sent[target.endpoint] = JSON.parse(payload).title;
      },
    });
    expect(sent["https://push.test/1"]).toBe("Mañana tienes 2 pagos");
    expect(sent["https://push.test/2"]).toBe("Mañana pagas Luz");
    expect(sent["https://push.test/3"]).toBeUndefined();
  });

  it("removes a device the push service says is gone", async () => {
    const db = makeDb({
      expenses: [
        { description: "Renta", amount: 1, user_id: 1, house_id: null },
      ],
      devices: [{ id: 1, user_id: 1 }],
    });
    const summary = await sendPaymentReminders({
      now: NOW,
      db,
      send: async () => {
        throw Object.assign(new Error("gone"), { statusCode: 410 });
      },
    });
    expect(summary.removed).toBe(1);
    expect(db.pushSubscription.delete).toHaveBeenCalled();
  });
});
