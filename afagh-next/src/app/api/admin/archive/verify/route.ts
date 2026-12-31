import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'crypto';
import { and, desc, eq, isNull, or } from 'drizzle-orm';
import { db } from '@/db';
import { audit_logs, document_requests, student_documents } from '@/db/schema';
import { getSessionUser } from '@/lib/auth';
import { assertSameOrigin } from '@/lib/security';
import { getCurrentUniversity } from '@/lib/university-scope';
import { jsonObjectSchema, parseJsonBody } from '@/lib/api-validation';

export const dynamic = 'force-dynamic';

// تأیید/رد مدرک بایگانی — کارشناس بایگانی یا ادمین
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
  const docId = Number(body?.docId);
  const decision = body?.decision === 'REJECTED' ? 'REJECTED' : 'VERIFIED';
  const reason = typeof body?.reason === 'string' ? body.reason.slice(0, 500) : null;
  if (!docId) return NextResponse.json({ error: 'پارامتر ناقص' }, { status: 400 });

  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return NextResponse.json({ error: 'دانشگاه فعال نامشخص است' }, { status: 400 });
  const [doc] = await db.select({ universityId: student_documents.universityId })
    .from(student_documents).where(eq(student_documents.id, docId)).limit(1);
  if (!doc) return NextResponse.json({ error: 'not found' }, { status: 404 });
  if (doc.universityId !== null && doc.universityId !== uni.id) {
    return NextResponse.json({ error: 'سند متعلق به دانشگاه دیگری است' }, { status: 403 });
  }
  const [updated] = await db.update(student_documents)
    .set({ verificationStatus: decision, verifiedBy: user.id, rejectionReason: decision === 'REJECTED' ? reason : null })
    .where(and(
      eq(student_documents.id, docId),
      or(eq(student_documents.universityId, uni.id), isNull(student_documents.universityId)),
    ))
    .returning({ id: student_documents.id });
  if (!updated) return NextResponse.json({ error: 'not found' }, { status: 404 });

  // اگر این سند از مسیر «درخواست مدرک از دانشجو» بارگذاری شده، وضعیت همان
  // درخواست هم به‌روز می‌شود: تأیید = نشستن در بایگانی اصلی (APPROVED).
  await db.update(document_requests)
    .set({
      status: decision === 'VERIFIED' ? 'APPROVED' : 'REJECTED',
      expertNote: reason,
      reviewedByUserId: user.id,
      reviewedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(document_requests.documentId, docId))
    .catch(() => undefined);

  const [last] = await db.select({ hash: audit_logs.hash }).from(audit_logs).orderBy(desc(audit_logs.id)).limit(1);
  const prevHash = last?.hash ?? '';
  const now = new Date();
  await db.insert(audit_logs).values({
    actorUserId: user.id, action: 'ARCHIVE_DOC_' + decision, entityType: 'student_documents', entityId: docId,
    details: JSON.stringify({ reason }), prevHash,
    hash: createHash('sha256').update(prevHash + '|ARCHIVE_DOC_' + decision + '|' + docId + '|' + now.toISOString()).digest('hex'),
  });
  return NextResponse.json({ ok: true, docId, decision });
}
