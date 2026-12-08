import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prismaClient';
import { Role, Prisma } from '@prisma/client';
import { verifyAuth } from '@/lib/auth/utils';
import { getActiveEdition } from '@/lib/editions/activeEdition';

export async function GET(request: NextRequest) {
  try {
    await verifyAuth(request, [Role.ADMIN, Role.SUPER_ADMIN]);

    const { searchParams } = new URL(request.url);
    const day = searchParams.get('day');
    const page = parseInt(searchParams.get('page') || '1', 10);
    const pageSize = parseInt(searchParams.get('pageSize') || '10', 10);
    const searchTerm = searchParams.get('searchTerm') || '';
    const roleFilter = searchParams.get('roleFilter');
    const editionIdParam = searchParams.get('editionId');

    if (!day || !['day1', 'day2', 'day3'].includes(day)) {
      return NextResponse.json({ error: 'Invalid or missing day parameter' }, { status: 400 });
    }

    // Each conference year has its own attendance — default to the current edition
    const edition = editionIdParam
      ? await prisma.conferenceEdition.findUnique({ where: { id: editionIdParam }, select: { id: true } })
      : await getActiveEdition();
    if (!edition) {
      return NextResponse.json({ error: 'Conference edition not found' }, { status: 404 });
    }

    const skip = (page - 1) * pageSize;

    // Search and role filters both apply to the user, so combine them
    const userFilters: Prisma.UserWhereInput[] = [];
    if (searchTerm) {
      userFilters.push({
        OR: [
          { fullName: { contains: searchTerm, mode: 'insensitive' } },
          { email: { contains: searchTerm, mode: 'insensitive' } },
        ],
      });
    }
    if (roleFilter && (Object.values(Role) as string[]).includes(roleFilter)) {
      userFilters.push({ role: roleFilter as Role });
    }

    const whereClause: Prisma.AttendanceWhereInput = {
      editionId: edition.id,
      [day]: true,
      ...(userFilters.length > 0 && { User: { AND: userFilters } }),
    };

    const [attendance, totalAttendees] = await prisma.$transaction([
      prisma.attendance.findMany({
        where: whereClause,
        select: {
          id: true,
          day1At: true,
          day2At: true,
          day3At: true,
          User: {
            select: {
              fullName: true,
              email: true,
              role: true,
              address: true,
            },
          },
        },
        orderBy: { User: { fullName: 'asc' } },
        skip,
        take: pageSize,
      }),
      prisma.attendance.count({ where: whereClause }),
    ]);

    // Only the selected day's check-in time is relevant to the list
    const attendees = attendance.map(({ day1At, day2At, day3At, ...rest }) => ({
      ...rest,
      checkedInAt: { day1: day1At, day2: day2At, day3: day3At }[day as 'day1' | 'day2' | 'day3'],
    }));

    return NextResponse.json({
      attendees,
      totalAttendees,
      totalPages: Math.ceil(totalAttendees / pageSize),
    });

  } catch (error) {
    console.error('Fetch Attendance Error:', error);
    if (error instanceof Error) {
      if (error.message.includes('Unauthorized')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      if (error.message.includes('Forbidden')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
