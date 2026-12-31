import { createHash } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { audit_logs, document_requests, notifications, students, users } from '@/db/schema';
import { getSessionUser } from '@/lib/auth';
import { assertSameOrigin } from '@/lib/security';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';
import { jsonObjectSchema, parseJsonBody } from '@/lib/api-validation';

export const dynamic = 'force-dynamic';

/** ساخت «درخواست مدرک» از دانشجو — ادمین یا کارشناس بایگانی */
export async function POST(req: NextRequest) {
  const _csrf = assertSameOrigin(req);
  if (_csrf) return _csrf;
  const user = await getSessionUser();
  if (!user || (!user.roles.includes('ADMIN') && !user.roles.includes('ARCHIVE_EXPERT'))) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  const parsed = await parseJsonBody(req, jsonObjectSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const studentCode = String(body?.studentCode ?? '').trim();
  const title = String(body?.title ?? '').trim().slice(0, 200);
  const note = String(body?.note ?? '').trim().slice(0, 1000) || null;
  const categoryId = Number(body?.categoryId) || null;
  const typeId = Number(body?.typeId) || null;
  let dueDate: Date | null = null;
  if (body?.dueDate) {
    const t = new Date(String(body.dueDate));
    if (!Number.isNaN(t.getTime())) dueDate = t;
  }
  if (!studentCode || !title) return NextResponse.json({ error: 'کد دانشجویی و عنوان مدرک الزامی است.' }, { status: 400 });

  const [stu] = await db
    .select({
      id: students.id,
      userId: students.userId,
      studentCode: students.studentCode,
      universityId: students.universityId,
      userUniversityId: users.universityId,
      firstName: users.firstName,
      lastName: users.lastName,
    })
    .from(students)
    .innerJoin(users, eq(users.id, students.userId))
    .where(eq(students.studentCode, studentCode))
    .limit(1);
  if (!stu) return NextResponse.json({ error: 'دانشجویی با این کد پیدا نشد.' }, { status: 404 });

  const uni = await getCurrentUniversity().catch(() => null);
  const targetUni = stu.universityId ?? stu.userUniversityId ?? null;
  if (isRealUniversityId(uni?.id ?? null)) {
    if (targetUni !== null && targetUni !== uni!.id) {
      return NextResponse.json({ error: 'این دانشجو متعلق به دانشگاه دیگری است.' }, { status: 403 });
    }
  }
  const docUniId = targetUni ?? (isRealUniversityId(uni?.id ?? null) ? uni!.id : null);

  const [row] = await db.insert(document_requests).values({
    universityId: docUniId,
    studentUserId: stu.userId,
    requestedByUserId: user.id,
    categoryId,
    typeId,
    title,
    note,
    dueDate,
    status: 'PENDING',
  }).returning({ id: document_requests.id });

  // اطلاع‌رسانی درون‌سامانه‌ای به دانشجو (بی‌صدا در صورت خطا)
  await db.insert(notifications).values({
    userId: stu.userId,
    eventCode: 'DOCUMENT_REQUESTED',
    payload: JSON.stringify({ requestId: row.id, title }),
    universityId: docUniId,
  }).catch(() => undefined);

  const [last] = await db.select({ hash: audit_logs.hash }).from(audit_logs).orderBy(desc(audit_logs.id)).limit(1);
  const prevHash = last?.hash ?? '';
  const now = new Date();
  await db.insert(audit_logs).values({
    actorUserId: user.id,
    action: 'DOCUMENT_REQUESTED',
    entityType: 'document_requests',
    entityId: row.id,
    details: JSON.stringify({ studentCode, title, categoryId, typeId, dueDate: dueDate?.toISOString() ?? null }),
    prevHash,
    hash: createHash('sha256').update(prevHash + '|DOCUMENT_REQUESTED|' + row.id + '|' + now.toISOString()).digest('hex'),
  }).catch(() => undefined);

  return NextResponse.json({ ok: true, requestId: row.id, student: `${stu.firstName ?? ''} ${stu.lastName ?? ''}`.trim() });
}

/** لغو درخواست (فقط ادمین/کارشناس بایگانی) */
export async function PATCH(req: NextRequest) {
  const _csrf = assertSameOrigin(req);
  if (_csrf) return _csrf;
  const user = await getSessionUser();
  if (!user || (!user.roles.includes('ADMIN') && !user.roles.includes('ARCHIVE_EXPERT'))) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  const parsed = await parseJsonBody(req, jsonObjectSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const requestId = Number(body?.requestId);
  if (!requestId) return NextResponse.json({ error: 'پارامتر ناقص' }, { status: 400 });
  const [rq] = await db.select({ id: document_requests.id, status: document_requests.status })
    .from(document_requests).where(eq(document_requests.id, requestId)).limit(1);
  if (!rq) return NextResponse.json({ error: 'not found' }, { status: 404 });
  if (rq.status !== 'PENDING') return NextResponse.json({ error: 'فقط درخواست در انتظار بارگذاری قابل لغو است.' }, { status: 409 });
  await db.update(document_requests)
    .set({ status: 'CANCELLED', updatedAt: new Date() })
    .where(and(eq(document_requests.id, requestId), eq(document_requests.status, 'PENDING')));
  return NextResponse.json({ ok: true });
}
