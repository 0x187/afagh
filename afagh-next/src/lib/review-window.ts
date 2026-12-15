import 'server-only';

// ════════════════════════════════════════════════════════════════════════════
// مهلت نگهداری برگه و «پنجرهٔ بازبینی» — آیین‌نامهٔ آموزشی
// ────────────────────────────────────────────────────────────────────────────
// استاد موظف به نگهداری برگه تا یک نیمسال است؛ بنابراین «درخواست بازبینی برگه»
// فقط برای نیمسال جاری و تا N نیمسال قبل (تنظیم REVIEW_SHEET_WINDOW_TERMS،
// پیش‌فرض ۱) مجاز است. برای موارد خاص، ادمین/کارشناس آموزش برای دانشجوی مشخص
// تا تاریخ مشخصی پنجره باز می‌کند (جدول review_window_grants) و آن پنجره بر
// مهلت عمومی برتری دارد.
// ════════════════════════════════════════════════════════════════════════════

import { and, desc, eq, gt, sql } from 'drizzle-orm';
import { db } from '@/db';
import { academic_terms, review_window_grants, students, users } from '@/db/schema';
import { getNumber } from '@/lib/settings';
import { termCodeNumber } from '@/lib/term-scope';

export type ReviewWindowGrantRow = {
  id: number;
  studentId: number;
  studentName: string;
  studentCode: string;
  validUntil: Date;
  note: string | null;
  createdAt: Date | null;
};

/** فهرست پنجره‌های بازبینی ثبت‌شده (برای مدیریت ادمین) */
export async function listReviewWindowGrants(limit = 100): Promise<ReviewWindowGrantRow[]> {
  const rows = await db
    .select({
      id: review_window_grants.id,
      studentId: review_window_grants.studentId,
      studentName: sql<string>`coalesce(${users.firstName} || ' ' || ${users.lastName}, ${students.studentCode})`,
      studentCode: students.studentCode,
      validUntil: review_window_grants.validUntil,
      note: review_window_grants.note,
      createdAt: review_window_grants.createdAt,
    })
    .from(review_window_grants)
    .innerJoin(students, eq(students.id, review_window_grants.studentId))
    .innerJoin(users, eq(users.id, students.userId))
    .orderBy(desc(review_window_grants.id))
    .limit(limit);
  return rows;
}

/** بازکردن پنجرهٔ بازبینی برای دانشجوی خاص (موارد خاص) */
export async function grantReviewWindow(input: {
  studentId: number;
  universityId: number | null;
  validUntil: Date;
  note: string | null;
  grantedByUserId: number;
}): Promise<{ ok: true; id: number } | { ok: false; error: string }> {
  const [ins] = await db.insert(review_window_grants).values({
    studentId: input.studentId,
    universityId: input.universityId,
    validUntil: input.validUntil,
    note: input.note,
    grantedByUserId: input.grantedByUserId,
  }).returning({ id: review_window_grants.id });
  return { ok: true, id: ins.id };
}

/** لغو پنجرهٔ بازبینی */
export async function revokeReviewWindow(grantId: number): Promise<{ ok: true } | { ok: false; error: string }> {
  await db.delete(review_window_grants).where(eq(review_window_grants.id, grantId));
  return { ok: true };
}

export type ReviewWindowInfo = {
  /** آیا درخواست بازبینی برگه برای این نیمسال مجاز است؟ */
  ok: boolean;
  /** پنجرهٔ خاص توسط آموزش باز شده است؟ */
  granted: boolean;
  grantUntil: Date | null;
  /** تعداد نیمسال‌های مجاز قبل از نیمسال جاری (از تنظیمات) */
  windowTerms: number;
  /** فاصلهٔ نیمسال درس تا نیمسال جاری (۰ = جاری) */
  distance: number | null;
  reason: string | null;
};

/** فعال‌ترین پنجرهٔ بازِ یک دانشجو (برای نمایش در کارتابل و صفحهٔ ادمین) */
export async function activeReviewWindowGrant(studentId: number): Promise<{ validUntil: Date; note: string | null } | null> {
  const [g] = await db
    .select({ validUntil: review_window_grants.validUntil, note: review_window_grants.note })
    .from(review_window_grants)
    .where(and(eq(review_window_grants.studentId, studentId), gt(review_window_grants.validUntil, new Date())))
    .orderBy(desc(review_window_grants.validUntil))
    .limit(1);
  return g ?? null;
}

/** شمارهٔ ترمِ نیم‌سال‌محور — همان قرارداد `termOrdinalForEntry` سیستم (هر نیمسال = ۱ گام) */
function semOfCode(code: number): number {
  return Math.floor(code / 10) * 2 + (code % 10);
}

function containsToday(startDate: Date | string | null, endDate: Date | string | null): boolean {
  const now = Date.now();
  const s = startDate ? new Date(startDate).getTime() : NaN;
  const e = endDate ? new Date(endDate).getTime() : NaN;
  const okS = Number.isFinite(s) ? now >= s : true;
  const okE = Number.isFinite(e) ? now <= e : true;
  return okS && okE;
}

/**
 * شمارهٔ ترمِ جاری دانشگاه به قرارداد semOf.
 * کاندیدها: ترم‌های isCurrent=1 همان دانشگاه؛ اگر هیچ‌کدام قابل رتبه‌بندی نبود
 * (مثلاً کد غیرعددی مثل کد فعلی «Rmxm85sfp»)، جدیدترین ترمِ قابل‌رتبه‌بندیِ
 * دانشگاه به‌عنوان مبدأ گرفته می‌شود؛ ترمِ حاوی «امروز» مقدم است.
 */
async function resolveCurrentSemOf(universityId: number | null): Promise<number | null> {
  const rows = await db
    .select({
      termCode: academic_terms.termCode,
      isCurrent: academic_terms.isCurrent,
      startDate: academic_terms.startDate,
      endDate: academic_terms.endDate,
    })
    .from(academic_terms)
    .where(universityId ? eq(academic_terms.universityId, universityId) : undefined);

  const rankable = rows.filter(r => Number.isFinite(termCodeNumber(r.termCode)));
  if (rankable.length === 0) return null;
  const currentRows = rankable.filter(r => r.isCurrent === 1);
  const pool = currentRows.length > 0 ? currentRows : rankable;
  const today = pool.filter(r => containsToday(r.startDate, r.endDate));
  const finalPool = today.length > 0 ? today : pool;
  return Math.max(...finalPool.map(r => semOfCode(termCodeNumber(r.termCode))));
}

/** فاصلهٔ نیمسال درس تا نیمسال جاری دانشگاه، به تعداد نیمسال (۰ = ترم جاری) */
async function termDistanceSemesters(termId: number): Promise<number | null> {
  const [term] = await db
    .select({ id: academic_terms.id, universityId: academic_terms.universityId, termCode: academic_terms.termCode })
    .from(academic_terms)
    .where(eq(academic_terms.id, termId))
    .limit(1);
  if (!term) return null;

  const code = termCodeNumber(term.termCode);
  if (!Number.isFinite(code)) return null; // کد غیرعددی → قابل رتبه‌بندی نیست
  const currentSem = await resolveCurrentSemOf(term.universityId).catch(() => null);
  if (currentSem == null) return null;
  return Math.max(0, currentSem - semOfCode(code));
}

/**
 * گیت «درخواست بازبینی برگه» برای یک نیمسال:
 *  - پنجرهٔ خاص آموزش (review_window_grants) معتبر → مجاز (granted=true)
 *  - فاصلهٔ نیمسال ≤ REVIEW_SHEET_WINDOW_TERMS → مجاز
 *  - در غیر این صورت → رد با توضیح آیین‌نامه
 * اگر ترم جاری/فاصله قابل تعیین نبود، گیت باز می‌ماند (fail-open) تا جریان
 * اصلی بازبینی در دانشگاه‌هایی با دادهٔ ترم ناقص از کار نیفتد.
 */
export async function isSheetReviewWindowOpen(studentId: number, termId: number): Promise<ReviewWindowInfo> {
  const windowTerms = await getNumber('REVIEW_SHEET_WINDOW_TERMS', 1).catch(() => 1);
  const out: ReviewWindowInfo = { ok: false, granted: false, grantUntil: null, windowTerms, distance: null, reason: null };

  const grant = await activeReviewWindowGrant(studentId).catch(() => null);
  if (grant) {
    return { ...out, ok: true, granted: true, grantUntil: grant.validUntil };
  }

  const distance = await termDistanceSemesters(termId).catch(() => null);
  out.distance = distance;
  if (distance == null) {
    // ترم جاری یا جای ترم در فهرست نامشخص است → گیت نباید مسیر را ببندد
    return { ...out, ok: true };
  }
  if (distance <= windowTerms) {
    return { ...out, ok: true };
  }
  out.reason = `طبق آیین‌نامهٔ آموزشی، استاد موظف به نگهداری برگه تا یک نیمسال است و برگهٔ دروسِ ${distance} نیمسال قبل دیگر در دسترس نیست. در موارد خاص، آموزش می‌تواند برای شما پنجرهٔ بازبینی برگه باز کند.`;
  return out;
}
