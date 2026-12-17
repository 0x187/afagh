import { and, desc, eq, gte, lte } from 'drizzle-orm';
import { db } from '@/db';
import { announcements } from '@/db/schema';
import {
  isAnnouncementVisible,
  rowToAnnouncementDto,
  type AnnouncementDto,
} from '@/lib/announcements-core';

/** فهرست کامل اعلان‌های یک دانشگاه (برای پنل ادمین) */
export async function listAnnouncementsForUniversity(universityId: number): Promise<AnnouncementDto[]> {
  const rows = await db
    .select()
    .from(announcements)
    .where(eq(announcements.universityId, universityId))
    .orderBy(desc(announcements.startsAt), desc(announcements.id));
  return rows.map(rowToAnnouncementDto);
}

/**
 * اعلان‌های فعال و درون بازهٔ زمانی برای مخاطب مشخص (دانشجو/استاد).
 * فیلتر نهایی با منطق خالص isAnnouncementVisible انجام می‌شود تا با تست هم‌خوان باشد.
 */
export async function getActiveAnnouncementsFor(
  universityId: number | null,
  audience: 'STUDENT' | 'PROFESSOR',
  now: Date = new Date()
): Promise<AnnouncementDto[]> {
  if (!universityId) return [];
  const rows = await db
    .select()
    .from(announcements)
    .where(
      and(
        eq(announcements.universityId, universityId),
        eq(announcements.isActive, 1),
        lte(announcements.startsAt, now),
        gte(announcements.endsAt, now)
      )
    )
    .orderBy(desc(announcements.startsAt), desc(announcements.id));
  return rows
    .filter(r => isAnnouncementVisible(r, audience, now))
    .map(rowToAnnouncementDto);
}
