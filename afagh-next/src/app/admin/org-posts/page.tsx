import { requireRole } from '@/lib/auth';
import { getCurrentUniversity } from '@/lib/university-scope';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { org_post_assignments, org_posts, users } from '@/db/schema';
import OrgPostsClient, { type OrgPostRow, type OrgPostAssignmentRow } from './OrgPostsClient';

export const dynamic = 'force-dynamic';

export default async function AdminOrgPostsPage() {
  await requireRole(['ADMIN', 'EDU_EXPERT']);
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni || !uni.id) {
    return <p className="card p-6 text-center text-slate-500">دانشگاه فعال نامعتبر است.</p>;
  }

  const posts = await db
    .select({
      id: org_posts.id,
      code: org_posts.code,
      title: org_posts.title,
      description: org_posts.description,
      isActive: org_posts.isActive,
    })
    .from(org_posts)
    .where(eq(org_posts.universityId, uni.id))
    .orderBy(desc(org_posts.id));

  const assignments = await db
    .select({
      id: org_post_assignments.id,
      userId: org_post_assignments.userId,
      userFirstName: users.firstName,
      userLastName: users.lastName,
      postId: org_post_assignments.postId,
      postTitle: org_posts.title,
      postCode: org_posts.code,
      startsAt: org_post_assignments.startsAt,
      endsAt: org_post_assignments.endsAt,
      isActive: org_post_assignments.isActive,
    })
    .from(org_post_assignments)
    .innerJoin(org_posts, eq(org_posts.id, org_post_assignments.postId))
    .innerJoin(users, eq(users.id, org_post_assignments.userId))
    .where(eq(org_post_assignments.universityId, uni.id))
    .orderBy(desc(org_post_assignments.id))
    .limit(200);

  const postRows: OrgPostRow[] = posts.map((p) => ({
    id: p.id,
    code: p.code,
    title: p.title,
    description: p.description ?? '',
    isActive: Number(p.isActive ?? 0) === 1,
  }));

  const assignmentRows: OrgPostAssignmentRow[] = assignments.map((a) => ({
    id: a.id,
    userId: a.userId,
    userName: `${a.userFirstName ?? ''} ${a.userLastName ?? ''}`.trim() || `کاربر ${a.userId}`,
    postId: a.postId,
    postTitle: a.postTitle,
    postCode: a.postCode,
    startsAt: a.startsAt ? a.startsAt.toISOString() : null,
    endsAt: a.endsAt ? a.endsAt.toISOString() : null,
    isActive: Number(a.isActive ?? 0) === 1,
  }));

  return <OrgPostsClient posts={postRows} assignments={assignmentRows} />;
}
