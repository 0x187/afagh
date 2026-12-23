import { and, desc, eq } from 'drizzle-orm';
import { db, withUserRls } from '@/db';
import { students, users, welfare_requests } from '@/db/schema';
import {
  isWelfareStatus,
  validateWelfareDecision,
  validateWelfareInput,
  type WelfareKind,
  type WelfareStatus,
} from '@/lib/welfare-core';

export type WelfareRequestRow = {
  id: number;
  universityId: number;
  studentId: number;
  kind: string;
  title: string;
  details: string | null;
  status: string;
  decisionComment: string | null;
  handledBy: number | null;
  createdAt: Date | null;
  updatedAt: Date | null;
  closedAt: Date | null;
  studentCode?: string | null;
  studentFirstName?: string | null;
  studentLastName?: string | null;
};

function mapRow(r: typeof welfare_requests.$inferSelect): WelfareRequestRow {
  return {
    id: r.id,
    universityId: r.universityId,
    studentId: r.studentId,
    kind: r.kind,
    title: r.title,
    details: r.details ?? null,
    status: r.status,
    decisionComment: r.decisionComment ?? null,
    handledBy: r.handledBy ?? null,
    createdAt: r.createdAt ?? null,
    updatedAt: r.updatedAt ?? null,
    closedAt: r.closedAt ?? null,
  };
}

export async function getStudentForWelfare(userId: number) {
  const [s] = await db
    .select({
      id: students.id,
      userId: students.userId,
      universityId: students.universityId,
      studentCode: students.studentCode,
    })
    .from(students)
    .where(eq(students.userId, userId))
    .limit(1);
  return s ?? null;
}

export async function submitWelfareRequest(params: {
  userId: number;
  studentId: number;
  universityId: number;
  kind: unknown;
  title: unknown;
  details?: unknown;
}): Promise<{ ok: true; id: number } | { ok: false; error: string }> {
  // Ownership check: the student record must belong to this user and university
  const [owner] = await db
    .select({ id: students.id, universityId: students.universityId, userId: students.userId })
    .from(students)
    .where(eq(students.id, params.studentId))
    .limit(1);
  if (!owner || owner.userId !== params.userId) {
    return { ok: false, error: 'دسترسی مجاز نیست.' };
  }
  if (!owner.universityId || owner.universityId !== params.universityId) {
    return { ok: false, error: 'دانشگاه دانشجو نامعتبر است.' };
  }

  const parsed = validateWelfareInput({ kind: params.kind, title: params.title, details: params.details });
  if (!parsed.ok) return parsed;

  const now = new Date();
  const rows = await withUserRls(params.userId, (tx) =>
    tx
      .insert(welfare_requests)
      .values({
        universityId: params.universityId,
        studentId: params.studentId,
        kind: parsed.value.kind,
        title: parsed.value.title,
        details: parsed.value.details,
        status: 'SUBMITTED',
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: welfare_requests.id })
  );

  const id = rows[0]?.id;
  if (!id) return { ok: false, error: 'ثبت درخواست انجام نشد.' };
  return { ok: true, id };
}

export async function listMyWelfareRequests(params: {
  userId: number;
  studentId: number;
}): Promise<WelfareRequestRow[]> {
  const rows = await withUserRls(params.userId, (tx) =>
    tx
      .select()
      .from(welfare_requests)
      .where(eq(welfare_requests.studentId, params.studentId))
      .orderBy(desc(welfare_requests.createdAt), desc(welfare_requests.id))
  );
  return rows.map(mapRow);
}

/** نام‌های اختصاری مطابق مشخصات (P3-03) */
export const listMyRequests = listMyWelfareRequests;

export type WelfareAdminFilters = {
  universityId: number;
  status?: string | null;
  kind?: string | null;
};

export async function listWelfareRequests(filters: WelfareAdminFilters): Promise<WelfareRequestRow[]> {
  const conds = [eq(welfare_requests.universityId, filters.universityId)];
  if (filters.status && isWelfareStatus(filters.status)) {
    conds.push(eq(welfare_requests.status, filters.status));
  }
  if (filters.kind) {
    conds.push(eq(welfare_requests.kind, filters.kind as WelfareKind));
  }

  const rows = await db
    .select({
      req: welfare_requests,
      studentCode: students.studentCode,
      studentFirstName: users.firstName,
      studentLastName: users.lastName,
    })
    .from(welfare_requests)
    .leftJoin(students, eq(students.id, welfare_requests.studentId))
    .leftJoin(users, eq(users.id, students.userId))
    .where(and(...conds))
    .orderBy(desc(welfare_requests.createdAt), desc(welfare_requests.id))
    .limit(500);

  return rows.map((r) => ({
    ...mapRow(r.req),
    studentCode: r.studentCode ?? null,
    studentFirstName: r.studentFirstName ?? null,
    studentLastName: r.studentLastName ?? null,
  }));
}

/** نام اختصاری مطابق مشخصات (P3-03) */
export const listRequests = listWelfareRequests;

export async function getWelfareRequestById(params: {
  id: number;
  universityId: number;
}): Promise<WelfareRequestRow | null> {
  const [r] = await db
    .select({
      req: welfare_requests,
      studentCode: students.studentCode,
      studentFirstName: users.firstName,
      studentLastName: users.lastName,
    })
    .from(welfare_requests)
    .leftJoin(students, eq(students.id, welfare_requests.studentId))
    .leftJoin(users, eq(users.id, students.userId))
    .where(and(eq(welfare_requests.id, params.id), eq(welfare_requests.universityId, params.universityId)))
    .limit(1);
  if (!r) return null;
  return {
    ...mapRow(r.req),
    studentCode: r.studentCode ?? null,
    studentFirstName: r.studentFirstName ?? null,
    studentLastName: r.studentLastName ?? null,
  };
}

export async function decideWelfareRequest(params: {
  id: number;
  universityId: number;
  handlerUserId: number;
  nextStatus: unknown;
  decisionComment?: unknown;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const [existing] = await db
    .select()
    .from(welfare_requests)
    .where(and(eq(welfare_requests.id, params.id), eq(welfare_requests.universityId, params.universityId)))
    .limit(1);
  if (!existing) return { ok: false, error: 'درخواست یافت نشد.' };

  const parsed = validateWelfareDecision({
    from: existing.status,
    to: params.nextStatus,
    decisionComment: params.decisionComment,
  });
  if (!parsed.ok) return parsed;

  const now = new Date();
  await db
    .update(welfare_requests)
    .set({
      status: parsed.value.to as WelfareStatus,
      decisionComment: parsed.value.decisionComment,
      handledBy: params.handlerUserId,
      updatedAt: now,
      closedAt: parsed.value.closedAt === 'now' ? now : existing.closedAt ?? null,
    })
    .where(and(eq(welfare_requests.id, params.id), eq(welfare_requests.universityId, params.universityId)));

  return { ok: true };
}
