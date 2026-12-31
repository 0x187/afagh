import { NextRequest, NextResponse } from 'next/server';
import { examError } from '../../../_lib';
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import {
  online_exam_attempt_questions, online_exam_attempts, online_exam_defs,
} from '@/db/schema';
import { getSessionUser, getStudentByUser } from '@/lib/auth';
import { assertCsrf } from '@/lib/security';
import { ensureBucket, putArchiveObject, removeArchiveObject } from '@/lib/objectStore';
import { examFileUrl } from '@/lib/exam-file-url';
import { auditChain } from '@/lib/audit-chain';
import { checkRunAccess } from '@/lib/online-exam-proctor';
import { rateLimit } from '@/lib/rateLimit';
import { readBodyWithLimit } from '@/lib/api-validation';
import { matchesUploadMagic, maxMultipartBodyBytes, orphanAnswerKeysToRemove } from '@/lib/online-exam-wave1-policy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** سقف آپلود پاسخ — پس از فشرده‌سازی سمت مرورگر هم باید رعایت شود. */
const MAX_BYTES = 4 * 1024 * 1024;

const MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
};

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return examError('AUTH_REQUIRED', { message: 'برای ادامه باید وارد سامانه شوید.', nextStep: 'دوباره وارد شوید و صفحهٔ آزمون را تازه‌سازی کنید.', code: 'AUTH_REQUIRED', status: 401 });
  const csrf = assertCsrf(req);
  if (csrf) return csrf;

  try {
    const student = await getStudentByUser(user.id);
    if (!student) return examError('AUTH_REQUIRED', { message: "پروندهٔ دانشجو پیدا نشد.", nextStep: 'دوباره وارد شوید.', code: 'AUTH_REQUIRED', status: 401 });

    const { id } = await ctx.params;
    const attemptId = Number(id);
    if (!Number.isFinite(attemptId) || attemptId <= 0) {
      return examError('VALIDATION', { message: 'شناسهٔ تلاش نامعتبر است.', nextStep: 'صفحهٔ آزمون را تازه‌سازی کنید و دوباره تلاش کنید.', code: 'VALIDATION', status: 400 });
    }

    const rl = await rateLimit(`exam:upload:u${user.id}`, 20, 60);
    if (!rl.ok) {
      return NextResponse.json({ ok: false, error: 'تعداد آپلودها بیش از حد مجاز است؛ چند دقیقه دیگر تلاش کنید.', retryAfterSec: rl.retryAfterSec }, {
        status: 429,
        headers: { 'Retry-After': String(rl.retryAfterSec) },
      });
    }

    // سقف حجم بدنه پیش از arrayBuffer (حتی با Content-Length دروغ) اعمال می‌شود.
    const rawRes = await readBodyWithLimit(req, maxMultipartBodyBytes(MAX_BYTES));
    if (!rawRes.ok) {
      return NextResponse.json({ ok: false, error: rawRes.error }, { status: rawRes.status });
    }
    // آپلود فایل تشریحی هم کانال اجراست ⇒ همان گارد SEB.
    // بدنهٔ multipart بایت دودویی دارد؛ برای HMAC باید خام بماند (نه رشته).
    const raw = rawRes.buffer;
    const access = await checkRunAccess(user.id, attemptId, { headers: req.headers, url: req.url, body: raw });
    if (!access.ok) {
      return NextResponse.json({ ok: false, error: access.error, reason: access.reason }, { status: access.status });
    }

    const [attempt] = await db.select().from(online_exam_attempts)
      .where(and(eq(online_exam_attempts.id, attemptId), eq(online_exam_attempts.studentId, student.id)))
      .limit(1);
    if (!attempt) return examError('NOT_FOUND', { message: "تلاش پیدا نشد.", nextStep: 'صفحه را تازه‌سازی کنید.', code: 'NOT_FOUND', status: 404 });
    if (attempt.status !== 'IN_PROGRESS') {
      return examError("این تلاش بسته شده است.", { message: "این تلاش بسته شده است.", nextStep: 'دوباره تلاش کنید. اگر مشکل ادامه داشت با مراقب تماس بگیرید.', status: 400 });
    }
    const [exam] = await db.select({ graceSeconds: online_exam_defs.graceSeconds })
      .from(online_exam_defs).where(eq(online_exam_defs.id, attempt.examId)).limit(1);
    const graceEnds = attempt.expiresAt.getTime() + (exam?.graceSeconds ?? 0) * 1000;
    if (Date.now() > graceEnds) {
      return examError("زمان پاسخ‌دهی تمام شده است.", { message: "زمان پاسخ‌دهی تمام شده است.", nextStep: 'دوباره تلاش کنید. اگر مشکل ادامه داشت با مراقب تماس بگیرید.', status: 400 });
    }

    const form = await new Response(new Uint8Array(raw), {
      headers: { 'content-type': req.headers.get('content-type') ?? '' },
    }).formData();
    const file = form.get('file');
    const aqId = Number(form.get('attemptQuestionId'));
    if (!(file instanceof File)) {
      return examError("فایلی ارسال نشده است.", { message: "فایلی ارسال نشده است.", nextStep: 'دوباره تلاش کنید. اگر مشکل ادامه داشت با مراقب تماس بگیرید.', status: 400 });
    }
    if (!Number.isFinite(aqId) || aqId <= 0) {
      return examError("شناسهٔ سؤال نامعتبر است.", { message: "شناسهٔ سؤال نامعتبر است.", nextStep: 'دوباره تلاش کنید. اگر مشکل ادامه داشت با مراقب تماس بگیرید.', status: 400 });
    }

    const [aq] = await db.select().from(online_exam_attempt_questions)
      .where(and(
        eq(online_exam_attempt_questions.id, aqId),
        eq(online_exam_attempt_questions.attemptId, attemptId),
      )).limit(1);
    if (!aq) return examError('NOT_FOUND', { message: "سؤال تلاش پیدا نشد.", nextStep: 'صفحه را تازه‌سازی کنید.', code: 'NOT_FOUND', status: 404 });

    const snapshot = aq.snapshotJson as { type?: string };
    if (snapshot?.type !== 'ESSAY') {
      return examError("آپلود فایل فقط برای سؤال تشریحی مجاز است.", { message: "آپلود فایل فقط برای سؤال تشریحی مجاز است.", nextStep: 'دوباره تلاش کنید. اگر مشکل ادامه داشت با مراقب تماس بگیرید.', status: 400 });
    }

    if (file.size > MAX_BYTES) {
      return examError("حجم فایل بیش از ۴ مگابایت است.", { message: "حجم فایل بیش از ۴ مگابایت است.", nextStep: 'دوباره تلاش کنید. اگر مشکل ادامه داشت با مراقب تماس بگیرید.', status: 400 });
    }
    const mime = file.type || 'application/octet-stream';
    const ext = MIME_EXT[mime];
    if (!ext) {
      return NextResponse.json({
        ok: false,
        error: 'فرمت مجاز نیست؛ فقط JPG/PNG/WebP، PDF و Word (doc/docx).',
      }, { status: 400 });
    }

    const buf = Buffer.from(await file.arrayBuffer());
    if (buf.length === 0) {
      return examError("فایل خالی است.", { message: "فایل خالی است.", nextStep: 'دوباره تلاش کنید. اگر مشکل ادامه داشت با مراقب تماس بگیرید.', status: 400 });
    }
    if (!matchesUploadMagic(buf, ext)) {
      return examError("محتوای فایل با فرمت اعلام‌شده سازگار نیست.", {
        message: 'محتوای فایل با فرمت اعلام‌شده سازگار نیست؛ فایل واقعی (تصویر/PDF/Word) را انتخاب کنید.',
        nextStep: 'فایل را دوباره ذخیره یا اسکن کنید و بارگذاری کنید.', status: 400,
      });
    }

    await ensureBucket();
    const key = `exam-answers/${attemptId}/${aq.id}/${randomUUID()}.${ext}`;
    await putArchiveObject(key, buf, mime);

    // پاک‌سازی اشیا یتیم: فایل‌های قبلیِ پیوست همین پاسخ که در answerJson فعلی ثبت
    // شده بودند و دیگر استفاده نمی‌شوند از MinIO حذف می‌شوند (خطا = فقط لاگ).
    const oldKeys = orphanAnswerKeysToRemove(aq.answerJson, attemptId, aq.id, key);
    for (const oldKey of oldKeys) {
      await removeArchiveObject(oldKey).catch(() => undefined);
    }
    // لینک از طریق اپ سرو می‌شود (میزبان داخلی MinIO از مرورگر باز نمیشود).
    const url = examFileUrl(key);

    // ممیزی آپلود پاسخ (بدون نام فایل/کلید/دادهٔ شخصی؛ فقط فرادادهٔ کمینه).
    // خطای ممیزی نباید آپلودِ موفق را باطل کند؛ فقط لاگ می‌شود.
    try {
      await db.transaction((tx) =>
        auditChain(tx, user.id, 'ONLINE_EXAM_ANSWER_UPLOAD', 'online_exam_attempts', attemptId, {
          examId: attempt.examId, attemptQuestionId: aq.id, size: buf.length, mime,
        }));
    } catch (auditErr) {
      console.error('[online-exam] upload audit failed:', auditErr instanceof Error ? auditErr.message : auditErr);
    }

    return NextResponse.json({ ok: true, fileId: key, url, size: buf.length, mime });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'آپلود ناموفق بود.';
    return NextResponse.json({ ok: false, error: msg }, { status: 400 });
  }
}
