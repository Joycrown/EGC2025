import { NextRequest, NextResponse } from 'next/server';
import { DAY_LABELS, DAY_DATES } from '@/lib/qr/token';
import { checkCheckinToken } from '@/lib/checkin/gate';

export async function GET(request: NextRequest) {
  try {
    const gate = await checkCheckinToken(request.nextUrl.searchParams.get('token'));
    if (!gate.ok) return NextResponse.json({ valid: false, reason: gate.reason, error: gate.error }, { status: 400 });

    return NextResponse.json({
      valid: true,
      day: gate.day,
      dayLabel: DAY_LABELS[gate.day],
      date: DAY_DATES[gate.day],
    });
  } catch (err) {
    console.error('Verify check-in error:', err);
    return NextResponse.json({ valid: false, error: 'Server error' }, { status: 500 });
  }
}
