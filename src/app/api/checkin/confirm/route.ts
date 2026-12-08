import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prismaClient';
import { checkCheckinToken } from '@/lib/checkin/gate';
import { markPresent } from '@/lib/attendance/markPresent';

export async function POST(request: NextRequest) {
  try {
    const { userId, token } = await request.json();
    if (!userId || !token) return NextResponse.json({ error: 'Missing fields' }, { status: 400 });

    const gate = await checkCheckinToken(token);
    if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: 400 });

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, fullName: true, role: true },
    });
    if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 });

    await markPresent(user.id, gate.editionId, gate.day);

    return NextResponse.json({
      success: true,
      fullName: user.fullName,
      role: user.role,
      day: gate.day,
    });
  } catch (err) {
    console.error('Confirm check-in error:', err);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
