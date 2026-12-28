import { NextRequest, NextResponse } from 'next/server';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import prisma from '@/lib/prisma';

/**
 * DELETE /api/house-users/[userId]?ownerType=house&ownerId=number
 * Removes a user from the house (deletes the membership).
 * Requires ownerType === "house". A house always keeps one owner (409).
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ userId: string }> },
) {
  try {
    return await withOwnerContext(request, async (context) => {
      const { ownerType, ownerId, role } = context;

      if (ownerType !== 'house') {
        return NextResponse.json(
          { error: 'Abre la casa para quitar a un miembro' },
          { status: 400 },
        );
      }

      if (role !== 'owner') {
        return NextResponse.json(
          { error: 'Solo el dueño puede quitar miembros' },
          { status: 403 },
        );
      }

      const { userId } = await params;
      const userIdNum = Number(userId);

      if (!userId || Number.isNaN(userIdNum)) {
        return NextResponse.json(
          { error: 'El miembro no es válido' },
          { status: 400 },
        );
      }

      const owners = await prisma.houseMember.findMany({
        where: { house_id: ownerId, role: 'OWNER' },
        select: { user_id: true },
      });
      // Without an owner nobody could manage the house again.
      if (owners.length > 0 && owners.every((owner) => owner.user_id === userIdNum)) {
        return NextResponse.json(
          { error: 'La casa necesita al menos un dueño: no puedes quitar al único que tiene.' },
          { status: 409 },
        );
      }

      await prisma.houseMember.deleteMany({
        where: {
          house_id: ownerId,
          user_id: userIdNum,
        },
      });

      return NextResponse.json({ success: true }, { status: 200 });
    });
  } catch (error) {
    console.error('Error deleting house member:', error);
    return NextResponse.json(
      { error: 'No se pudo quitar al miembro' },
      { status: 500 },
    );
  }
}
