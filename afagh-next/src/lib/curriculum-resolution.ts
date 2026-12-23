// ════════════════════════════════════════════════════════════════════════════
// فاز ۱ — Resolution نسخهٔ برنامهٔ درسی (Pure — بدون DB)
// ────────────────────────────────────────────────────────────────────────────
// مسئولیت: از میان نسخه‌های یک رشته/مقطع/گرایش، «نسخهٔ قابل اعمال» برای یک
// دانشجوی مشخص (بر اساس سال ورود) را تعیین کند.
//
// قانون (بخش ۹ سند طراحی):
//   ۱) فقط وضعیت‌های PUBLISHED و ARCHIVED نامزد هستند (DRAFT/REVIEW/APPROVED هرگز).
//   ۲) رشته و مقطع باید دقیقاً یکسان باشند.
//   ۳) تطبیق گرایش: اول نسخهٔ دقیقِ همان گرایش؛ اگر نبود، نسخهٔ گرایش‌آزاد (trackId=NULL).
//   ۴) پنجرهٔ ورودی: entryYearFrom ≤ سال ورود دانشجو ≤ (entryYearTo ?? ∞)
//   ۵) ترتیب برتری (رتبه‌بندی): وضعیت فعال < آرشیو ← نسخهٔ جدیدتر (base و revision) ←
//      از لحاظ «نزدیکی به سال ورود» و در نهایت id (قطعی و قابل پیش‌بینی).
//      نمونه: 1404-R1 جایگزین 1404 می‌شود (revision جدیدتر)، و PUBLISHED بر ARCHIVED مقدم است.
//
// خروجی همیشه شامل reason و candidates است — برای Audit و خطا‌های صریح لایهٔ Actions.
// ════════════════════════════════════════════════════════════════════════════

import {
  compareVersionCodes,
  type CurriculumVersion,
  type CurriculumVersionStatus,
} from './curriculum-types';

/**
 * حداقل شکل ساختاریِ یک نسخه برای Resolution — عمداً حداقلی تا ردیف‌های
 * Drizzle (numeric→string و timestamp→Date) بدون cast اضافی پذیرفته شوند.
 * CurriculumVersion (فاز ۱) از نظر ساختاری با این سازگار است.
 */
export interface ResolvableVersion {
  id: number;
  majorId: number;
  degreeLevelId: number;
  trackId: number | null;
  versionCode: string;
  status: string;
  entryYearFrom: number;
  entryYearTo: number | null;
  entryTermId: number | null; // نیمسال ورودِ مربوط به نسخه (۱=مهر، ۲=بهمن، ۳=تابستان)
  /**
   * نوع کاتالوگ: 'NORMAL' | 'COMPENSATORY'.
   * undefined/NULL = NORMAL (سازگاری با ردیف‌های پیش از مهاجرت ۰۱۳۷ و با
   * کوئری‌هایی که این ستون را select نمی‌کنند).
   */
  catalogKind?: string | null;
  /** TERM_MAPPED | COURSE_LIST — پیش‌فرض TERM_MAPPED برای ردیف‌های قدیمی */
  planningMode?: string | null;
}

/** وضعیت‌هایی که در Resolution لحاظ می‌شوند */
export const RESOLUTION_STATUSES: readonly CurriculumVersionStatus[] = ['PUBLISHED', 'ARCHIVED'];

/** ترتیب برتری وضعیت در رتبه‌بندی (کمتر = مقدم‌تر) */
const STATUS_RANK: Record<CurriculumVersionStatus, number> = {
  PUBLISHED: 0,
  ARCHIVED: 1,
  APPROVED: 2,
  REVIEW: 3,
  DRAFT: 4,
};

export interface CurriculumResolutionContext {
  majorId: number;
  degreeLevelId: number;
  /** NULL = گرایش آزاد (فقط نسخه‌های trackId=NULL در نظر گرفته می‌شوند) */
  trackId: number | null;
  /** سال ورود دانشجو (entryYear در students) */
  entryYear: number;
  /** نیمسال ورود دانشجو (entryTerm در students: ۱=مهر، ۲=بهمن، ۳=تابستان) */
  entryTerm: number | null;
  /**
   * نوع کاتالوگِ خواسته‌شده — پیش‌فرض 'NORMAL'.
   * دانشجوی دارای واحد جبرانی، علاوه بر کاتالوگ عادی، کاتالوگ جبرانی هم
   * می‌گیرد؛ این دو نسخهٔ مستقل‌اند و نباید با هم قاطی شوند.
   */
  catalogKind?: 'NORMAL' | 'COMPENSATORY';
}

export type ResolutionReason =
  | 'RESOLVED'
  | 'NO_VERSIONS'          // هیچ نسخه‌ای برای کل سیستم ثبت نشده
  | 'NO_ACTIVE_STATUS'     // نسخه‌ها هست، ولی هیچ‌کدام PUBLISHED/ARCHIVED نیستند
  | 'NO_MAJOR_OR_DEGREE'   // هیچ نسخه‌ای برای این رشته/مقطع نیست
  | 'NO_ENTRY_WINDOW'      // نسخه هست ولی سال ورود خارج از پنجرهٔ همه است
  | 'NO_TRACK'             // نسخهٔ گرایش−آزاد یا همان گرایش وجود ندارد
  | 'NO_COMPENSATORY_CATALOG'; // کاتالوگ عادی هست، ولی نسخهٔ جبرانیِ جدا ثبت نشده

export interface ResolutionOutcome {
  version: ResolvableVersion | null;
  reason: ResolutionReason;
  /** شناسهٔ نسخه‌هایی که وارد مرحلهٔ رتبه‌بندی شدند (برای Audit) */
  candidates: number[];
}

/** رتبه‌بندی دو نسخه: خروجی منفی یعنی a مقدم است (برای sort صعودی) */
export function rankVersions(a: ResolvableVersion, b: ResolvableVersion): number {
  // ۱) وضعیت: PUBLISHED اول
  const st = STATUS_RANK[a.status as CurriculumVersionStatus] - STATUS_RANK[b.status as CurriculumVersionStatus];
  if (st !== 0) return st;
  // ۲) نسخهٔ جدیدتر (base سپس revision): مثلاً 1404-R1 مقدم بر 1404
  const vc = compareVersionCodes(b.versionCode, a.versionCode);
  if (vc !== 0) return vc;
  // ۳) پنجرهٔ شروعِ نزدیک‌تر به ورود دانشجو (مقدم = شروع دیرتر)
  if (a.entryYearFrom !== b.entryYearFrom) return b.entryYearFrom - a.entryYearFrom;
  // ۴) قطعیت نهایی
  return b.id - a.id;
}

/**
 * تعیین نسخهٔ قابل اعمال برای یک دانشجو.
 * `versions` می‌تواند خروجی یک کوئری سادهٔ `SELECT * FROM curriculum_versions WHERE major_id=…`
 * باشد — فیلترینگ کامل (وضعیت/مقطع/گرایش/پنجره) همین‌جا به‌صورت Pure انجام می‌شود
 * تا منطق «قانون» در CI تست شود، نه در کوئری SQL پیچیده.
 */
export function resolveApplicableCurriculum(
  versions: ResolvableVersion[],
  ctx: CurriculumResolutionContext
): ResolutionOutcome {
  if (!versions || versions.length === 0) {
    return { version: null, reason: 'NO_VERSIONS', candidates: [] };
  }

  // فیلتر ۱ — وضعیت
  const byStatus = versions.filter((v) => RESOLUTION_STATUSES.includes(v.status as CurriculumVersionStatus));
  if (byStatus.length === 0) {
    return { version: null, reason: 'NO_ACTIVE_STATUS', candidates: [] };
  }

  // فیلتر ۲ — رشته و مقطع
  const byMajor = byStatus.filter(
    (v) => v.majorId === ctx.majorId && v.degreeLevelId === ctx.degreeLevelId
  );
  if (byMajor.length === 0) {
    return { version: null, reason: 'NO_MAJOR_OR_DEGREE', candidates: [] };
  }

  // فیلتر ۳ — نوع کاتالوگ (عادی / جبرانی)
  // ⚠ بدون این فیلتر، کاتالوگ جبرانی می‌توانست جای کاتالوگ عادی بنشیند و
  //   دانشجوی عادی درس‌های جبرانیِ دیگران را در چارت ببیند.
  const wantKind = ctx.catalogKind ?? 'NORMAL';
  const byKind = byMajor.filter((v) => (v.catalogKind ?? 'NORMAL') === wantKind);
  if (byKind.length === 0) {
    return {
      version: null,
      reason: wantKind === 'COMPENSATORY' ? 'NO_COMPENSATORY_CATALOG' : 'NO_MAJOR_OR_DEGREE',
      candidates: [],
    };
  }

  // فیلتر ۴ — گرایش: دقیق ترجیح دارد؛ اگر نبود، گرایش‌آزاد (NULL)
  const exactTrack = byKind.filter((v) => v.trackId === ctx.trackId);
  const genericTrack = byKind.filter((v) => v.trackId == null);
  const byTrack = exactTrack.length > 0 ? exactTrack : genericTrack;
  if (byTrack.length === 0) {
    return { version: null, reason: 'NO_TRACK', candidates: [] };
  }

  // فیلتر ۵ — پنجرهٔ سال ورود
  const inWindow = byTrack.filter(
    (v) => v.entryYearFrom <= ctx.entryYear && (v.entryYearTo == null || v.entryYearTo >= ctx.entryYear)
  );
  if (inWindow.length === 0) {
    return { version: null, reason: 'NO_ENTRY_WINDOW', candidates: [] };
  }

  // فیلتر ۶ — نیمسال ورود: نسخه MUST برای همین نیمسال باشد (مگر entryTermId=NULL که برای همه است)
  const byTerm = inWindow.filter((v) => v.entryTermId == null || v.entryTermId === ctx.entryTerm);
  if (byTerm.length === 0) {
    return { version: null, reason: 'NO_ENTRY_WINDOW', candidates: [] };
  }

  // فیلتر ۷ — رتبه‌بندی قطعی (روی همان مجموعهٔ فیلترشدهٔ نیمسال، نه onWindow)
  const sorted = [...byTerm].sort(rankVersions);
  const best = sorted[0];
  if (!best) {
    // غیرممکن است (inWindow خالی نیست)، ولی برای قطعیت نوع‌ها:
    return { version: null, reason: 'NO_ENTRY_WINDOW', candidates: [] };
  }
  return {
    version: best,
    reason: 'RESOLVED',
    candidates: sorted.map((v) => v.id),
  };
}

/** آیا نسخه‌ای که «آرشیو» است هنوز می‌تواند برای دانشجویان قدیمی سرویس بدهد؟ */
export function isApplicableForStudent(v: ResolvableVersion, entryYear: number): boolean {
  return (
    RESOLUTION_STATUSES.includes(v.status as CurriculumVersionStatus) &&
    v.entryYearFrom <= entryYear &&
    (v.entryYearTo == null || v.entryYearTo >= entryYear)
  );
}

// ─────────────────────────── انتخاب قواعد مؤثر ───────────────────────────

/**
 * قواعدِ قابل اعمال برای یک دانشجو:
 *  - سراسری (syllabusId = NULL) همیشه مؤثرند
 *  - مقیّد به نسخه، فقط اگر همان «نسخهٔ حل‌شده» دانشجو باشند (تصمیم فاز ۵)
 *    — یعنی قاعدهٔ نسخهٔ DRAFT/REVIEW یا نسخهٔ غیرقابل اعمال هرگز به انتخاب
 *      واحدِ دانشجو نشت نمی‌کند (رفع شکاف «قاعدهٔ پیش‌نویس اعمال می‌شد»).
 */
export function selectEffectiveRules<T extends { syllabusId: number | null; ruleType: string }>(
  rules: T[],
  resolvedVersionId: number | null,
  ruleTypes: string[]
): { global: T[]; scoped: T[] } {
  return {
    global: rules.filter((r) => r.syllabusId == null && ruleTypes.includes(r.ruleType)),
    // ⚠ مقایسه با != null ضروری است: اگر نسخه‌ای حل نشد (resolvedVersionId = null)،
    // قواعد سراسری (syllabusId = null) نباید در scoped بیفتند (null === null دام است).
    scoped: rules.filter((r) => r.syllabusId != null && r.syllabusId === resolvedVersionId && ruleTypes.includes(r.ruleType)),
  };
}
