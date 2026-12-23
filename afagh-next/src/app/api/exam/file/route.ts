import { NextRequest, NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import {
  online_exam_attempt_questions, online_exam_attempts,
  online_exam_webcam_shots, students,
} from '@/db/schema';
import { getSessionUser } from '@/lib/auth';
import { isPrivileged, loadExamForUser } from '@/lib/online-exam-access';
import { ARCHIVE_BUCKET, S3 } from '@/lib/objectStore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * سرو امن فایل‌های آزمون از Object Storage از طریق اپ (نه لینک امضاشدهٔ
 * `minio:9000` که از مرورگر باز نمی‌شود).
 *  - `exam-answers/{attemptId}/{aqId}/{uuid}.{ext}` ← پاسخ فایلی سؤال تشریحی
 *  - `exam-webcam/{examId}/{attemptId}/{ts}-{rand}.{ext}` ← عکس وب‌کم مراقبت
 * دسترسی: دانشجوی صاحب تلاش، یا استاد/مراقب/ادمین مجاز به همان آزمون.
 */
const KEY_RE = /^exam-(answers|webcam)\/(\d+)\/(\d+)\/[A-Za-z0-9._-]+\.(jpg|jpeg|png|webp|pdf|doc|docx)$/;
const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  pdf: 'application/pdf', doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
const INLINE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'pdf']);
const MAX_BYTES = 8 * 1024 * 1024;

const jsonError = (error: string, status: number) =>
  NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) return jsonError('برای دسترسی به این فایل باید وارد سامانه شوید.', 401);

  const key = req.nextUrl.searchParams.get('key') ?? '';
  const m = KEY_RE.exec(key);
  if (!m) return jsonError('کلید فایل نامعتبر است.', 400);
  const [, kind, g2, g3, ext] = m;
  const attemptId = Number(kind === 'answers' ? g2 : g3);

  try {
    const [attempt] = await db.select({
      id: online_exam_attempts.id,
      examId: online_exam_attempts.examId,
      studentId: online_exam_attempts.studentId,
    }).from(online_exam_attempts)
      .where(eq(online_exam_attempts.id, attemptId)).limit(1);
    if (!attempt) return jsonError('تلاش پیدا نشد.', 404);

    // اعتبارسنجی تطابق کلید با رکورد واقعی (جلوگیری از حدس کلید و دسترسی به شیء دیگر)
    if (kind === 'answers') {
      const aqId = Number(g3);
      const [aq] = await db.select({ id: online_exam_attempt_questions.id })
        .from(online_exam_attempt_questions)
        .where(and(
          eq(online_exam_attempt_questions.id, aqId),
          eq(online_exam_attempt_questions.attemptId, attemptId),
        )).limit(1);
      if (!aq) return jsonError('سؤال تلاش پیدا نشد.', 404);
    } else {
      if (Number(g2) !== attempt.examId) return jsonError('فایل مربوط به این آزمون نیست.', 404);
      const [shot] = await db.select({ id: online_exam_webcam_shots.id })
        .from(online_exam_webcam_shots)
        .where(and(
          eq(online_exam_webcam_shots.objectKey, key),
          eq(online_exam_webcam_shots.attemptId, attemptId),
        )).limit(1);
      if (!shot) return jsonError('تصویر وب‌کم پیدا نشد.', 404);
    }

    // مجوز: صاحب تلاش OR استاد/مراقب/ادمین مجاز به آزمون
    const [own] = await db.select({ id: students.id }).from(students)
      .where(and(eq(students.id, attempt.studentId), eq(students.userId, user.id))).limit(1);
    let allowed = own != null || isPrivileged(user);
    if (!allowed) {
      try { await loadExamForUser(user, attempt.examId); allowed = true; }
      catch { allowed = false; }
    }
    if (!allowed) return jsonError('شما دسترسی لازم برای مشاهدهٔ این فایل را ندارید.', 403);

    const stream = await S3.getObject(ARCHIVE_BUCKET, key);
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of stream as AsyncIterable<Buffer | Uint8Array>) {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk);
      size += buf.length;
      if (size > MAX_BYTES) {
        (stream as { destroy?: () => void }).destroy?.();
        return jsonError('حجم فایل بیش از حد مجاز است.', 413);
      }
      chunks.push(buf);
    }
    const body = Buffer.concat(chunks);
    const fileName = key.split('/').pop() ?? 'exam-file';
    const disposition = INLINE_EXTS.has(ext) ? 'inline' : 'attachment';
    return new NextResponse(body, {
      headers: {
        'Content-Type': MIME_BY_EXT[ext] ?? 'application/octet-stream',
        'Content-Disposition': `${disposition}; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, max-age=300',
      },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/NoSuchKey|NotFound|not found/i.test(msg)) return jsonError('فایل در فضای ذخیره‌سازی یافت نشد.', 404);
    console.error('[api/exam/file] read failed:', msg);
    return jsonError('دریافت فایل در حال حاضر ممکن نیست؛ چند لحظه بعد دوباره تلاش کنید.', 503);
  }
}
