import 'server-only';

import { and, desc, eq, isNull, lte, notInArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  course_offerings, courses, enrollments,
  online_exam_accommodations, online_exam_attempts, online_exam_defs, online_exam_events,
  online_exam_incidents, online_exam_offerings, online_exam_webcam_shots,
} from '@/db/schema';
import { getStudentByUser, type SessionUser } from '@/lib/auth';
import { isPrivileged, loadExamForUser, resolveExamUniversityId, universityMismatch } from '@/lib/online-exam-access';
import { auditChain } from '@/lib/audit-chain';
import { ensureBucket, putArchiveObject, removeArchiveObject } from '@/lib/objectStore';
import { examFileUrl } from '@/lib/exam-file-url';
import { forceSubmitAsProctor } from '@/lib/online-exam-attempt-engine';
import {
  buildSebConfigXml, deriveExamKeys, generateQuitPassword, hashKey, quitPasswordHash,
  sebConfigFilename, verifySebRequest, type HeaderReader, type SebRequestBody,
} from '@/lib/online-exam-seb';
import { integrityScore, resolveRunPolicy, severityFor } from '@/lib/online-exam-integrity';
import { getSetting } from '@/lib/settings';
import { EXAM_ENROLL_STATUSES } from '@/lib/online-exam-wave1-policy';

const fail = (e: unknown): { ok: false; error: string } => ({
  ok: false,
  error: e instanceof Error ? e.message : 'عملیات ناموفق بود.',
});

/** نگهداری تصاویر وب‌کم — پیش‌فرض ۳۰ روز؛ قابل تغییر توسط ادمین (ONLINE_EXAM_WEBCAM_RETENTION_DAYS). */
export const WEBCAM_RETENTION_DAYS_DEFAULT = 30;
/** سقف حجم هر snapshot (JPEG کم‌حجم ۶۴۰×۴۸۰ ≈ ۳۰–۸۰KB). */
const WEBCAM_MAX_BYTES = 512 * 1024;
/** حداقل فاصلهٔ دو عکس (ضدسوءاستفاده از endpoint به‌عنوان فضای ذخیره‌سازی). */
const WEBCAM_MIN_GAP_MS = 20_000;

export async function getWebcamRetentionDays(): Promise<number> {
  const raw = await getSetting('ONLINE_EXAM_WEBCAM_RETENTION_DAYS').catch(() => '');
  const n = Number(raw);
  if (Number.isFinite(n) && n >= 1 && n <= 365) return Math.floor(n);
  return WEBCAM_RETENTION_DAYS_DEFAULT;
}

/** پیام یکدست ردِ مرورگر امن — هم در شروع تلاش و هم در درخواست‌های اجرا. */
const sebBlockMessage = (reason: string): string => reason === 'MISSING_HEADERS'
  ? 'این آزمون در حالت مرورگر امن (STRICT) است و باید با Safe Exam Browser و فایل پیکربندی آزمون باز شود. اگر دسترسی به مرورگر امن ندارید با مراقب/آموزش تماس بگیرید.'
  : 'اعتبارسنجی مرورگر امن این درخواست نامعتبر است. فایل پیکربندی را دوباره دریافت کنید یا با مراقب تماس بگیرید.';

// ═══════════════════════════ گارد اجرا (SEB) ═══════════════════════════

export interface RunAccessInput {
  headers: HeaderReader;
  /** URL مطلق درخواست — SEB همین را امضا می‌کند. */
  url: string;
  /** بدنهٔ خام همان درخواست؛ در multipart بایت‌ها را بدهید نه رشته. */
  body?: SebRequestBody;
}

export type RunAccessResult =
  | { ok: true; examId: number; status: string; attemptExpiresAt: Date | null; studentId: number }
  | { ok: false; status: number; error: string; reason?: string };

/** 🚀 فاز ۶ (بار ۲۰۰۰): دانشگاه مؤثرِ آزمون و graceSeconds «غیرتغییرپذیر»اند —
 *    join به defs/offerings در هر درخواستِ داغ حذف و با کش ۱۰ دقیقه‌ای per-worker
 *    جایگزین شد؛ کوئری تلاش روی جدولِ تنها باقی میماند (planning سبک). */
const examUniCache = new Map<number, { at: number; uni: number | null }>();
const EXAM_UNI_TTL_MS = 10 * 60_000;
async function examEffectiveUniversity(examId: number): Promise<number | null> {
  const hit = examUniCache.get(examId);
  if (hit && Date.now() - hit.at < EXAM_UNI_TTL_MS) return hit.uni;
  const [row] = await db.select({
    examUniversityId: online_exam_defs.universityId,
    offeringUniversityId: course_offerings.universityId,
  }).from(online_exam_defs)
    .innerJoin(course_offerings, eq(course_offerings.id, online_exam_defs.offeringId))
    .where(eq(online_exam_defs.id, examId)).limit(1);
  const uni = row ? (row.examUniversityId ?? row.offeringUniversityId) : null;
  examUniCache.set(examId, { at: Date.now(), uni });
  return uni;
}

/**
 * دروازهٔ هر درخواست اجرا.
 *
 * · در `STRICT` نبود/ناهم‌خوانی هدر SEB ⇒ ۴۰۳ + رخداد + شمارندهٔ ناهم‌خوانی.
 * · در `BASIC`/`NONE` فقط مالکیت تلاش بررسی می‌شود.
 *
 * چرا مالکیت این‌جا هم بررسی می‌شود: هر مسیر اجرا پیش از این تابع، خودش
 * مالکیت را می‌سنجد؛ این‌جا تکرار عمدی است تا اگر مسیر تازه‌ای اضافه شد و
 * فراموش کرد، گارد نظارتی همچنان برقرار باشد (defense in depth).
 */
export async function checkRunAccess(
  userId: number,
  attemptId: number,
  input: RunAccessInput,
): Promise<RunAccessResult> {
  const student = await getStudentByUser(userId);
  if (!student) return { ok: false, status: 401, error: 'پروندهٔ دانشجو پیدا نشد.' };

  const [attempt] = await db.select({
    id: online_exam_attempts.id,
    examId: online_exam_attempts.examId,
    studentId: online_exam_attempts.studentId,
    status: online_exam_attempts.status,
    lockdown: online_exam_attempts.lockdownLevelAtStart,
    sebVerifiedAt: online_exam_attempts.sebVerifiedAt,
    expiresAt: online_exam_attempts.expiresAt,
  }).from(online_exam_attempts)
    .where(and(eq(online_exam_attempts.id, attemptId), eq(online_exam_attempts.studentId, student.id)))
    .limit(1);
  if (!attempt) return { ok: false, status: 404, error: 'تلاش پیدا نشد.' };

  // 🔒 مرز دانشگاه (دفاع در عمق): تلاشِ قدیمی/متقاطع نباید از مسیر اجرا عبور کند.
  // همان تقدم resolveExamUniversityId: exam.universityId اگر نبود → offering.
  const examUni = await examEffectiveUniversity(attempt.examId);
  if (universityMismatch(student.universityId, examUni)) {
    return { ok: false, status: 403, error: 'این آزمون به دانشگاه دیگری تعلق دارد.', reason: 'UNIVERSITY_MISMATCH' };
  }

  // تلاش بسته/ابطال‌شده: تصمیم با مسیر خودش است، نه گارد.
  if (attempt.status !== 'IN_PROGRESS') return { ok: true, examId: attempt.examId, status: attempt.status, attemptExpiresAt: attempt.expiresAt, studentId: student.id };
  if (attempt.lockdown !== 'STRICT') return { ok: true, examId: attempt.examId, status: attempt.status, attemptExpiresAt: attempt.expiresAt, studentId: student.id };

  const [exam] = await db.select({
    sebConfigKeyHash: online_exam_defs.sebConfigKeyHash,
    sebExamKeyHash: online_exam_defs.sebExamKeyHash,
  }).from(online_exam_defs).where(eq(online_exam_defs.id, attempt.examId)).limit(1);

  let verdict;
  try {
    verdict = verifySebRequest({
      headers: input.headers,
      examId: attempt.examId,
      url: input.url,
      body: input.body,
      storedConfigKeyHash: exam?.sebConfigKeyHash ?? null,
      storedExamKeyHash: exam?.sebExamKeyHash ?? null,
      lockdownLevel: attempt.lockdown,
    });
  } catch {
    // راز تنظیم‌نشده در production ⇒ fail-closed (اجازهٔ اجرا نمی‌دهیم).
    return { ok: false, status: 403, error: 'قفل مرورگر پیکربندی نشده است؛ با آموزش تماس بگیرید.', reason: 'SEB_NOT_CONFIGURED' };
  }

  if (verdict.ok) {
    if (!attempt.sebVerifiedAt) {
      await db.update(online_exam_attempts).set({ sebVerifiedAt: new Date() })
        .where(eq(online_exam_attempts.id, attemptId));
    }
    return { ok: true, examId: attempt.examId, status: attempt.status, attemptExpiresAt: attempt.expiresAt, studentId: student.id };
  }

  await db.insert(online_exam_events).values({
    attemptId,
    type: 'SEB_MISMATCH',
    severity: verdict.severity,
    payloadJson: { reason: verdict.reason, detail: verdict.detail ?? null },
  });
  await db.update(online_exam_attempts)
    .set({ sebMismatchCount: sql`${online_exam_attempts.sebMismatchCount} + 1` })
    .where(eq(online_exam_attempts.id, attemptId));

  // نبود هدرهای مرورگر امن: در حالت STRICT پیش‌فرض «مسدود» است (امن).
  // برای سازگاری موبایل/استثنا، مدیر می‌تواند ONLINE_EXAM_STRICT_SEB_REQUIRED=0 بگذارد
  // تا فقط رخداد ثبت شود و ادامه داده شود.
  if (verdict.reason === 'MISSING_HEADERS') {
    const strictSeb = await getSetting('ONLINE_EXAM_STRICT_SEB_REQUIRED').catch(() => '1');
    if (strictSeb === '0') {
      return { ok: true, examId: attempt.examId, status: attempt.status, attemptExpiresAt: attempt.expiresAt, studentId: student.id };
    }
  }
  return { ok: false, status: 403, error: sebBlockMessage(verdict.reason), reason: verdict.reason };
}

/**
 * گاردِ «شروع تلاش» — پیش از وجود attempt.
 *
 * چرا جدا از `checkRunAccess`: آن تابع به مالکیت تلاش وابسته است، ولی شروع
 * هنوز تلاشی نساخته. در `STRICT` نباید اجازه داد تلاش از مرورگر عادی ساخته
 * شود؛ وگرنه دانشجو زمان آزمون را با تلاشی می‌سوزاند که هر پاسخ‌اش ۴۰۳
 * می‌گیرد. این‌جا سطح قفل از **تنظیم فعلی آزمون** خوانده می‌شود (تلاش هنوز
 * snapshot ندارد).
 */
export async function checkStartAccess(
  examId: number,
  input: { headers: HeaderReader; url: string; body?: SebRequestBody },
): Promise<{ ok: true } | { ok: false; status: number; error: string; reason?: string }> {
  const [exam] = await db.select({
    lockdownLevel: online_exam_defs.lockdownLevel,
    sebConfigKeyHash: online_exam_defs.sebConfigKeyHash,
    sebExamKeyHash: online_exam_defs.sebExamKeyHash,
  }).from(online_exam_defs).where(eq(online_exam_defs.id, examId)).limit(1);
  if (!exam) return { ok: false, status: 404, error: 'آزمون پیدا نشد.' };
  if (exam.lockdownLevel !== 'STRICT') return { ok: true };

  let verdict;
  try {
    verdict = verifySebRequest({
      headers: input.headers,
      examId,
      url: input.url,
      body: input.body,
      storedConfigKeyHash: exam.sebConfigKeyHash,
      storedExamKeyHash: exam.sebExamKeyHash,
      lockdownLevel: 'STRICT',
    });
  } catch {
    return {
      ok: false, status: 403,
      error: 'قفل مرورگر پیکربندی نشده است؛ با آموزش تماس بگیرید.',
      reason: 'SEB_NOT_CONFIGURED',
    };
  }
  if (verdict.ok) return { ok: true };
  // نبود هدرهای مرورگر امن: در STRICT پیش‌فرض مسدود است؛ فقط با تنظیم صریح
  // ONLINE_EXAM_STRICT_SEB_REQUIRED=0 اجازهٔ fallback داده می‌شود (برای موبایل/استثنا).
  // عدم تطابق کلید/درخواست همیشه مسدود می‌شود.
  if (verdict.reason === 'MISSING_HEADERS') {
    const strictSeb = await getSetting('ONLINE_EXAM_STRICT_SEB_REQUIRED').catch(() => '1');
    if (strictSeb === '0') return { ok: true };
  }
  return { ok: false, status: 403, error: sebBlockMessage(verdict.reason), reason: verdict.reason };
}

// ═══════════════════════════ صدور کانفیگ SEB ═══════════════════════════

export interface SebConfigIssueInput {
  /** مبدأ سایت (مثلاً https://afagh.example.ac.ir) — از درخواست گرفته می‌شود. */
  origin: string;
  examId?: number;
  attemptId?: number;
}

/**
 * صدور فایل `.seb`.
 *
 * چرا `examId` و نه فقط `attemptId`: SEB مرورگر مستقل است و کوکی نشست مرورگر
 * معمولی را ندارد؛ پس دانشجو **داخل** SEB وارد می‌شود. اگر startURL به یک
 * تلاش مشخص اشاره کند، دانشجو پیش از ورود تلاش را شروع کرده و در SEB صفحهٔ
 * «تلاش پیدا نشد» می‌بیند. بنابراین startURL فهرست آزمون‌هاست و کانفیگ
 * به‌ازای آزمون صادر می‌شود. `attemptId` هم پشتیبانی می‌شود (سازگاری با
 * مسیر سند) و صرفاً برای بررسی ثبت‌نام و گذرواژهٔ خروجِ همان تلاش است.
 */
export async function issueSebConfig(
  userId: number,
  input: SebConfigIssueInput,
): Promise<{ ok: true; xml: string; filename: string } | { ok: false; error: string }> {
  try {
    const student = await getStudentByUser(userId);
    if (!student) return { ok: false, error: 'پروندهٔ دانشجو پیدا نشد.' };

    let examId = input.examId ?? null;
    let quitHash: string | null = null;
    let attemptLockdown: string | null = null;

    if (input.attemptId) {
      const [attempt] = await db.select({
        examId: online_exam_attempts.examId,
        studentId: online_exam_attempts.studentId,
        sebQuitPasswordHash: online_exam_attempts.sebQuitPasswordHash,
        lockdown: online_exam_attempts.lockdownLevelAtStart,
      }).from(online_exam_attempts).where(eq(online_exam_attempts.id, input.attemptId)).limit(1);
      if (!attempt || attempt.studentId !== student.id) return { ok: false, error: 'تلاش پیدا نشد.' };
      examId = attempt.examId;
      quitHash = attempt.sebQuitPasswordHash;
      attemptLockdown = attempt.lockdown;
    }
    if (!examId) return { ok: false, error: 'شناسهٔ آزمون لازم است.' };

    const [exam] = await db.select().from(online_exam_defs).where(eq(online_exam_defs.id, examId)).limit(1);
    if (!exam) return { ok: false, error: 'آزمون پیدا نشد.' };

    // 🔒 مرز دانشگاه: فایل SEB هم نباید برای آزمونِ دانشگاه دیگر صادر شود.
    const examUniversityId = await resolveExamUniversityId(exam);
    if (universityMismatch(student.universityId, examUniversityId)) {
      return { ok: false, error: 'این آزمون به دانشگاه دیگری تعلق دارد.' };
    }
    // اگر آزمون وسط اجرا از STRICT خارج شده باشد، تلاشِ در جریان همچنان با
    // قرارداد خودش (snapshot) ادامه می‌دهد و باید بتواند کانفیگ بگیرد.
    const strict = exam.lockdownLevel === 'STRICT' || attemptLockdown === 'STRICT';
    if (!strict) {
      return { ok: false, error: 'این آزمون قفل مرورگر ندارد؛ نیازی به فایل SEB نیست.' };
    }

    // ثبت‌نام فعال در یکی از ارائه‌های متصل به آزمون — حذف‌شده (DROPPED) و لیست
    // انتظار (WAITLISTED) حق دریافت کانفیگ قفل مرورگر را ندارند.
    const enr = await db.execute(sql`
      select 1 from "enrollments" e
      join "online_exam_offerings" eo on eo."offeringId" = e."offeringId"
      where e."studentId" = ${student.id} and eo."examId" = ${examId}
        and e."status" in (${sql.join(EXAM_ENROLL_STATUSES.map(s => sql`${s}`), sql`, `)})
      limit 1
    `);
    if ((enr.rows?.length ?? 0) === 0) return { ok: false, error: 'شما در این درس ثبت‌نام نشده‌اید.' };

    // هش‌ها فقط یک‌بار نوشته می‌شوند؛ کلیدها همیشه مشتق می‌شوند (بدون ذخیرهٔ راز).
    const keys = deriveExamKeys(examId);
    if (!exam.sebConfigKeyHash || !exam.sebExamKeyHash) {
      await db.update(online_exam_defs).set({
        sebConfigKeyHash: hashKey(keys.configKey),
        sebExamKeyHash: hashKey(keys.examKey),
      }).where(eq(online_exam_defs.id, examId));
    }

    const origin = input.origin.replace(/\/+$/, '');
    const xml = buildSebConfigXml({
      examId,
      examTitle: exam.title,
      startUrl: `${origin}/student/online-exams`,
      allowedOrigin: origin,
      hashedQuitPassword: quitHash ?? exam.sebQuitPasswordHash,
    });

    return { ok: true, xml, filename: sebConfigFilename(examId, exam.title) };
  } catch (e) {
    return fail(e);
  }
}

// ═══════════════════════════ رضایت و عکس وب‌کم ═══════════════════════════

export async function recordWebcamConsent(
  userId: number,
  attemptId: number,
  meta: { deviceHash?: string | null; ip?: string | null } = {},
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const student = await getStudentByUser(userId);
    if (!student) return { ok: false, error: 'پروندهٔ دانشجو پیدا نشد.' };

    const [attempt] = await db.select({
      id: online_exam_attempts.id,
      examId: online_exam_attempts.examId,
      status: online_exam_attempts.status,
      webcamRequiredAtStart: online_exam_attempts.webcamRequiredAtStart,
    }).from(online_exam_attempts)
      .where(and(eq(online_exam_attempts.id, attemptId), eq(online_exam_attempts.studentId, student.id)))
      .limit(1);
    if (!attempt) return { ok: false, error: 'تلاش پیدا نشد.' };
    if (attempt.status !== 'IN_PROGRESS') return { ok: false, error: 'این تلاش بسته شده است.' };
    if (attempt.webcamRequiredAtStart !== 1) {
      return { ok: false, error: 'این آزمون وب‌کم لازم ندارد.' };
    }

    const now = new Date();
    const retentionDays = await getWebcamRetentionDays();
    await db.update(online_exam_attempts)
      .set({ webcamConsentAt: now, deviceHash: meta.deviceHash ?? undefined })
      .where(eq(online_exam_attempts.id, attemptId));
    await db.insert(online_exam_events).values({
      attemptId, type: 'WEBCAM_CONSENT', severity: severityFor('WEBCAM_CONSENT'),
      payloadJson: { at: now.toISOString(), retentionDays }, ip: meta.ip ?? null,
    });
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function saveWebcamShot(
  userId: number,
  attemptId: number,
  file: { buffer: Buffer; mime: string },
  trigger: 'PERIODIC' | 'EVENT' | 'MANUAL' = 'PERIODIC',
): Promise<{ ok: true; id: number | null; skipped?: string } | { ok: false; error: string }> {
  try {
    const student = await getStudentByUser(userId);
    if (!student) return { ok: false, error: 'پروندهٔ دانشجو پیدا نشد.' };

    const [attempt] = await db.select({
      id: online_exam_attempts.id,
      examId: online_exam_attempts.examId,
      status: online_exam_attempts.status,
      consentAt: online_exam_attempts.webcamConsentAt,
      lastAt: online_exam_attempts.lastWebcamAt,
      webcamRequiredAtStart: online_exam_attempts.webcamRequiredAtStart,
    }).from(online_exam_attempts)
      .where(and(eq(online_exam_attempts.id, attemptId), eq(online_exam_attempts.studentId, student.id)))
      .limit(1);
    if (!attempt) return { ok: false, error: 'تلاش پیدا نشد.' };
    if (attempt.status !== 'IN_PROGRESS') return { ok: false, error: 'این تلاش بسته شده است.' };
    if (attempt.webcamRequiredAtStart !== 1) return { ok: false, error: 'این آزمون وب‌کم لازم ندارد.' };
    if (!attempt.consentAt) return { ok: false, error: 'رضایت‌نامهٔ وب‌کم ثبت نشده است.' };

    if (file.buffer.length === 0) return { ok: false, error: 'تصویر خالی است.' };
    if (file.buffer.length > WEBCAM_MAX_BYTES) return { ok: false, error: 'حجم تصویر بیش از حد است.' };
    if (!/^image\/(jpeg|png|webp)$/.test(file.mime)) return { ok: false, error: 'فرمت تصویر مجاز نیست.' };

    const now = new Date();
    if (attempt.lastAt && now.getTime() - attempt.lastAt.getTime() < WEBCAM_MIN_GAP_MS) {
      return { ok: true, id: null, skipped: 'too-soon' };
    }

    await ensureBucket();
    const ext = file.mime === 'image/png' ? 'png' : file.mime === 'image/webp' ? 'webp' : 'jpg';
    const key = `exam-webcam/${attempt.examId}/${attemptId}/${now.getTime()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
    await putArchiveObject(key, file.buffer, file.mime);

    const retentionDays = await getWebcamRetentionDays();
    const expiresAt = new Date(now.getTime() + retentionDays * 24 * 60 * 60 * 1000);
    const [row] = await db.insert(online_exam_webcam_shots).values({
      attemptId, at: now, objectKey: key, mime: file.mime, bytes: file.buffer.length,
      trigger, expiresAt,
    }).returning({ id: online_exam_webcam_shots.id });

    await db.update(online_exam_attempts).set({ lastWebcamAt: now })
      .where(eq(online_exam_attempts.id, attemptId));

    return { ok: true, id: row?.id ?? null };
  } catch (e) {
    return fail(e);
  }
}

/** پاک‌سازی تصاویر منقضی — cron روزانه. ردیف می‌ماند (شاهد حذف)، شیء می‌رود. */
/** اندازهٔ هر دستهٔ پاک‌سازی تصاویر وب‌کم (در هر پیمایش). */
export const WEBCAM_PURGE_BATCH_SIZE = 200;
/** سقف کل ردیف‌های پاک‌سازی‌شونده در یک اجرای cron (جلوگیری از اجرای بی‌پایان). */
export const WEBCAM_PURGE_MAX_PER_RUN = 2000;
/** هم‌زمانی حذف از ذخیره‌ساز — کندی MinIO نباید پاک‌سازی را سریالی و طولانی کند. */
export const WEBCAM_PURGE_CONCURRENCY = 8;

/**
 * پاک‌سازی تصاویر وب‌کم منقضی‌شده در چند دستهٔ پیاپی.
 *
 * چرا دسته‌ای و نه یک‌بار با limit ثابت: اگر انبار عقب‌افتاده باشد (مثلاً پس از
 * چند روز توقف سرویس)، سقف ۲۰۰ ردیفی روزانه هفته‌ها عقب می‌ماند و تعهد «حذف
 * خودکار پس از مهلت» نقض می‌شود. اکنون هر اجرا تا سقف
 * `WEBCAM_PURGE_MAX_PER_RUN` را در دسته‌های ۲۰۰تایی و با هم‌زمانی محدود پاک
 * می‌کند؛ ردیف‌های ناموفق در همان اجرا دوباره انتخاب نمی‌شوند تا حلقهٔ بی‌پایان
 * رخ ندهد و اجرای بعدی دوباره تلاش می‌کند.
 */
export async function purgeExpiredWebcamShots(limit = WEBCAM_PURGE_MAX_PER_RUN): Promise<{
  ok: true; scanned: number; removed: number; failed: number; batches: number;
}> {
  const max = Math.min(
    WEBCAM_PURGE_MAX_PER_RUN,
    Math.max(1, Number.isFinite(limit) ? Math.trunc(limit) : WEBCAM_PURGE_MAX_PER_RUN),
  );
  const batchSize = Math.min(WEBCAM_PURGE_BATCH_SIZE, max);
  const attempted: number[] = [];
  let scanned = 0;
  let removed = 0;
  let failed = 0;
  let batches = 0;

  while (scanned < max) {
    const want = Math.min(batchSize, max - scanned);
    const rows = await db.select({ id: online_exam_webcam_shots.id, objectKey: online_exam_webcam_shots.objectKey })
      .from(online_exam_webcam_shots)
      .where(and(
        isNull(online_exam_webcam_shots.deletedAt),
        lte(online_exam_webcam_shots.expiresAt, new Date()),
        attempted.length ? notInArray(online_exam_webcam_shots.id, attempted) : undefined,
      ))
      .limit(want);
    if (rows.length === 0) break;
    batches++;
    scanned += rows.length;
    for (const r of rows) attempted.push(r.id);

    for (let i = 0; i < rows.length; i += WEBCAM_PURGE_CONCURRENCY) {
      const chunk = rows.slice(i, i + WEBCAM_PURGE_CONCURRENCY);
      await Promise.all(chunk.map(async (r) => {
        try {
          await removeArchiveObject(r.objectKey);
          await db.update(online_exam_webcam_shots).set({ deletedAt: new Date() })
            .where(eq(online_exam_webcam_shots.id, r.id));
          removed++;
        } catch {
          failed++;
        }
      }));
    }
    if (rows.length < want) break;
  }
  return { ok: true, scanned, removed, failed, batches };
}

// ═══════════════════════════ داشبورد زنده ═══════════════════════════

export interface MonitorRow {
  /** دانشجو بدون تلاش → null (وضعیت «شروع نکرده»). */
  attemptId: number | null;
  studentId: number;
  studentName: string;
  studentCode: string;
  attemptNo: number;
  status: string;
  lockdownLevel: string;
  startedAt: string | null;
  expiresAt: string | null;
  submittedAt: string | null;
  lastHeartbeatAt: string | null;
  heartbeatAgeMs: number | null;
  online: boolean;
  answered: number;
  total: number;
  integrity: number;
  hardEvents: number;
  sebMismatchCount: number;
  webcamShots: number;
  webcamConsent: boolean;
  extendedMinutes: number;
  /** درصد زمان اضافهٔ ثبت‌شده برای این دانشجو (۰ = بدون تسهیلات). */
  extraTimePercent: number;
  score: number | null;
  percentage: number | null;
  voidReason: string | null;
  lastEventType: string | null;
  lastEventAt: string | null;
}

export interface MonitorIncident {
  id: number;
  attemptId: number;
  studentName: string;
  type: string;
  description: string | null;
  status: string;
  createdAt: string;
  resolution: string | null;
}

export interface MonitorPayload {
  ok: true;
  serverNow: string;
  exam: {
    id: number; title: string; status: string; lockdownLevel: string; webcamRequired: boolean;
    courseCode: string; courseTitle: string; groupNumber: number; enrolled: number;
  };
  rows: MonitorRow[];
  incidents: MonitorIncident[];
  summary: {
    total: number; notStarted: number; inProgress: number; online: number; submitted: number; voided: number;
    hardEvents: number; openIncidents: number;
  };
}

/** «آنلاین» = تلاش در جریان با ضربان تازه‌تر از ۴۵ ثانیه. */
const ONLINE_WINDOW_MS = 60_000; // فاز ۶: ضربان کلاینت ۴۰ ثانیه شد → پنجره ۶۰

export async function listMonitor(user: SessionUser, examId: number): Promise<MonitorPayload | { ok: false; error: string }> {
  try {
    const exam = await loadExamForUser(user, examId);
    const now = Date.now();

    // اطلاعات درس: کد/عنوان/گروه + تعداد ثبتنامیها (همان قاعدهٔ شروع تلاش:
    // هر ردیف ثبتنام در ارائه، بدون فیلتر وضعیت).
    const [info] = await db.select({
      courseCode: courses.code,
      courseTitle: courses.title,
      groupNumber: course_offerings.groupNumber,
    })
      .from(course_offerings)
      .innerJoin(courses, eq(courses.id, course_offerings.courseId))
      .where(eq(course_offerings.id, exam.offeringId))
      .limit(1);
    const enrolledRes = await db.execute(sql`
      select count(distinct en."studentId")::int as n
      from "enrollments" en
      join "online_exam_offerings" eo on eo."offeringId" = en."offeringId"
      where eo."examId" = ${examId}
    `);
    const enrolled = Number((enrolledRes.rows as { n: number }[])[0]?.n ?? 0);

    /* رسترِ کامل: همهٔ ثبتنامیهای ارائه، حتی آنهایی که تلاشی نساختهاند.
       آخرین تلاش هر دانشجو (بیشترین attemptNo) با lateral انتخاب میشود. */
    const res = await db.execute(sql`
      select enr."studentId", s."studentCode",
             trim(concat(u."firstName", ' ', u."lastName")) as "studentName",
             a.id, a."attemptNo", a.status, a."lockdownLevelAtStart", a."startedAt", a."expiresAt",
             a."submittedAt", a."lastHeartbeatAt", a."integrityScore", a."sebMismatchCount",
             a."extendedMinutes", coalesce(acc."extraTimePercent", 0)::int as "extraTimePercent",
             a."score", a."percentage", a."voidReason", a."webcamConsentAt",
             (select count(*) from "online_exam_attempt_questions" q where q."attemptId" = a.id)::int as total,
             (select count(*) from "online_exam_attempt_questions" q
               where q."attemptId" = a.id and q."answerJson" is not null
                 and coalesce(q."answerJson"->>'kind', 'NONE') <> 'NONE')::int as answered,
             (select count(*) from "online_exam_events" e
               where e."attemptId" = a.id and e.severity = 'HIGH')::int as hard,
             (select count(*) from "online_exam_webcam_shots" w
               where w."attemptId" = a.id and w."deletedAt" is null)::int as shots,
             (select e.type from "online_exam_events" e where e."attemptId" = a.id order by e.at desc limit 1) as "lastEventType",
             (select e.at from "online_exam_events" e where e."attemptId" = a.id order by e.at desc limit 1) as "lastEventAt"
      from (
        select distinct en."studentId"
        from "enrollments" en
        join "online_exam_offerings" eo on eo."offeringId" = en."offeringId"
        where eo."examId" = ${examId}
      ) enr
      join "students" s on s.id = enr."studentId"
      join "users" u on u.id = s."userId"
      left join "online_exam_accommodations" acc
        on acc."examId" = ${examId} and acc."studentId" = enr."studentId"
      left join lateral (
        select * from "online_exam_attempts" x
        where x."examId" = ${examId} and x."studentId" = enr."studentId"
        order by x."attemptNo" desc limit 1
      ) a on true
      order by case when a.status = 'IN_PROGRESS' then 0 when a.status is null then 2 else 1 end,
               s."studentCode"
      limit 1000
    `);

    const rows: MonitorRow[] = (res.rows as unknown as Record<string, unknown>[]).map(r => {
      const hb = r.lastHeartbeatAt ? new Date(r.lastHeartbeatAt as string).getTime() : null;
      const age = hb == null ? null : Math.max(0, now - hb);
      const status = r.status == null ? 'NOT_STARTED' : String(r.status);
      return {
        attemptId: r.id == null ? null : Number(r.id),
        studentId: Number(r.studentId),
        studentName: String(r.studentName ?? ''),
        studentCode: String(r.studentCode ?? ''),
        attemptNo: Number(r.attemptNo ?? 1),
        status,
        lockdownLevel: String(r.lockdownLevelAtStart ?? 'NONE'),
        startedAt: r.startedAt ? new Date(r.startedAt as string).toISOString() : null,
        expiresAt: r.expiresAt ? new Date(r.expiresAt as string).toISOString() : null,
        submittedAt: r.submittedAt ? new Date(r.submittedAt as string).toISOString() : null,
        lastHeartbeatAt: hb == null ? null : new Date(hb).toISOString(),
        heartbeatAgeMs: age,
        online: status === 'IN_PROGRESS' && age != null && age < ONLINE_WINDOW_MS,
        answered: Number(r.answered ?? 0),
        total: Number(r.total ?? 0),
        integrity: Number(r.integrityScore ?? 100),
        hardEvents: Number(r.hard ?? 0),
        sebMismatchCount: Number(r.sebMismatchCount ?? 0),
        webcamShots: Number(r.shots ?? 0),
        webcamConsent: r.webcamConsentAt != null,
        extendedMinutes: Number(r.extendedMinutes ?? 0),
        extraTimePercent: Number(r.extraTimePercent ?? 0),
        score: r.score == null ? null : Number(r.score),
        percentage: r.percentage == null ? null : Number(r.percentage),
        voidReason: r.voidReason == null ? null : String(r.voidReason),
        lastEventType: r.lastEventType == null ? null : String(r.lastEventType),
        lastEventAt: r.lastEventAt ? new Date(r.lastEventAt as string).toISOString() : null,
      };
    });

    const incidentRows = await db.select({
      id: online_exam_incidents.id,
      attemptId: online_exam_incidents.attemptId,
      type: online_exam_incidents.type,
      description: online_exam_incidents.description,
      status: online_exam_incidents.status,
      createdAt: online_exam_incidents.createdAt,
      resolution: online_exam_incidents.resolution,
    })
      .from(online_exam_incidents)
      .where(eq(online_exam_incidents.examId, examId))
      .orderBy(desc(online_exam_incidents.createdAt))
      .limit(100);

    const nameByAttempt = new Map(rows.map(r => [r.attemptId, r.studentName]));
    const incidents: MonitorIncident[] = incidentRows.map(i => ({
      id: i.id,
      attemptId: i.attemptId,
      studentName: nameByAttempt.get(i.attemptId) ?? '—',
      type: i.type,
      description: i.description,
      status: i.status,
      createdAt: i.createdAt.toISOString(),
      resolution: i.resolution,
    }));

    return {
      ok: true,
      serverNow: new Date(now).toISOString(),
      exam: {
        id: exam.id,
        title: exam.title,
        status: exam.status,
        lockdownLevel: exam.lockdownLevel,
        webcamRequired: exam.webcamRequired === 1,
        courseCode: info?.courseCode ?? '—',
        courseTitle: info?.courseTitle ?? '—',
        groupNumber: Number(info?.groupNumber ?? 1),
        enrolled,
      },
      rows,
      incidents,
      summary: {
        total: rows.length,
        notStarted: rows.filter(r => r.status === 'NOT_STARTED').length,
        inProgress: rows.filter(r => r.status === 'IN_PROGRESS').length,
        online: rows.filter(r => r.online).length,
        submitted: rows.filter(r => r.status === 'SUBMITTED' || r.status === 'GRADED' || r.status === 'PUBLISHED').length,
        voided: rows.filter(r => r.status === 'VOIDED').length,
        hardEvents: rows.reduce((a, r) => a + r.hardEvents, 0),
        openIncidents: incidents.filter(i => i.status === 'OPEN' || i.status === 'REVIEWING').length,
      },
    };
  } catch (e) {
    return fail(e);
  }
}

export async function listWebcamShots(
  user: SessionUser,
  examId: number,
  attemptId: number,
  limit = 12,
): Promise<{ ok: true; shots: { id: number; at: string; url: string; trigger: string }[] } | { ok: false; error: string }> {
  try {
    await loadExamForUser(user, examId);
    const [attempt] = await db.select({ id: online_exam_attempts.id })
      .from(online_exam_attempts)
      .where(and(eq(online_exam_attempts.id, attemptId), eq(online_exam_attempts.examId, examId)))
      .limit(1);
    if (!attempt) return { ok: false, error: 'تلاش پیدا نشد.' };

    const rows = await db.select({
      id: online_exam_webcam_shots.id,
      at: online_exam_webcam_shots.at,
      objectKey: online_exam_webcam_shots.objectKey,
      trigger: online_exam_webcam_shots.trigger,
    }).from(online_exam_webcam_shots)
      .where(and(eq(online_exam_webcam_shots.attemptId, attemptId), isNull(online_exam_webcam_shots.deletedAt)))
      .orderBy(desc(online_exam_webcam_shots.at))
      .limit(Math.min(40, Math.max(1, limit)));

    const shots: { id: number; at: string; url: string; trigger: string }[] = rows.map(r => ({
      id: r.id, at: r.at.toISOString(), url: examFileUrl(r.objectKey), trigger: r.trigger,
    }));
    return { ok: true, shots };
  } catch (e) {
    return fail(e);
  }
}

// ═══════════════════════════ اکشن‌های مراقب ═══════════════════════════

export type ProctorAction =
  | { action: 'VOID'; attemptId: number; reason: string }
  | { action: 'EXTEND'; attemptId: number; minutes: number; note?: string }
  | { action: 'EXTEND_ALL'; minutes: number; note?: string }
  | { action: 'FORCE_SUBMIT'; attemptId: number; note?: string }
  | { action: 'ROTATE_QUIT'; attemptId: number }
  | { action: 'INCIDENT'; attemptId: number; type: string; description?: string }
  | { action: 'RESOLVE_INCIDENT'; incidentId: number; status: 'RESOLVED' | 'DISMISSED'; resolution: string }
  | { action: 'SET_EXTRA_TIME'; studentId: number; percent: number; note?: string };

export interface ProctorActionResult {
  ok: true;
  message: string;
  /** فقط یک‌بار پس از چرخش برمی‌گردد و هیچ‌جا ذخیره نمی‌شود. */
  quitPassword?: string;
}

export async function proctorAction(
  user: SessionUser,
  examId: number,
  input: ProctorAction,
): Promise<ProctorActionResult | { ok: false; error: string }> {
  try {
    await loadExamForUser(user, examId);

    // narrowing اتحاد را پیش از ساخت closure قطعی می‌کنیم؛ وگرنه TS داخل
    // تابع loadAttempt هنوز اتحاد کامل را می‌بیند و `attemptId` را ناموجود می‌داند.
    const targetAttemptId = 'attemptId' in input ? input.attemptId : 0;

    const loadAttempt = async () => {
      const [a] = await db.select({
        id: online_exam_attempts.id,
        status: online_exam_attempts.status,
        expiresAt: online_exam_attempts.expiresAt,
        extendedMinutes: online_exam_attempts.extendedMinutes,
        lockdown: online_exam_attempts.lockdownLevelAtStart,
      }).from(online_exam_attempts)
        .where(and(eq(online_exam_attempts.id, targetAttemptId), eq(online_exam_attempts.examId, examId)))
        .limit(1);
      return a;
    };

    /** تسهیلات زمان (درصد) برای یک دانشجو — فقط نقش‌های مدیریتی؛ ۰ ⇒ حذف تسهیلات. */
    if (input.action === 'SET_EXTRA_TIME') {
      if (!isPrivileged(user)) {
        return { ok: false, error: 'تعیین زمان اضافه فقط برای مدیر/کارشناس آموزش مجاز است.' };
      }
      const studentId = Math.trunc(input.studentId);
      if (!Number.isFinite(studentId) || studentId <= 0) {
        return { ok: false, error: 'شناسهٔ دانشجو نامعتبر است.' };
      }
      const percent = Math.trunc(input.percent);
      if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
        return { ok: false, error: 'درصد زمان اضافه باید بین ۰ تا ۱۰۰ باشد.' };
      }
      const note = (input.note ?? '').trim().slice(0, 300) || null;

      const [enr] = await db.select({ id: enrollments.id })
        .from(enrollments)
        .innerJoin(online_exam_offerings, eq(online_exam_offerings.offeringId, enrollments.offeringId))
        .where(and(eq(online_exam_offerings.examId, examId), eq(enrollments.studentId, studentId)))
        .limit(1);
      if (!enr) return { ok: false, error: 'این دانشجو در درسِ این آزمون ثبت‌نام ندارد.' };

      await db.transaction(async (tx) => {
        if (percent === 0) {
          await tx.delete(online_exam_accommodations).where(and(
            eq(online_exam_accommodations.examId, examId),
            eq(online_exam_accommodations.studentId, studentId),
          ));
        } else {
          await tx.insert(online_exam_accommodations).values({
            examId, studentId, extraTimePercent: percent, reason: note,
            grantedByUserId: user.id, updatedAt: new Date(),
          }).onConflictDoUpdate({
            target: [online_exam_accommodations.examId, online_exam_accommodations.studentId],
            set: {
              extraTimePercent: percent, reason: note,
              grantedByUserId: user.id, updatedAt: new Date(),
            },
          });
        }
        await auditChain(tx, user.id, 'ONLINE_EXAM_ACCOMMODATION_SET', 'online_exam_defs', examId, {
          studentId, extraTimePercent: percent,
        });
      });

      return {
        ok: true,
        message: percent === 0
          ? 'تسهیلات زمان این دانشجو حذف شد.'
          : `${percent}٪ زمان اضافه برای این دانشجو ثبت شد (از تلاش‌های بعدی اعمال می‌شود).`,
      };
    }

    if (input.action === 'RESOLVE_INCIDENT') {
      const resolution = (input.resolution ?? '').trim();
      if (resolution.length < 3) return { ok: false, error: 'توضیح نتیجهٔ بررسی لازم است.' };
      const [inc] = await db.select({ id: online_exam_incidents.id, examId: online_exam_incidents.examId })
        .from(online_exam_incidents)
        .where(and(eq(online_exam_incidents.id, input.incidentId), eq(online_exam_incidents.examId, examId)))
        .limit(1);
      if (!inc) return { ok: false, error: 'گزارش تخلف پیدا نشد.' };

      await db.transaction(async (tx) => {
        await tx.update(online_exam_incidents).set({
          status: input.status,
          resolution,
          resolvedByUserId: user.id,
          resolvedAt: new Date(),
        }).where(eq(online_exam_incidents.id, input.incidentId));
        await auditChain(tx, user.id, 'ONLINE_EXAM_INCIDENT_RESOLVE', 'online_exam_incidents', input.incidentId, {
          status: input.status,
        });
      });
      return { ok: true, message: 'گزارش تخلف بسته شد.' };
    }

    /** تمدید کلی — پس از شروع آزمون، همهٔ تلاشهای در جریان + پنجرهٔ آزمون. */
    if (input.action === 'EXTEND_ALL') {
      const minutes = Math.trunc(input.minutes);
      if (!Number.isFinite(minutes) || minutes < 1 || minutes > 120) {
        return { ok: false, error: 'تمدید باید بین ۱ تا ۱۲۰ دقیقه باشد.' };
      }

      const attemptsExtended = await db.transaction(async (tx) => {
        const [ex] = await tx.select({ endAt: online_exam_defs.endAt })
          .from(online_exam_defs).where(eq(online_exam_defs.id, examId)).limit(1);
        // پنجرهٔ آزمون هم کشیده میشود تا دانشجویی که هنوز شروع نکرده، پس از
        // شروعِ دیرهنگام، از پنجرهٔ جدید بهره ببرد (شروعِ تلاش از endAt محاسبه میشود).
        const base = ex?.endAt ? ex.endAt.getTime() : Date.now();
        const newEnd = new Date(Math.max(base, Date.now()) + minutes * 60_000);
        await tx.update(online_exam_defs)
          .set({ endAt: newEnd, updatedAt: new Date() })
          .where(eq(online_exam_defs.id, examId));

        const targets = await tx.select({
          id: online_exam_attempts.id,
          expiresAt: online_exam_attempts.expiresAt,
        }).from(online_exam_attempts)
          .where(and(eq(online_exam_attempts.examId, examId), eq(online_exam_attempts.status, 'IN_PROGRESS')));

        for (const a of targets) {
          const newExpiry = new Date(a.expiresAt.getTime() + minutes * 60_000);
          await tx.update(online_exam_attempts).set({
            expiresAt: newExpiry,
            extendedMinutes: sql`${online_exam_attempts.extendedMinutes} + ${minutes}`,
          }).where(eq(online_exam_attempts.id, a.id));
          await tx.insert(online_exam_events).values({
            attemptId: a.id, type: 'TIME_EXTENDED', severity: 'INFO',
            payloadJson: { minutes, global: true, byUserId: user.id, note: input.note ?? null, newExpiry: newExpiry.toISOString() },
          });
        }
        await auditChain(tx, user.id, 'ONLINE_EXAM_EXTEND_ALL', 'online_exam_defs', examId, {
          minutes, attempts: targets.length, newEnd: newEnd.toISOString(),
        });
        return targets.length;
      });

      return {
        ok: true,
        message: `${minutes} دقیقه به کل آزمون اضافه شد (${attemptsExtended} تلاش در جریان تمدید شد).`,
      };
    }

    const attempt = await loadAttempt();
    if (!attempt) return { ok: false, error: 'تلاش پیدا نشد.' };

    if (input.action === 'VOID') {
      const reason = (input.reason ?? '').trim();
      if (reason.length < 3) return { ok: false, error: 'دلیل ابطال لازم است (حداقل ۳ نویسه).' };
      if (attempt.status === 'VOIDED') return { ok: false, error: 'این تلاش قبلاً ابطال شده است.' };
      if (attempt.status === 'PUBLISHED') return { ok: false, error: 'نتیجهٔ این تلاش منتشر شده؛ ابتدا انتشار را لغو کنید.' };

      await db.transaction(async (tx) => {
        await tx.update(online_exam_attempts).set({
          status: 'VOIDED',
          voidReason: reason,
          voidedByUserId: user.id,
          voidedAt: new Date(),
        }).where(eq(online_exam_attempts.id, attempt.id));
        await tx.insert(online_exam_events).values({
          attemptId: attempt.id, type: 'PROCTOR_VOID', severity: 'HIGH',
          payloadJson: { reason, byUserId: user.id },
        });
        await auditChain(tx, user.id, 'ONLINE_EXAM_ATTEMPT_VOID', 'online_exam_attempts', attempt.id, {
          examId, reason,
        });
      });
      return { ok: true, message: 'تلاش ابطال شد و در گزارش باقی می‌ماند.' };
    }

    if (input.action === 'EXTEND') {
      const minutes = Math.trunc(input.minutes);
      if (!Number.isFinite(minutes) || minutes < 1 || minutes > 120) {
        return { ok: false, error: 'تمدید باید بین ۱ تا ۱۲۰ دقیقه باشد.' };
      }
      if (attempt.status !== 'IN_PROGRESS') return { ok: false, error: 'فقط تلاش در حال اجرا تمدید می‌شود.' };

      const newExpiry = new Date(attempt.expiresAt.getTime() + minutes * 60_000);
      await db.transaction(async (tx) => {
        await tx.update(online_exam_attempts).set({
          expiresAt: newExpiry,
          extendedMinutes: sql`${online_exam_attempts.extendedMinutes} + ${minutes}`,
        }).where(eq(online_exam_attempts.id, attempt.id));
        await tx.insert(online_exam_events).values({
          attemptId: attempt.id, type: 'TIME_EXTENDED', severity: 'INFO',
          payloadJson: { minutes, byUserId: user.id, note: input.note ?? null, newExpiry: newExpiry.toISOString() },
        });
        await auditChain(tx, user.id, 'ONLINE_EXAM_ATTEMPT_EXTEND', 'online_exam_attempts', attempt.id, {
          examId, minutes,
        });
      });
      return { ok: true, message: `${minutes} دقیقه به زمان این تلاش افزوده شد.` };
    }

    if (input.action === 'FORCE_SUBMIT') {
      if (attempt.status !== 'IN_PROGRESS') return { ok: false, error: 'این تلاش در حال اجرا نیست.' };
      const r = await forceSubmitAsProctor(attempt.id, user.id, 'PROCTOR');
      if (!r.ok) return { ok: false, error: r.error };
      return { ok: true, message: 'آزمون به‌صورت اجباری ارسال و تصحیح شد.' };
    }

    if (input.action === 'INCIDENT') {
      const type = (input.type ?? '').trim().toUpperCase();
      if (!type) return { ok: false, error: 'نوع تخلف لازم است.' };
      const description = (input.description ?? '').trim();
      if (description.length > 2000) return { ok: false, error: 'توضیح تخلف بیش از حد بلند است.' };

      let incidentId = 0;
      await db.transaction(async (tx) => {
        const [row] = await tx.insert(online_exam_incidents).values({
          examId,
          attemptId: attempt.id,
          type: type.slice(0, 40),
          description: description || null,
          reportedByUserId: user.id,
          status: 'OPEN',
        }).returning({ id: online_exam_incidents.id });
        incidentId = row.id;
        await tx.insert(online_exam_events).values({
          attemptId: attempt.id, type: 'PROCTOR_INCIDENT', severity: 'HIGH',
          payloadJson: { incidentId: row.id, incidentType: type, byUserId: user.id },
        });
        await auditChain(tx, user.id, 'ONLINE_EXAM_INCIDENT_CREATE', 'online_exam_incidents', row.id, {
          examId, attemptId: attempt.id, type,
        });
      });
      return { ok: true, message: `گزارش تخلف ثبت شد (#${incidentId}).` };
    }

    if (input.action === 'ROTATE_QUIT') {
      if (attempt.lockdown !== 'STRICT') {
        return { ok: false, error: 'این تلاش قفل مراقب ندارد؛ گذرواژهٔ خروج معنا ندارد.' };
      }
      const password = generateQuitPassword();
      await db.transaction(async (tx) => {
        await tx.update(online_exam_attempts).set({ sebQuitPasswordHash: quitPasswordHash(password) })
          .where(eq(online_exam_attempts.id, attempt.id));
        await tx.insert(online_exam_events).values({
          attemptId: attempt.id, type: 'SEB_QUIT_ROTATED', severity: 'INFO',
          payloadJson: { byUserId: user.id },
        });
        await auditChain(tx, user.id, 'ONLINE_EXAM_SEB_QUIT_ROTATE', 'online_exam_attempts', attempt.id, {
          examId, note: 'متن گذرواژه ذخیره نمی‌شود',
        });
      });
      return {
        ok: true,
        message: 'گذرواژهٔ خروج تازه ساخته شد. یک‌بار نمایش داده می‌شود؛ اگر گم شد دوباره بسازید.',
        quitPassword: password,
      };
    }

    // هیچ شاخه‌ای نمانده؛ این خط فقط برای جلوگیری از «افتادن بی‌صدا» اکشنِ
    // ناشناخته به آخرین شاخه است (باگ واقعی: INCIDENT پیش‌تر گذرواژهٔ خروج را
    // می‌چرخاند، چون شرط ROTATE_QUIT صریح نبود).
    return { ok: false, error: 'اکشن ناشناخته است.' };
  } catch (e) {
    return fail(e);
  }
}

/** آیا این کاربر مجاز به دیدن داشبورد است؟ (برای روت API) */
export function canProctor(user: SessionUser): boolean {
  return user.roles.some(r => ['ADMIN', 'EDU_EXPERT', 'VICE_EDU', 'PROFESSOR'].includes(r));
}

/** خلاصهٔ یکپارچگی برای گزارش پایانی — از رخدادهای ذخیره‌شده. */
export async function attemptIntegritySummary(attemptId: number): Promise<{ integrity: number; events: number }> {
  const rows = await db.select({ type: online_exam_events.type })
    .from(online_exam_events).where(eq(online_exam_events.attemptId, attemptId));
  return { integrity: integrityScore(rows), events: rows.length };
}

/** سیاست اجرای همین آزمون (برای نمایش در داشبورد/پیش‌پرواز). */
export function examRunPolicy(exam: { lockdownLevel: string; webcamRequired: number; webcamIntervalSeconds: number }) {
  return resolveRunPolicy({
    lockdownLevel: exam.lockdownLevel,
    webcamRequired: exam.webcamRequired,
    webcamIntervalSeconds: exam.webcamIntervalSeconds,
  });
}
