import { NextRequest, NextResponse } from 'next/server';
import { Role } from '@prisma/client';
import { verifyAuth } from '@/lib/auth/utils';
import { getActiveEdition } from '@/lib/editions/activeEdition';
import { markPresent } from '@/lib/attendance/markPresent';
import { DAY_NAMES } from '@/lib/qr/token';
import { z } from 'zod';

const markAttendanceSchema = z.object({
  userIds: z.array(z.string()).min(1, 'At least one user ID is required.'),
  conferenceDay: z.enum(['day1', 'day2', 'day3']),
});

export async function POST(request: NextRequest) {
  try {
    await verifyAuth(request, [Role.ADMIN, Role.SUPER_ADMIN]);

    const body = await request.json();
    const validation = markAttendanceSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json({ error: 'Invalid input', details: validation.error.format() }, { status: 400 });
    }

    const { userIds, conferenceDay } = validation.data;

    const activeEdition = await getActiveEdition();
    if (!activeEdition) {
      return NextResponse.json({ error: 'No active conference edition configured' }, { status: 400 });
    }

    // Admins can mark any day at any time — the QR check-in switch doesn't apply here
    for (const userId of userIds) {
      await markPresent(userId, activeEdition.id, conferenceDay);
    }

    return NextResponse.json({
      message: `Successfully marked ${userIds.length} user(s) as present for ${DAY_NAMES[conferenceDay]}.`,
    }, { status: 200 });

  } catch (error: unknown) {
    console.error('Mark Attendance Error:', error);
    if (error instanceof Error) {
      if (error.message.includes('Unauthorized')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      if (error.message.includes('Forbidden')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
