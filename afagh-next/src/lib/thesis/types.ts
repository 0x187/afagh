/**
 * انواع و ثابت‌های مشترک جریان پایان‌نامه (فاز ۰/۱).
 *
 * این فایل عمداً «خالص» است (بدون server-only) تا هم Server Action و هم
 * کامپوننت‌های کلاینت بتوانند از آن import کنند. هیچ کوئری دیتابیسی اینجا
 * نوشته نمی‌شود؛ منطق ظرفیت در `quota-engine.ts` است.
 */

// ── کلید‌های تنظیمات (هم‌راستا با src/lib/settings.ts) ──
export const THESIS_SETTING_KEYS = {
  quotaEnabled: 'THESIS_QUOTA_ENABLED',
  requestEnabled: 'THESIS_REQUEST_ENABLED',
  quotaYearBasis: 'THESIS_QUOTA_YEAR_BASIS',
  quotaAllowOtherEntryYears: 'THESIS_QUOTA_ALLOW_OTHER_ENTRY_YEARS',
  quotaRequireApproval: 'THESIS_QUOTA_REQUIRE_APPROVAL',
  defaultCapacity: 'THESIS_DEFAULT_SUPERVISOR_CAPACITY',
  decisionSlaDays: 'THESIS_SUPERVISOR_DECISION_SLA_DAYS',
  escalationDays: 'THESIS_SUPERVISOR_ESCALATION_DAYS',
  enrollmentGateMode: 'THESIS_ENROLLMENT_GATE_MODE',
  researchAreasEnabled: 'THESIS_RESEARCH_AREAS_ENABLED',
  requiredDocuments: 'THESIS_REQUIRED_DOCUMENTS',
  /** حق‌الزحمهٔ هر پایان‌نامه (ریال) — مبنای تقسیم بین اعضای تیم راهنمایی. */
  supervisionRemuneration: 'THESIS_SUPERVISION_REMUNERATION_RIALS',
  /** چاپِ کل تیمِ راهنمایی روی کارنامه (پیش‌فرض: فقط استاد راهنمای اول). */
  transcriptTeamPrint: 'THESIS_TRANSCRIPT_PRINT_TEAM',
} as const;

export type EnrollmentGateMode = 'STRICT' | 'WARN' | 'OFF';

export type QuotaYearBasis = 'ACADEMIC_YEAR' | 'STUDENT_ENTRY_YEAR';

// ── وضعیت سهمیه ──
export const QUOTA_STATUSES = ['DRAFT', 'PROPOSED', 'APPROVED', 'REJECTED', 'SUSPENDED'] as const;
export type QuotaStatus = (typeof QUOTA_STATUSES)[number];

export const QUOTA_STATUS_LABELS: Record<QuotaStatus, string> = {
  DRAFT: 'پیش‌نویس',
  PROPOSED: 'در انتظار تأیید معاون آموزش',
  APPROVED: 'تأییدشده',
  REJECTED: 'ردشده',
  SUSPENDED: 'تعلیق‌شده',
};

// ── وضعیت درخواست/رزرو ──
export const REQUEST_STATUSES = [
  'SUBMITTED',
  'SUPERVISOR_APPROVED',
  'SUPERVISOR_REJECTED',
  'CONFIRMED',
  'RETURNED',
  'CANCELLED',
  'EXPIRED',
  'SUPERSEDED',
] as const;
export type SupervisionRequestStatus = (typeof REQUEST_STATUSES)[number];

export const REQUEST_STATUS_LABELS: Record<SupervisionRequestStatus, string> = {
  SUBMITTED: 'در انتظار پاسخ استاد',
  SUPERVISOR_APPROVED: 'تأیید استاد — در انتظار نهایی‌سازی',
  SUPERVISOR_REJECTED: 'ردشده توسط استاد',
  CONFIRMED: 'قطعی‌شده',
  RETURNED: 'ارجاع‌شده به دانشجو جهت اصلاح',
  CANCELLED: 'لغوشده توسط دانشجو',
  EXPIRED: 'منقضی‌شده',
  SUPERSEDED: 'جایگزین‌شده با درخواست جدید',
};

/** وضعیت‌هایی که یک رزرو را «فعال» و ظرفیت را «اشغال‌شده» نگه می‌دارند. */
export const ACTIVE_REQUEST_STATUSES: SupervisionRequestStatus[] = [
  'SUBMITTED',
  'SUPERVISOR_APPROVED',
  'CONFIRMED',
];

export function isActiveRequestStatus(status: string | null | undefined): boolean {
  return !!status && (ACTIVE_REQUEST_STATUSES as string[]).includes(status);
}

// ── نقش اعضای راهنمایی ──
export const SUPERVISION_MEMBER_ROLES = [
  'SUPERVISOR',
  'CO_SUPERVISOR',
  'ADVISOR_1',
  'ADVISOR_2',
] as const;
export type SupervisionMemberRole = (typeof SUPERVISION_MEMBER_ROLES)[number];

export const SUPERVISION_MEMBER_ROLE_LABELS: Record<SupervisionMemberRole, string> = {
  SUPERVISOR: 'استاد راهنمای اول',
  CO_SUPERVISOR: 'استاد راهنمای دوم',
  ADVISOR_1: 'استاد مشاور اول',
  ADVISOR_2: 'استاد مشاور دوم',
};

/** نقش‌هایی که درصد مشارکتشان در پرداخت نهایی اثر دارد. */
export const SHARED_PAYMENT_ROLES: SupervisionMemberRole[] = [
  'SUPERVISOR',
  'CO_SUPERVISOR',
  'ADVISOR_1',
  'ADVISOR_2',
];

// ── محاسبهٔ ظرفیت ──
export interface QuotaCapacityLike {
  approvedCapacity: number | null;
  reservedCount: number;
  confirmedCount: number;
  legacyConfirmedCount: number;
}

/**
 * ظرفیت باقی‌ماندهٔ قابل رزرو.
 * اگر سهمیه تأییدنشده باشد (`approvedCapacity == null`) صفر برگردانده می‌شود
 * تا فراخوانی ناخواسته هرگز رزرو نسازد؛ تصمیم «سهمیه تأییدنشده» در لایهٔ
 * اکشن با پیام روشن‌تری گرفته می‌شود.
 */
export function quotaRemaining(q: QuotaCapacityLike): number {
  if (q.approvedCapacity === null || q.approvedCapacity === undefined) return 0;
  return Math.max(0, q.approvedCapacity - q.reservedCount - q.confirmedCount - q.legacyConfirmedCount);
}

/** آیا سهمیه ظرفیت آزاد دارد؟ (برای فیلتر لیست استادان) */
export function quotaHasRoom(q: QuotaCapacityLike): boolean {
  return quotaRemaining(q) > 0;
}

/** جمع مصرف‌شده (رزرو + تأییدشده + قدیمی) — برای نمایش و آشتی‌سازی */
export function quotaUsed(q: QuotaCapacityLike): number {
  return q.reservedCount + q.confirmedCount + q.legacyConfirmedCount;
}

/** آیا سهمیه بیش از سقف مصرف شده است؟ (هشدار دادهٔ قدیمی) */
export function quotaOverflow(q: QuotaCapacityLike): boolean {
  if (q.approvedCapacity === null || q.approvedCapacity === undefined) return false;
  return quotaUsed(q) > q.approvedCapacity;
}

// ── اعتبارسنجی درصد مشارکت ──
export interface ContributionInput {
  role: SupervisionMemberRole;
  percent: number;
}

export const CONTRIBUTION_SUM_TOLERANCE = 0.01;

/**
 * اعتبارسنجی درصدهای مشارکت.
 * - هر درصد بین ۰ و ۱۰۰
 * - اگر هیچ درصدی وارد نشده باشد، معتبر است (حالت «مساوی/پیش‌فرض»)
 * - در غیر این صورت جمع باید ۱۰۰ باشد (با تلورانس ۰٫۰۱)
 */
export function validateContributionPercents(
  items: ContributionInput[],
): { ok: true; normalized: ContributionInput[] } | { ok: false; error: string } {
  if (items.length === 0) return { ok: true, normalized: [] };

  const normalized = items.map((i) => ({
    role: i.role,
    percent: Math.round((Number(i.percent) || 0) * 100) / 100,
  }));

  for (let idx = 0; idx < items.length; idx++) {
    const raw = Number(items[idx].percent);
    if (!Number.isFinite(raw) || raw < 0 || raw > 100) {
      return { ok: false, error: `درصد مشارکت «${SUPERVISION_MEMBER_ROLE_LABELS[items[idx].role]}» باید بین ۰ تا ۱۰۰ باشد.` };
    }
    normalized[idx].percent = Math.round(raw * 100) / 100;
  }

  const anyPositive = normalized.some((i) => i.percent > 0);
  if (!anyPositive) return { ok: true, normalized };

  const sum = normalized.reduce((s, i) => s + i.percent, 0);
  if (Math.abs(sum - 100) > CONTRIBUTION_SUM_TOLERANCE + 1e-9) {
    return { ok: false, error: `جمع درصدهای مشارکت باید ۱۰۰ باشد (جمع فعلی: ${Math.round(sum * 100) / 100}).` };
  }
  return { ok: true, normalized };
}

/**
 * توزیع درصد پیش‌فرض بین اعضا وقتی استاد/کارشناس درصدی وارد نکرده است.
 * راهنمای اول و دوم و مشاوران به‌صورت مساوی؛ باقیماندهٔ رُند به نفر اول.
 */
export function defaultContributionPercents(roles: SupervisionMemberRole[]): ContributionInput[] {
  if (roles.length === 0) return [];
  const base = Math.floor((100 / roles.length) * 100) / 100;
  const out = roles.map((role) => ({ role, percent: base }));
  const remainder = Math.round((100 - base * roles.length) * 100) / 100;
  if (out.length > 0) out[0].percent = Math.round((out[0].percent + remainder) * 100) / 100;
  return out;
}

// ── مدارک الزامی ──
export const THESIS_DOCUMENT_LABELS: Record<string, string> = {
  PROPOSAL: 'پروپوزال',
  SUPPORT_LETTER: 'نامهٔ حمایت سازمانی',
  IP_ASSIGNMENT: 'فرم واگذاری حقوق',
  SIMILARITY: 'گزارش همانندجویی',
  FINAL_THESIS: 'فایل نهایی پایان‌نامه',
};

/** تبدیل مقدار تنظیمات «PROPOSAL,SUPPORT_LETTER» به آرایهٔ کد‌های شناخته‌شده */
export function parseRequiredDocumentCodes(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  return raw
    .split(/[,\u060C\s]+/)
    .map((s) => s.trim().toUpperCase())
    .filter((s) => !!s && !!THESIS_DOCUMENT_LABELS[s])
    .filter((s) => {
      if (seen.has(s)) return false;
      seen.add(s);
      return true;
    });
}

// ── سال تحصیلی ──
/**
 * سال تحصیلی از «ترم جاری» گرفته می‌شود (نه از تاریخ میلادی سرور) تا با
 * تقویم شمسی و ترم فعال سامانه هم‌راستا باشد. این تابع فقط برای نمایش است.
 */
export function formatAcademicYear(year: number): string {
  return `${year}-${year + 1}`;
}
