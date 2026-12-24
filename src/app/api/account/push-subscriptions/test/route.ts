import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import * as webpush from "web-push";
import { auth } from "@/lib/auth";
import { withSessionActor } from "@/lib/server/with-session-actor";
import { findOwnPushDevice } from "@/lib/finance/push-subscription.service";
import { deletePushSubscriptionSchema } from "@/schemas/push-subscription.schema";

export const dynamic = "force-dynamic";

/** Sends a test notice to one of the signed-in user's own devices. */
export async function POST(request: NextRequest) {
  return withSessionActor(request, () => sendTest(request));
}

async function sendTest(request: NextRequest) {
  const session = await auth();
  const userId = Number(session?.user?.id);
  if (!session?.user?.id || !Number.isInteger(userId)) {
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
  try {
    const { endpoint } = deletePushSubscriptionSchema.parse(
      await request.json(),
    );
    const device = await findOwnPushDevice(userId, endpoint);
    if (!device) {
      return NextResponse.json(
        { error: "Suscripción no encontrada" },
        { status: 404 },
      );
    }
    webpush.setVapidDetails(
      process.env.VAPID_SUBJECT ?? "mailto:avisos@micasa.app",
      publicKey,
      privateKey,
    );
    await webpush.sendNotification(
      {
        endpoint: device.endpoint,
        keys: { p256dh: device.p256dh, auth: device.auth },
      },
      JSON.stringify({
        title: "Avisos activados",
        body: "Así te avisaremos la víspera de cada pago.",
        url: "/settings/account",
      }),
    );
    return NextResponse.json({ sent: true });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Error de validación", details: error.issues },
        { status: 400 },
      );
    }
    console.error("Error sending test push:", error);
    return NextResponse.json(
      { error: "No se pudo enviar el aviso de prueba" },
      { status: 502 },
    );
  }
}
