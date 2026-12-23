import prisma from '@/lib/prisma';
import type { PushSubscriptionInput } from '@/schemas/push-subscription.schema';

const LIST_SELECT = {
  id: true,
  endpoint: true,
  user_agent: true,
  created_at: true,
} as const;

/** Saves the device's subscription for the user. The same device (endpoint) re-subscribing replaces its keys; a device that changes user moves to the new user. */
export async function savePushSubscription(userId: number, input: PushSubscriptionInput) {
  const data = {
    user_id: userId,
    p256dh: input.keys.p256dh,
    auth: input.keys.auth,
    user_agent: input.user_agent ?? null,
  };
  return prisma.pushSubscription.upsert({
    where: { endpoint: input.endpoint },
    create: { endpoint: input.endpoint, ...data },
    update: data,
    select: LIST_SELECT,
  });
}

/** Only the user's own devices. */
export async function listPushSubscriptions(userId: number) {
  return prisma.pushSubscription.findMany({
    where: { user_id: userId },
    select: LIST_SELECT,
    orderBy: { created_at: 'desc' },
  });
}

/** Deletes the user's own subscription for that endpoint; returns whether one existed. */
export async function deletePushSubscription(userId: number, endpoint: string) {
  const result = await prisma.pushSubscription.deleteMany({
    where: { user_id: userId, endpoint },
  });
  return result.count > 0;
}
