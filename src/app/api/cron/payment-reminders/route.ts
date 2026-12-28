import { NextRequest, NextResponse } from "next/server";
import * as webpush from "web-push";
import {
  SEND_TIMEOUT_MS,
  sendPaymentReminders,
} from "@/lib/finance/payment-reminder.service";

export const dynamic = "force-dynamic";

/** Daily job (Vercel Cron): push a notice the day before each unpaid payment. */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) {
    return NextResponse.json(
      { error: "Faltan las llaves VAPID" },
      { status: 503 },
    );
  }
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT ?? "mailto:avisos@micasa.app",
    publicKey,
    privateKey,
  );

  const summary = await sendPaymentReminders({
    send: async (target, payload) => {
      await webpush.sendNotification(
        {
          endpoint: target.endpoint,
          keys: { p256dh: target.p256dh, auth: target.auth },
        },
        payload,
        // Closes a silent socket, just after the service has given up on it.
        { timeout: SEND_TIMEOUT_MS + 1_000 },
      );
    },
  });
  return NextResponse.json(summary);
}
