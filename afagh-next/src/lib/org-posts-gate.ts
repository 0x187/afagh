import 'server-only';

import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { org_post_assignments, org_posts } from '@/db/schema';
import { isAssignmentActiveAt } from '@/lib/org-posts-core';

/**
 * شناسهٔ پست‌های سازمانی فعالِ یک کاربر در دانشگاهِ مشخص در لحظهٔ now.
 * فقط تخصیص‌های فعال با بازهٔ معتبر و پستِ فعال (همان دانشگاه) برگردانده می‌شوند.
 */
export async function userActivePostIds(
  userId: number,
  universityId: number,
  now: Date = new Date(),
): Promise<number[]> {
  const rows = await db
    .select({
      postId: org_post_assignments.postId,
      startsAt: org_post_assignments.startsAt,
      endsAt: org_post_assignments.endsAt,
      isActive: org_post_assignments.isActive,
    })
    .from(org_post_assignments)
    .innerJoin(org_posts, eq(org_posts.id, org_post_assignments.postId))
    .where(
      and(
        eq(org_post_assignments.userId, userId),
        eq(org_post_assignments.universityId, universityId),
        eq(org_post_assignments.isActive, 1),
        eq(org_posts.universityId, universityId),
        eq(org_posts.isActive, 1),
      ),
    );

  const ids = new Set<number>();
  for (const r of rows) {
    if (isAssignmentActiveAt(r, now)) ids.add(Number(r.postId));
  }
  return [...ids];
}

/** آیا کاربر در لحظهٔ now این پست سازمانی را به‌صورت فعال دارد؟ */
export async function hasActivePost(
  userId: number,
  universityId: number,
  postId: number,
  now: Date = new Date(),
): Promise<boolean> {
  const ids = await userActivePostIds(userId, universityId, now);
  return ids.includes(Number(postId));
}
