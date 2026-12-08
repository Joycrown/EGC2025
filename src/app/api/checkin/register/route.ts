import { NextRequest, NextResponse } from 'next/server';
import { checkCheckinToken } from '@/lib/checkin/gate';
import { markPresent } from '@/lib/attendance/markPresent';
import {
  parseQuickRegisterInput,
  findExistingAccounts,
  withCheckinStatus,
  createQuickRegistration,
} from '@/lib/registration/quickRegister';

/**
 * QR check-in → "I'm new": registers the person and checks them in for the open day.
 * If their phone/email (or, for a child, their name) already has an account, nothing
 * is created — the matching account(s) come back so the page can ask "Is this you?".
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();

    const gate = await checkCheckinToken(body.token);
    if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: 400 });

    const parsed = parseQuickRegisterInput(body);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const { input } = parsed;

    const existing = await findExistingAccounts(input);
    if (existing.length > 0) {
      return NextResponse.json({
        found: true,
        users: await withCheckinStatus(existing, gate.editionId, gate.day),
      });
    }

    const user = await createQuickRegistration(input, gate.editionId);
    await markPresent(user.id, gate.editionId, gate.day);

    return NextResponse.json({
      success: true,
      fullName: user.fullName,
      userId: user.id,
      role: user.role,
      day: gate.day,
    }, { status: 201 });
  } catch (err) {
    console.error('Quick register error:', err);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
