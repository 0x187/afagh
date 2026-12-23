import { createHash } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { audit_logs, document_categories, document_requests, student_documents, users } from '@/db/schema';
import { getSessionUser } from '@/lib/auth';
import { assertSameOrigin } from '@/lib/security';
import { archiveKey, putArchiveObject, sha256, ObjectStoreBucketMissingError } from '@/lib/objectStore';
import { checkUpload, MAX_UPLOAD_BYTES } from '@/lib/safe-input';
import { analyzeDocumentQuality, type ClientQualityMetrics } from '@/lib/document-quality';

export const dynamic = 'force-dynamic';

/** دستهٔ پیش‌فرض برای مدارک درخواستی اگر درخواست دسته نداشته باشد */
async function ensureDefaultCategory(universityId: number | null): Promise<number> {
  const [existing] = await db.select({ id: document_categories.id }).from(document_categories)
    .where(eq(document_categories.title, 'مدارک درخواستی آموزش')).limit(1);
  if (existing) return existing.id;
  const [created] = await db.insert(document_categories)
    .values({ title: 'مدارک درخواستی آموزش', scope: 'STUDENT', universityId })
    .returning({ id: document_categories.id });
  return created.id;
}

export async function POST(req: NextRequest) {
  const _csrf = assertSameOrigin(req);
  if (_csrf) return _csrf;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const contentLength = Number(req.headers.get('content-length') || 0);
  if (contentLength > MAX_UPLOAD_BYTES + 1024 * 1024) return NextResponse.json({ error: 'حجم بیش از ۱۰MB' }, { status: 413 });

  const form = await req.formData();
  const requestId = Number(form.get('requestId'));
  const file = form.get('file') as File | null;
  if (!requestId || !file) return NextResponse.json({ error: 'پارامتر ناقص' }, { status: 400 });

  const [rq] = await db.select().from(document_requests)
    .where(and(eq(document_requests.id, requestId), eq(document_requests.studentUserId, user.id)))
    .limit(1);
  if (!rq) return NextResponse.json({ error: 'درخواست مدرک مربوط به شما پیدا نشد.' }, { status: 404 });
  if (!['PENDING', 'REJECTED'].includes(rq.status)) {
    return NextResponse.json({ error: 'برای این درخواست قبلاً مدرک بارگذاری شده و در حال بررسی است.' }, { status: 409 });
  }

  const buf = Buffer.from(await file.arrayBuffer());
  if (buf.length > MAX_UPLOAD_BYTES) return NextResponse.json({ error: 'حجم بیش از ۱۰MB' }, { status: 413 });
  const check = checkUpload(file.name, file.type, buf);
  if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status });

  // ── سنجش خودکار کیفیت (ابعاد/حجم سمت سرور + وضوح/روشنایی از مرورگر) ──
  let clientMetrics: ClientQualityMetrics | null = null;
  const rawMetrics = form.get('clientQuality');
  if (typeof rawMetrics === 'string' && rawMetrics.trim()) {
    try { clientMetrics = JSON.parse(rawMetrics) as ClientQualityMetrics; } catch { clientMetrics = null; }
  }
  const quality = analyzeDocumentQuality({ buf, mime: check.mime, fileName: file.name, client: clientMetrics });
  if (quality.status === 'FAIL') {
    return NextResponse.json(
      { error: 'کیفیت فایل برای بایگانی مناسب نیست؛ لطفاً دوباره بارگذاری کنید.', quality },
      { status: 422 },
    );
  }

  const [targetUser] = await db.select({ universityId: users.universityId }).from(users).where(eq(users.id, user.id)).limit(1);
  const docUniId = rq.universityId ?? targetUser?.universityId ?? null;
  const categoryId = rq.categoryId ?? (await ensureDefaultCategory(docUniId));
  const key = archiveKey(user.id, rq.typeId ?? categoryId, check.ext);

  let stored: { size: number; etag: string };
  try {
    stored = await putArchiveObject(key, buf, check.mime);
  } catch (err) {
    const missingBucket = err instanceof ObjectStoreBucketMissingError;
    console.error('[api] document-request upload storage failed:', { key, missingBucket, error: err instanceof Error ? err.message : String(err) });
    return NextResponse.json(
      { error: missingBucket ? 'فضای ذخیره‌سازی اسناد آماده نیست؛ با مدیر سامانه تماس بگیرید.' : 'بارگذاری سند در فضای ذخیره‌سازی انجام نشد؛ دوباره تلاش کنید.' },
      { status: 503 },
    );
  }

  const notesText = quality.issues.length ? quality.issues.join(' | ') : null;
  const [doc] = await db.insert(student_documents).values({
    universityId: docUniId,
    personUserId: user.id,
    categoryId,
    typeId: rq.typeId ?? null,
    fileName: file.name.slice(0, 255),
    fileUrl: key,
    mimeType: check.mime,
    contentHash: sha256(buf),
    verificationStatus: 'PENDING',
    qualityStatus: quality.status,
    qualityScore: quality.score,
    qualityNotes: notesText,
    requestId: rq.id,
  }).returning({ id: student_documents.id });

  await db.update(document_requests).set({
    status: 'UPLOADED',
    documentId: doc.id,
    qualityStatus: quality.status,
    qualityScore: quality.score,
    qualityNotes: notesText,
    expertNote: null,
    updatedAt: new Date(),
  }).where(eq(document_requests.id, rq.id));

  const [last] = await db.select({ hash: audit_logs.hash }).from(audit_logs).orderBy(desc(audit_logs.id)).limit(1);
  const prevHash = last?.hash ?? '';
  const now = new Date();
  await db.insert(audit_logs).values({
    actorUserId: user.id,
    action: 'DOCUMENT_REQUEST_UPLOADED',
    entityType: 'document_requests',
    entityId: rq.id,
    details: JSON.stringify({ docId: doc.id, key, size: stored.size, sha256: sha256(buf).slice(0, 16), quality: { status: quality.status, score: quality.score } }),
    prevHash,
    hash: createHash('sha256').update(prevHash + '|DOCUMENT_REQUEST_UPLOADED|' + rq.id + '|' + now.toISOString()).digest('hex'),
  });

  return NextResponse.json({ ok: true, docId: doc.id, requestId: rq.id, quality });
}
