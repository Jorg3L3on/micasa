import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import prisma from '@/lib/prisma';

const addHouseUserSchema = z.object({
  email: z.string().email(),
});

/**
 * GET /api/house-users?ownerType=house&ownerId=number
 * Returns users that are members of the given house.
 * Requires ownerType === "house".
 */
export async function GET(request: NextRequest) {
  try {
    return await withOwnerContext(request, async (context) => {
      const { ownerType, ownerId, role } = context;

      if (ownerType !== 'house') {
        return NextResponse.json(
          { error: 'Primero elige una casa' },
          { status: 400 },
        );
      }

      const memberships = await prisma.houseMember.findMany({
        where: { house_id: ownerId },
        include: {
          user: {
            select: { id: true, name: true, email: true },
          },
        },
      });

      const users = memberships.map((m) => ({
        id: m.user.id,
        name: m.user.name,
        email: m.user.email,
        role: m.role.toLowerCase(),
      }));

      return NextResponse.json({ users, role }, { status: 200 });
    });
  } catch (error) {
    console.error('Error fetching house users:', error);
    return NextResponse.json(
      { error: 'No se pudieron cargar los miembros' },
      { status: 500 },
    );
  }
}

/**
 * POST /api/house-users?ownerType=house&ownerId=number
 * Adds a user to the house by email.
 * Body: { email: string }
 * Requires ownerType === "house".
 */
export async function POST(request: NextRequest) {
  try {
    return await withOwnerContext(request, async (context) => {
      const { ownerType, ownerId, role } = context;

      if (ownerType !== 'house') {
        return NextResponse.json(
          { error: 'Primero elige una casa' },
          { status: 400 },
        );
      }

      if (role !== 'owner') {
        return NextResponse.json(
          { error: 'Solo el dueño de la casa puede agregar miembros' },
          { status: 403 },
        );
      }

      const body = await request.json();
      const { email } = addHouseUserSchema.parse(body);

      const user = await prisma.user.findUnique({
        where: { email },
      });

      if (!user) {
        return NextResponse.json(
          { error: 'No hay ninguna cuenta con ese correo' },
          { status: 400 },
        );
      }

      const existingMembership = await prisma.houseMember.findFirst({
        where: {
          house_id: ownerId,
          user_id: user.id,
        },
      });

      if (existingMembership) {
        return NextResponse.json(
          { error: 'Esa persona ya es parte de esta casa' },
          { status: 409 },
        );
      }

      await prisma.houseMember.create({
        data: {
          house_id: ownerId,
          user_id: user.id,
        },
      });

      return NextResponse.json({ success: true }, { status: 201 });
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Escribe un correo válido', details: error.issues },
        { status: 400 },
      );
    }
    console.error('Error adding house user:', error);
    return NextResponse.json(
      { error: 'No se pudo agregar al miembro' },
      { status: 500 },
    );
  }
}
