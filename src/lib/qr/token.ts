import { createHmac } from 'crypto';
import { publicBaseUrl } from '@/lib/siteUrl';

export type CheckinDay = 'day1' | 'day2' | 'day3';

export const CHECKIN_DAYS: CheckinDay[] = ['day1', 'day2', 'day3'];

export function isCheckinDay(value: unknown): value is CheckinDay {
  return typeof value === 'string' && (CHECKIN_DAYS as string[]).includes(value);
}

export const DAY_LABELS: Record<CheckinDay, string> = {
  day1: 'Day 1 — Friday, 11 December 2026',
  day2: 'Day 2 — Saturday, 12 December 2026',
  day3: 'Day 3 — Sunday, 13 December 2026',
};

export const DAY_NAMES: Record<CheckinDay, string> = {
  day1: 'Day 1',
  day2: 'Day 2',
  day3: 'Day 3',
};

export const DAY_DATES: Record<CheckinDay, string> = {
  day1: '2026-12-11',
  day2: '2026-12-12',
  day3: '2026-12-13',
};

export interface CheckinToken {
  day: CheckinDay;
  date: string;
  /** Only in QR codes made before the check-in switch existed. Ignored — the switch decides. */
  exp?: number;
}

function getSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET not set');
  return secret;
}

function sign(payload: string): string {
  return createHmac('sha256', getSecret()).update(payload).digest('hex');
}

/**
 * Generates the signed check-in code for a day. The code has no expiry: whether it
 * works is decided by the admin's check-in switch (see lib/checkin/gate.ts).
 * Each day's code is always the same, so it can be printed in advance.
 */
export function generateCheckinToken(day: CheckinDay): string {
  const payload: CheckinToken = { day, date: DAY_DATES[day] };
  const sig = sign(JSON.stringify(payload));
  return Buffer.from(JSON.stringify({ ...payload, sig })).toString('base64url');
}

export interface VerifyResult {
  valid: boolean;
  token?: CheckinToken;
  error?: string;
}

/** Checks a QR check-in code is genuine (signed by us, for a known day). Does not check the switch. */
export function verifyCheckinToken(raw: string): VerifyResult {
  try {
    const decoded = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    const { sig, ...payload } = decoded;
    if (sig !== sign(JSON.stringify(payload))) return { valid: false, error: 'Invalid QR code' };
    if (!isCheckinDay(payload.day)) return { valid: false, error: 'Unrecognised QR code' };
    return { valid: true, token: payload as CheckinToken };
  } catch {
    return { valid: false, error: 'Unrecognised QR code' };
  }
}

/** Returns the QR URL to encode — the check-in page on the main domain */
export function checkinUrl(day: CheckinDay): string {
  return `${publicBaseUrl()}/checkin?token=${generateCheckinToken(day)}`;
}
