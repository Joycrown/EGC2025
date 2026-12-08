import { NextRequest, NextResponse } from 'next/server';
import { getActiveEdition } from '@/lib/editions/activeEdition';
import {
  parseQuickRegisterInput,
  findExistingAccounts,
  createQuickRegistration,
} from '@/lib/registration/quickRegister';

/**
 * /register — the same quick form as QR check-in, but it only registers the
 * person for this year's conference. It never checks them in: that happens at
 * the venue by scanning the QR code.
 */
export async function POST(request: NextRequest) {
  try {
    const parsed = parseQuickRegisterInput(await request.json());
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const { input } = parsed;

    const existing = await findExistingAccounts(input);
    if (existing.length > 0) {
      // This page is public, so never reveal who a phone number or email belongs to —
      // only that it's registered. A child name match only echoes the name they typed.
      const childNameOnly = existing.every(a => a.matchedOn === 'name');
      return NextResponse.json({
        found: true,
        matchedOn: childNameOnly ? 'name' : 'contact',
        fullName: childNameOnly ? input.fullName : undefined,
      });
    }

    const activeEdition = await getActiveEdition();
    const user = await createQuickRegistration(input, activeEdition?.id ?? null);

    return NextResponse.json({ success: true, fullName: user.fullName }, { status: 201 });
  } catch (error) {
    console.error('Registration error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
