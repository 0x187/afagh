/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  قالب‌های متن اعلان‌ها و پیام‌های آزمون و اعتراض به نمره
 *  ─────────────────────────────────────────────────────────────────────────
 *  ✅ محل ویرایش کلمات: همین فایل.
 *  هر متنی که برای اعتراض/نمره/نتیجهٔ آزمون (آنلاین و آفلاین) به استاد یا
 *  دانشجو می‌رود — در سروش/بله/ایتا/تلگرام/پیامک، زنگ اعلان و مرکز پیام —
 *  از همین توابع ساخته می‌شود. کافی است عبارت‌ها را در همین فایل عوض کنید.
 *
 *  متغیرهای قابل استفاده در هر تابع:
 *   · course    = نام درس
 *   · exam      = عنوان آزمون (برای درس‌های آفلاین خالی است)
 *   · student   = نام دانشجو (به‌همراه شمارهٔ دانشجویی در پرانتز)
 *   · caseId    = شمارهٔ پروندهٔ اعتراض
 *   · gradingUrl / reviewsUrl / pageUrl = نشانی کامل صفحه در سامانهٔ آموزشی
 * ═══════════════════════════════════════════════════════════════════════════
 */

/** نشانی کامل یک صفحهٔ سامانهٔ آموزشی (خالی اگر PUBLIC_BASE_URL تنظیم نشده باشد). */
export async function examSystemUrl(path: string): Promise<string> {
  const { getPublicBaseUrl } = await import('@/lib/settings');
  const base = await getPublicBaseUrl().catch(() => '');
  return base ? `${base}${path}` : '';
}

/** ارقام متن پیام را فارسی می‌کند (شمارهٔ دانشجویی، پرونده، نمره…) */
function faDigits(value: string | number): string {
  return String(value).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
}

/** عدد فارسی با جداکنندهٔ اعشار فارسی (۱۷٫۵) */
function faNumText(value: string | number): string {
  return faDigits(value).replace('.', '٫');
}

/** برچسب دانشجو برای متن پیام: «نام (شمارهٔ دانشجویی)» */
export function examStudentLabel(name: string, studentCode?: string | null): string {
  return studentCode ? `${name} (${faDigits(studentCode)})` : name;
}

// ── ۱) اعتراض به نمره → استاد (اعم از آزمون آنلاین و درس/آزمون آفلاین) ──────

export type ObjectionToProfessorVars = {
  course: string;
  exam?: string | null;
  student: string;
  caseId: number | string;
  gradingUrl?: string;
  reviewsUrl?: string;
};

/** خلاصهٔ اعلان (زنگ + پیام‌رسان‌ها) برای استاد */
export function objectionToProfessorText(v: ObjectionToProfessorVars): string {
  return [
    `اعتراض جدید به نمرهٔ درس «${v.course}»${v.exam ? ` — آزمون «${v.exam}»` : ''}`,
    `دانشجو: ${v.student}`,
    `شمارهٔ پروندهٔ اعتراض: ${faDigits(v.caseId)}`,
    (v.gradingUrl || v.reviewsUrl) ? 'برای مشاهدهٔ اعتراض و ثبت پاسخ وارد سامانه شوید:' : '',
    v.gradingUrl ? `تصحیح برگه: ${v.gradingUrl}` : '',
    v.reviewsUrl ? `فهرست اعتراض‌ها: ${v.reviewsUrl}` : '',
  ].filter(Boolean).join('\n');
}

/** متن کامل پیام مرکز پیام استاد (خلاصه + متن اعتراض دانشجو) */
export function objectionToProfessorInboxBody(v: ObjectionToProfessorVars & { reason: string }): string {
  return [objectionToProfessorText(v), '', 'متن اعتراض:', v.reason].join('\n');
}

// ── ۲) پاسخ استاد به اعتراض → دانشجو ──────────────────────────────────────

export type ObjectionAnsweredVars = {
  course: string;
  exam?: string | null;
  student: string;
  caseId: number | string;
  reply?: string;
  pageUrl?: string;
};

export function objectionAnsweredText(v: ObjectionAnsweredVars): string {
  return [
    `پاسخ استاد به اعتراض به نمره — درس «${v.course}»${v.exam ? ` — آزمون «${v.exam}»` : ''}`,
    `دانشجو: ${v.student}`,
    `شمارهٔ پروندهٔ اعتراض: ${faDigits(v.caseId)}`,
    'برای مشاهدهٔ پاسخ وارد سامانه شوید:',
    v.pageUrl ?? '',
  ].filter(Boolean).join('\n');
}

export function objectionAnsweredInboxBody(v: ObjectionAnsweredVars): string {
  return [objectionAnsweredText(v), '', 'متن پاسخ استاد:', v.reply ?? ''].join('\n');
}

// ── ۳) ثبت نهایی نمره → دانشجو ────────────────────────────────────────────

export type GradeFinalizedVars = {
  course: string;
  exam: string;
  student: string;
  score: number | string;
  max: number | string;
  attemptId?: number | string;
  pageUrl?: string;
};

export function gradeFinalizedText(v: GradeFinalizedVars): string {
  return [
    `نمرهٔ آزمون «${v.exam}» نهایی شد: ${faNumText(v.score)} از ${faNumText(v.max)}`,
    `درس: «${v.course}»`,
    `دانشجو: ${v.student}`,
    v.pageUrl ? `برای مشاهدهٔ نتیجه وارد سامانه شوید:\n${v.pageUrl}` : '',
  ].filter(Boolean).join('\n');
}

// ── ۴) انتشار نتایج آزمون → دانشجو ───────────────────────────────────────

export type ResultsPublishedVars = {
  course: string;
  exam: string;
  student: string;
  percentage?: number | string | null;
  pageUrl?: string;
};

export function resultsPublishedText(v: ResultsPublishedVars): string {
  return [
    `نمرات آزمون «${v.exam}» منتشر شد${v.percentage != null ? `: ${faNumText(v.percentage)}٪` : ''}`,
    `درس: «${v.course}»`,
    `دانشجو: ${v.student}`,
    v.pageUrl ? `برای مشاهدهٔ نتیجه به سامانهٔ آموزشی مراجعه کنید:\n${v.pageUrl}` : '',
  ].filter(Boolean).join('\n');
}

// ── ۵) ثبت ارسال پاسخ آزمون → دانشجو ─────────────────────────────────────

export type ExamSubmittedVars = {
  course: string;
  exam: string;
  student?: string;
  how: string;
  attemptId?: number | string;
  pageUrl?: string;
};

export function examSubmittedText(v: ExamSubmittedVars): string {
  return [
    `آزمون «${v.exam}» — درس «${v.course}»`,
    v.student ? `دانشجو: ${v.student}` : '',
    v.how,
    v.pageUrl ? `برای مشاهدهٔ آزمون وارد سامانه شوید:\n${v.pageUrl}` : '',
  ].filter(Boolean).join('\n');
}

// ── ۶) تصمیم دربارهٔ اعتراض آفلاین (کارشناس آموزش) → دانشجو ───────────────

export type OfflineObjectionDecisionVars = {
  course: string;
  student: string;
  decision: 'ACCEPTED' | 'REJECTED';
  gradeChanged?: boolean;
  oldGrade?: number | string | null;
  newGrade?: number | string | null;
  note: string;
  pageUrl?: string;
};

export function offlineObjectionDecisionText(v: OfflineObjectionDecisionVars): string {
  const gradeLine = v.decision === 'ACCEPTED'
    ? (v.gradeChanged
      ? `نمره از ${v.oldGrade ?? '—'} به ${v.newGrade ?? '—'} تغییر کرد.`
      : `نمره بدون تغییر ماند (${v.newGrade ?? v.oldGrade ?? '—'}).`)
    : '';
  return [
    v.decision === 'ACCEPTED'
      ? `اعتراض شما به نمرهٔ درس «${v.course}» بررسی و پذیرفته شد.`
      : `اعتراض شما به نمرهٔ درس «${v.course}» بررسی و رد شد.`,
    `دانشجو: ${v.student}`,
    gradeLine,
    `یادداشت کارشناس: ${v.note}`,
    v.pageUrl ? `برای مشاهدهٔ کارنامه به سامانهٔ آموزشی مراجعه کنید:\n${v.pageUrl}` : '',
  ].filter(Boolean).join('\n');
}

// ── ۷) پاسخ استاد به اعتراض نمرهٔ موقت (آفلاین) → دانشجو ─────────────────

export type GradeAppealResolvedVars = {
  course: string;
  student: string;
  decision: 'ACCEPTED' | 'REJECTED';
  newGrade?: number | string | null;
  reply: string;
  pageUrl?: string;
};

export function gradeAppealResolvedText(v: GradeAppealResolvedVars): string {
  return [
    v.decision === 'ACCEPTED'
      ? `اعتراض شما به نمرهٔ درس «${v.course}» پذیرفته شد${v.newGrade != null ? ` — نمرهٔ جدید: ${v.newGrade}` : ''}.`
      : `اعتراض شما به نمرهٔ درس «${v.course}» رد شد.`,
    `دانشجو: ${v.student}`,
    `پاسخ استاد: ${v.reply}`,
    v.pageUrl ? `برای مشاهدهٔ کارنامه به سامانهٔ آموزشی مراجعه کنید:\n${v.pageUrl}` : '',
  ].filter(Boolean).join('\n');
}
