import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prismaClient';
import { checkCheckinToken } from '@/lib/checkin/gate';
import { maskPhone, maskEmail } from '@/lib/registration/quickRegister';

export async function POST(request: NextRequest) {
  try {
    const { search, token } = await request.json();

    if (!search?.trim()) {
      return NextResponse.json({ error: 'Please enter a phone number, email or name' }, { status: 400 });
    }

    // The QR must be genuine and check-in open for its day
    const gate = await checkCheckinToken(token);
    if (!gate.ok) {
      return NextResponse.json({ error: gate.error }, { status: 400 });
    }

    const term = search.trim();

    // "Already checked in" only looks at this year's attendance — a 2025
    // record for the same day doesn't count.
    const users = await prisma.user.findMany({
      where: {
        OR: [
          { phoneNumber: { contains: term } },
          { email: { contains: term, mode: 'insensitive' } },
          { fullName: { contains: term, mode: 'insensitive' } },
        ],
      },
      select: {
        id: true,
        fullName: true,
        phoneNumber: true,
        email: true,
        role: true,
        attendances: {
          where: { editionId: gate.editionId },
          select: { day1: true, day2: true, day3: true, editionId: true },
          take: 1,
        },
      },
      take: 5,
    });

    if (users.length === 0) {
      return NextResponse.json({ users: [], notFound: true });
    }

    // Mask sensitive data — show enough to identify without exposing full details
    const safe = users.map(u => ({
      id: u.id,
      fullName: u.fullName,
      role: u.role,
      isChild: u.role === 'CHILD',
      // Show partial phone/email for identification
      phoneHint: maskPhone(u.phoneNumber),
      emailHint: maskEmail(u.email),
      // Whether they're already checked in for this day
      alreadyCheckedIn: u.attendances[0]?.[gate.day] === true,
    }));

    return NextResponse.json({ users: safe, notFound: false });
  } catch (err) {
    console.error('Lookup error:', err);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
