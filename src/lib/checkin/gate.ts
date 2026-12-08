import { prisma } from '@/lib/db/prismaClient';
import { verifyCheckinToken, isCheckinDay, DAY_NAMES, type CheckinDay } from '@/lib/qr/token';

export interface CheckinState {
  editionId: string;
  editionName: string;
  /** The day QR check-in is open for, or null when it's closed */
  openDay: CheckinDay | null;
}

/**
 * Reads the check-in switch straight from the database — not from the cached
 * active edition — so Open/Close takes effect on the very next scan.
 */
export async function getCheckinState(): Promise<CheckinState | null> {
  const edition = await prisma.conferenceEdition.findFirst({
    where: { isActive: true },
    select: { id: true, name: true, checkinOpenDay: true },
  });
  if (!edition) return null;
  return {
    editionId: edition.id,
    editionName: edition.name,
    openDay: isCheckinDay(edition.checkinOpenDay) ? edition.checkinOpenDay : null,
  };
}

export type CheckinGateResult =
  | { ok: true; day: CheckinDay; editionId: string }
  | { ok: false; reason: 'invalid' | 'closed'; error: string };

/**
 * Decides whether a scanned QR code can be used to check in right now:
 * the code must be genuine AND an admin must have opened check-in for its day.
 * Used by every public check-in endpoint (verify, lookup, confirm, register).
 * Admin marking does not go through this — admins can always mark attendance.
 */
export async function checkCheckinToken(token: unknown): Promise<CheckinGateResult> {
  if (typeof token !== 'string' || !token) {
    return { ok: false, reason: 'invalid', error: 'No check-in code found. Please scan the QR code at the venue.' };
  }

  const result = verifyCheckinToken(token);
  if (!result.valid || !result.token) {
    return { ok: false, reason: 'invalid', error: result.error ?? 'Invalid QR code' };
  }
  const day = result.token.day;

  const state = await getCheckinState();
  if (!state || !state.openDay) {
    return { ok: false, reason: 'closed', error: 'Check-in is closed right now. Please see the registration desk.' };
  }
  if (state.openDay !== day) {
    return {
      ok: false,
      reason: 'closed',
      error: `This QR code is for ${DAY_NAMES[day]}, but check-in is open for ${DAY_NAMES[state.openDay]}. Please scan the QR code displayed at the venue today.`,
    };
  }

  return { ok: true, day, editionId: state.editionId };
}
