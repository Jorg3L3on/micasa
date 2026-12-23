import prisma from "@/lib/prisma";
import type { PushSubscriptionInput } from "@/schemas/push-subscription.schema";

type PushSubscriptionRow = {
  id: number;
  endpoint: string;
  user_agent: string | null;
  created_at: Date;
};
type PushSubscriptionDelegate = {
  upsert(args: Record<string, unknown>): Promise<PushSubscriptionRow>;
  findMany(args: Record<string, unknown>): Promise<PushSubscriptionRow[]>;
  deleteMany(args: Record<string, unknown>): Promise<{ count: number }>;
  findFirst(args: Record<string, unknown>): Promise<PushDeviceKeys | null>;
};
type PushDeviceKeys = { endpoint: string; p256dh: string; auth: string };
// Typed locally so the check does not depend on a regenerated Prisma client.
const db = prisma as unknown as { pushSubscription: PushSubscriptionDelegate };

const LIST_SELECT = {
  id: true,
  endpoint: true,
  user_agent: true,
  created_at: true,
} as const;

/** Saves the device's subscription for the user. The same device (endpoint) re-subscribing replaces its keys; a device that changes user moves to the new user. */
export async function savePushSubscription(
  userId: number,
  input: PushSubscriptionInput,
) {
  const data = {
    user_id: userId,
    p256dh: input.keys.p256dh,
    auth: input.keys.auth,
    user_agent: input.user_agent ?? null,
  };
  return db.pushSubscription.upsert({
    where: { endpoint: input.endpoint },
    create: { endpoint: input.endpoint, ...data },
    update: data,
    select: LIST_SELECT,
  });
}

/** Only the user's own devices. */
export async function listPushSubscriptions(userId: number) {
  return db.pushSubscription.findMany({
    where: { user_id: userId },
    select: LIST_SELECT,
    orderBy: { created_at: "desc" },
  });
}

/** Deletes the user's own subscription for that endpoint; returns whether one existed. */
export async function deletePushSubscription(userId: number, endpoint: string) {
  const result = await db.pushSubscription.deleteMany({
    where: { user_id: userId, endpoint },
  });
  return result.count > 0;
}

/** The user's own device with its keys, for sending a test notice; null if it is not theirs. */
export async function findOwnPushDevice(userId: number, endpoint: string) {
  return db.pushSubscription.findFirst({
    where: { user_id: userId, endpoint },
    select: { endpoint: true, p256dh: true, auth: true },
  });
}
