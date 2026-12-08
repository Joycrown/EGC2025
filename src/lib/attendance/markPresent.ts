import { prisma } from '@/lib/db/prismaClient';
import type { CheckinDay } from '@/lib/qr/token';

/**
 * Marks a user present for one conference day of an edition.
 *
 * Safe to repeat: the day stays marked, and the check-in time keeps the FIRST
 * time they were marked — re-scanning or an admin re-marking won't move it.
 * Every place that records attendance should go through this.
 */
export async function markPresent(userId: string, editionId: string, day: CheckinDay, at: Date = new Date()) {
  const where = { userId_editionId: { userId, editionId } };

  switch (day) {
    case 'day1':
      await prisma.attendance.upsert({ where, update: { day1: true }, create: { userId, editionId, day1: true, day1At: at } });
      await prisma.attendance.updateMany({ where: { userId, editionId, day1At: null }, data: { day1At: at } });
      break;
    case 'day2':
      await prisma.attendance.upsert({ where, update: { day2: true }, create: { userId, editionId, day2: true, day2At: at } });
      await prisma.attendance.updateMany({ where: { userId, editionId, day2At: null }, data: { day2At: at } });
      break;
    case 'day3':
      await prisma.attendance.upsert({ where, update: { day3: true }, create: { userId, editionId, day3: true, day3At: at } });
      await prisma.attendance.updateMany({ where: { userId, editionId, day3At: null }, data: { day3At: at } });
      break;
  }
}
