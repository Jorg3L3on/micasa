import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { withSessionActor } from "@/lib/server/with-session-actor";
import {
  deletePushSubscription,
  listPushSubscriptions,
  savePushSubscription,
} from "@/lib/finance/push-subscription.service";
import {
  deletePushSubscriptionSchema,
  pushSubscriptionSchema,
} from "@/schemas/push-subscription.schema";

async function sessionUserId(): Promise<number | NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  const userId = Number(session.user.id);
  if (!Number.isInteger(userId)) {
    return NextResponse.json({ error: "Usuario inválido" }, { status: 400 });
  }
  return userId;
}

const validationError = (error: z.ZodError) =>
  NextResponse.json(
    { error: "Error de validación", details: error.issues },
    { status: 400 },
  );

export async function GET() {
  try {
    const userId = await sessionUserId();
    if (userId instanceof NextResponse) return userId;
    const rows = await listPushSubscriptions(userId);
    return NextResponse.json(
      rows.map(
        (row: {
          id: number;
          endpoint: string;
          user_agent: string | null;
          created_at: Date;
        }) => ({
          id: row.id,
          endpoint: row.endpoint,
          user_agent: row.user_agent,
          created_at: row.created_at.toISOString(),
        }),
      ),
    );
  } catch (error) {
    console.error("Error listing push subscriptions:", error);
    return NextResponse.json(
      { error: "No se pudieron cargar los avisos" },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  return withSessionActor(request, async () => {
    try {
      const userId = await sessionUserId();
      if (userId instanceof NextResponse) return userId;
      const input = pushSubscriptionSchema.parse(await request.json());
      const saved = await savePushSubscription(userId, {
        ...input,
        user_agent:
          input.user_agent ?? request.headers.get("user-agent")?.slice(0, 300),
      });
      return NextResponse.json(
        { id: saved.id, endpoint: saved.endpoint },
        { status: 201 },
      );
    } catch (error) {
      if (error instanceof z.ZodError) return validationError(error);
      console.error("Error saving push subscription:", error);
      return NextResponse.json(
        { error: "No se pudo activar los avisos" },
        { status: 500 },
      );
    }
  });
}

export async function DELETE(request: NextRequest) {
  return withSessionActor(request, async () => {
    try {
      const userId = await sessionUserId();
      if (userId instanceof NextResponse) return userId;
      const { endpoint } = deletePushSubscriptionSchema.parse(
        await request.json(),
      );
      const removed = await deletePushSubscription(userId, endpoint);
      if (!removed) {
        return NextResponse.json(
          { error: "Suscripción no encontrada" },
          { status: 404 },
        );
      }
      return NextResponse.json({ deleted: true });
    } catch (error) {
      if (error instanceof z.ZodError) return validationError(error);
      console.error("Error deleting push subscription:", error);
      return NextResponse.json(
        { error: "No se pudo desactivar los avisos" },
        { status: 500 },
      );
    }
  });
}
