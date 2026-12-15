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

/**
 * نیمسالهای عادی (پاییز/بهار) — رقم آخر ۱ یا ۲.
 * کدهای مهاجرتشدهٔ سما با رقم ۰/۴/۵/۶ ترم واقعی نیستند.
 * ⚠️ «تابستان» (رقم ۳) عمداً در شمارش مهلت نگهداری برگه حساب نمیشود:
 *    برگهٔ نیمسال دوم ۱۴۰۴-۱۴۰۵ تا نیمسال بعد نگه داشته میشود و تابستانِ
 *    بینِ آن و نیمسال اول سال بعد، نیمسالِ جدا محسوب نمیشود.
 *    استثنا: اگر خودِ ترم جاری تابستان باشد، همان ترم مجاز است.
 */
function isRealSemesterCode(termCode: string | null | undefined): boolean {
  const code = termCodeNumber(termCode);
  return Number.isFinite(code) && ['1', '2'].includes(code.toString().slice(-1));
}

function isSummerCode(termCode: string | null | undefined): boolean {
  const code = termCodeNumber(termCode);
  return Number.isFinite(code) && code.toString().slice(-1) === '3';
}

type TermLite = { id: number; termCode: string; isCurrent: number | null; startDate: Date | string | null; endDate: Date | string | null };

function endsDesc(a: TermLite, b: TermLite): number {
  const ea = a.endDate ? new Date(a.endDate).getTime() : Number.NEGATIVE_INFINITY;
  const eb = b.endDate ? new Date(b.endDate).getTime() : Number.NEGATIVE_INFINITY;
  if (ea !== eb) return eb - ea;
  const sa = a.startDate ? new Date(a.startDate).getTime() : Number.NEGATIVE_INFINITY;
  const sb = b.startDate ? new Date(b.startDate).getTime() : Number.NEGATIVE_INFINITY;
  return sb - sa;
}

function containsToday(t: TermLite): boolean {
  const now = Date.now();
  const s = t.startDate ? new Date(t.startDate).getTime() : NaN;
  const e = t.endDate ? new Date(t.endDate).getTime() : NaN;
  const okS = Number.isFinite(s) ? now >= s : true;
  const okE = Number.isFinite(e) ? now <= e : true;
  return okS && okE;
}

/**
 * مجموعهٔ نیمسال‌های مجاز برای بازبینی برگه: «ترم جاری» به‌علاوهٔ
 * windowTerms ترمِ واقعیِ قبل از آن (بر اساس تاریخ پایان ترم‌ها).
 *
 * چرا تاریخ و نه کد؟ در دادهٔ مهاجرت‌شده، شناسهٔ ترم‌ها ترتیب زمانی ندارند،
 * کد ترم جاری غیرعددی است و کدهای بی‌معنی (رقم ۴/۵/۶) وجود دارد؛ تاریخِ
 * پایانِ ترم‌های واقعی تنها مرجعِ قابل‌اتکاست.
 */
async function allowedReviewTermIds(universityId: number | null, windowTerms: number): Promise<Set<number>> {
  const rows: TermLite[] = await db
    .select({
      id: academic_terms.id,
      termCode: academic_terms.termCode,
      isCurrent: academic_terms.isCurrent,
      startDate: academic_terms.startDate,
      endDate: academic_terms.endDate,
    })
    .from(academic_terms)
    .where(universityId ? eq(academic_terms.universityId, universityId) : undefined);

  const real = rows.filter(r => isRealSemesterCode(r.termCode)).sort(endsDesc);
  // ترم جاریِ تابستانی: فقط «خودش» وارد فهرست میشود تا مجاز بماند،
  // ولی بهعنوان نیمسالِ واسطه در شمارش مهلت حساب نمیشود.
  const currentSummer = rows
    .filter(r => r.isCurrent === 1 && isSummerCode(r.termCode) && containsToday(r))
    .sort(endsDesc)[0];
  const list: TermLite[] = currentSummer ? [currentSummer, ...real] : real;
  if (list.length === 0) return new Set();

  // ترم جاری: isCurrent=1 (ترمِ حاوی امروز مقدم است)؛ در نبودش، جدیدترین ترمِ واقعی
  const currentRows = list.filter(r => r.isCurrent === 1);
  const todayRows = currentRows.filter(containsToday);
  const current = todayRows[0] ?? currentRows[0] ?? list[0];

  const startIdx = list.findIndex(t => t.id === current.id);
  const take = Math.max(0, windowTerms) + 1;
  if (startIdx < 0) {
    return new Set([current.id, ...list.slice(0, Math.max(0, windowTerms)).map(t => t.id)]);
  }
  return new Set(list.slice(startIdx, startIdx + take).map(t => t.id));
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

  const [termRow] = await db
    .select({ universityId: academic_terms.universityId })
    .from(academic_terms)
    .where(eq(academic_terms.id, termId))
    .limit(1);
  if (!termRow) return { ...out, ok: true }; // ترم ناشناخته → fail-open

  const allowed = await allowedReviewTermIds(termRow.universityId ?? null, windowTerms).catch(() => null);
  if (allowed == null || allowed.size === 0) {
    // نتوانستیم ترم‌های واقعی را تعیین کنیم → گیت باز می‌ماند (fail-open)
    return { ...out, ok: true };
  }
  if (allowed.has(termId)) {
    return { ...out, ok: true };
  }
  out.reason = `طبق آیین‌نامهٔ آموزشی، استاد موظف به نگهداری برگه تا یک نیمسال است و برگهٔ دروسِ نیمسال‌های قبل از مهلت نگهداری دیگر در دسترس نیست. در موارد خاص، آموزش می‌تواند برای شما پنجرهٔ بازبینی برگه باز کند.`;
  return out;
}
