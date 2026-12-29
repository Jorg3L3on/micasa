import '@/lib/zod-spanish';
import { z } from 'zod';

export const pushSubscriptionSchema = z.object({
  endpoint: z.string().trim().url('Endpoint inválido').max(2048),
  keys: z.object({
    p256dh: z.string().trim().min(1).max(256),
    auth: z.string().trim().min(1).max(128),
  }),
  user_agent: z.string().trim().max(300).optional(),
});

export const deletePushSubscriptionSchema = z.object({
  endpoint: z.string().trim().url('Endpoint inválido').max(2048),
});

export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>;
