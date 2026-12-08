import { Role } from '@prisma/client';
import { randomBytes } from 'crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '@/lib/db/prismaClient';
import { generateEgcUserId } from '@/lib/auth/userService';
import type { CheckinDay } from '@/lib/qr/token';

/**
 * Quick registration — the short form used both on /register (register only)
 * and on the QR check-in page's "I'm new" screen (register + check in).
 * No password: these accounts can't log in unless the person later sets one
 * with "Forgot password" (only possible if they gave an email).
 */

export const ATTENDEE_TYPES = ['MEMBER', 'GUEST', 'MINISTER', 'CHILD'] as const;
export type AttendeeType = (typeof ATTENDEE_TYPES)[number];

const ROLE_MAP: Record<AttendeeType, Role> = {
  MEMBER: Role.MEMBER,
  GUEST: Role.INVITEE,
  MINISTER: Role.MINISTER,
  CHILD: Role.CHILD,
};

const optionalText = z.string().trim().optional().default('');

const inputSchema = z.object({
  firstName: z.string().trim().min(1, 'First and last name are required'),
  lastName: z.string().trim().min(1, 'First and last name are required'),
  phone: optionalText,
  email: optionalText.transform(v => v.toLowerCase()),
  gender: z.string().trim().min(1, 'Gender is required'),
  address: optionalText,
  attendeeType: z.enum(ATTENDEE_TYPES).default('MEMBER'),
  /** Skip the child name match — the person said "this is a different child" */
  registerAnyway: z.boolean().optional().default(false),
});

export type QuickRegisterInput = z.infer<typeof inputSchema> & { fullName: string };

export function parseQuickRegisterInput(body: unknown):
  | { ok: true; input: QuickRegisterInput }
  | { ok: false; error: string } {
  const parsed = inputSchema.safeParse(body);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid details' };

  const data = parsed.data;
  const isChild = data.attendeeType === 'CHILD';
  // The form hides phone/email for children — ignore anything typed before switching to Child
  const phone = isChild ? '' : data.phone;
  const email = isChild ? '' : data.email;

  if (!isChild && !phone && !email) return { ok: false, error: 'Phone number or email is required' };
  if (email && !z.string().email().safeParse(email).success) return { ok: false, error: 'Please enter a valid email address' };

  const fullName = `${data.firstName} ${data.lastName}`.replace(/\s+/g, ' ');
  return { ok: true, input: { ...data, phone, email, fullName } };
}

// ── Finding existing accounts ─────────────────────────────────────────

export type MatchReason = 'phone' | 'email' | 'name';

export interface ExistingAccount {
  id: string;
  fullName: string;
  role: Role;
  phoneHint: string | null;
  emailHint: string | null;
  matchedOn: MatchReason;
}

export const maskPhone = (phone: string | null) => (phone ? `***${phone.slice(-4)}` : null);
export const maskEmail = (email: string | null) => (email ? `${email[0]}***@${email.split('@')[1] ?? ''}` : null);

/** Last 10 digits, so "+234 803 123 4567" and "08031234567" are the same number */
function phoneKey(phone: string): string | null {
  const digits = phone.replace(/[^0-9]/g, '');
  if (digits.length < 7) return null;
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

/**
 * Accounts that already belong to this person: same phone number (any format),
 * same email, or — for children, who have neither — exactly the same name.
 */
export async function findExistingAccounts(input: QuickRegisterInput): Promise<ExistingAccount[]> {
  const matchedOn = new Map<string, MatchReason>();

  const key = input.phone ? phoneKey(input.phone) : null;
  if (key) {
    const rows = await prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM "User"
       WHERE right(regexp_replace(coalesce("phoneNumber", ''), '[^0-9]', '', 'g'), 10) = ${key}
       LIMIT 5`;
    rows.forEach(r => matchedOn.set(r.id, 'phone'));
  }

  if (input.email) {
    const user = await prisma.user.findFirst({ where: { email: { equals: input.email, mode: 'insensitive' } }, select: { id: true } });
    if (user && !matchedOn.has(user.id)) matchedOn.set(user.id, 'email');
  }

  if (input.attendeeType === 'CHILD' && !input.registerAnyway) {
    const children = await prisma.user.findMany({
      where: { role: Role.CHILD, fullName: { equals: input.fullName, mode: 'insensitive' } },
      select: { id: true },
      take: 5,
    });
    children.forEach(c => { if (!matchedOn.has(c.id)) matchedOn.set(c.id, 'name'); });
  }

  if (matchedOn.size === 0) return [];

  const users = await prisma.user.findMany({
    where: { id: { in: Array.from(matchedOn.keys()) } },
    select: { id: true, fullName: true, role: true, phoneNumber: true, email: true },
  });
  return users.map(u => ({
    id: u.id,
    fullName: u.fullName,
    role: u.role,
    phoneHint: maskPhone(u.phoneNumber),
    emailHint: maskEmail(u.email),
    matchedOn: matchedOn.get(u.id)!,
  }));
}

/** Adds whether each account is already checked in for the given day */
export async function withCheckinStatus(accounts: ExistingAccount[], editionId: string, day: CheckinDay) {
  const rows = await prisma.attendance.findMany({
    where: { editionId, userId: { in: accounts.map(a => a.id) } },
    select: { userId: true, day1: true, day2: true, day3: true },
  });
  const byUser = new Map(rows.map(r => [r.userId, r]));
  return accounts.map(a => ({ ...a, alreadyCheckedIn: byUser.get(a.id)?.[day] === true }));
}

// ── Creating the account ─────────────────────────────────────────────

/** Creates the user and enrols them in the given edition. Does NOT check them in. */
export async function createQuickRegistration(input: QuickRegisterInput, editionId: string | null) {
  const user = await prisma.user.create({
    data: {
      id: await generateEgcUserId(),
      fullName: input.fullName,
      email: input.email || null,
      phoneNumber: input.phone || null,
      // No password on this form — a random one nobody knows; "Forgot password" can set a real one
      password: await bcrypt.hash(randomBytes(32).toString('hex'), 4),
      gender: input.gender,
      address: input.address || null,
      role: ROLE_MAP[input.attendeeType],
      isVerified: true,
      userType: 'USER',
    },
    select: { id: true, fullName: true, role: true },
  });

  if (editionId) {
    await prisma.conferenceRegistration.upsert({
      where: { userId_editionId: { userId: user.id, editionId } },
      update: {},
      create: { userId: user.id, editionId },
    });
  }

  return user;
}
