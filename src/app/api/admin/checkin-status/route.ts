import { NextRequest, NextResponse } from 'next/server';
import { Role } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '@/lib/db/prismaClient';
import { verifyAuth } from '@/lib/auth/utils';
import { getCheckinState } from '@/lib/checkin/gate';

function authErrorResponse(error: unknown) {
  if (error instanceof Error) {
    if (error.message.includes('Unauthorized')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (error.message.includes('Forbidden')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  return null;
}

/** Current state of the QR check-in switch for the active edition */
export async function GET(request: NextRequest) {
  try {
    await verifyAuth(request, [Role.ADMIN, Role.SUPER_ADMIN]);
    const state = await getCheckinState();
    if (!state) return NextResponse.json({ error: 'No active conference edition configured' }, { status: 400 });
    return NextResponse.json({ openDay: state.openDay, editionName: state.editionName });
  } catch (error) {
    console.error('Check-in status error:', error);
    return authErrorResponse(error) ?? NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

const setStatusSchema = z.object({
  // A day opens QR check-in for that day only (closing any other); null closes it
  openDay: z.enum(['day1', 'day2', 'day3']).nullable(),
});

/** Opens QR check-in for one day, or closes it */
export async function POST(request: NextRequest) {
  try {
    await verifyAuth(request, [Role.ADMIN, Role.SUPER_ADMIN]);

    const validation = setStatusSchema.safeParse(await request.json());
    if (!validation.success) {
      return NextResponse.json({ error: 'Invalid input', details: validation.error.format() }, { status: 400 });
    }

    const state = await getCheckinState();
    if (!state) return NextResponse.json({ error: 'No active conference edition configured' }, { status: 400 });

    await prisma.conferenceEdition.update({
      where: { id: state.editionId },
      data: { checkinOpenDay: validation.data.openDay },
    });

    return NextResponse.json({ openDay: validation.data.openDay, editionName: state.editionName });
  } catch (error) {
    console.error('Set check-in status error:', error);
    return authErrorResponse(error) ?? NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
