/**
 * آمار جمعیتی دانشجویان هر «رشته × سال ورودی» در چرخهٔ راهنمایی پایان‌نامه.
 *
 * این ماژول «خالص» است (بدون DB، بدون React) تا هم اکشنِ سرور و هم کامپوننتِ
 * کلاینت از یک تعریفِ واحد استفاده کنند. قرارداد شمارش:
 *
 *   • «فعال»        = دانشجوی در حال تحصیل (`students.status = 'ACTIVE'`)
 *   • «درخواست داده» = دست‌کم یک درخواستِ باز
 *                     (SUBMITTED | SUPERVISOR_APPROVED | CONFIRMED)
 *   • «تعیین استاد»  = درخواستِ قطعی (CONFIRMED) یا استادِ ثبت‌شده در
 *                     پروندهٔ پایان‌نامه (`thesis_progress.supervisorId`)
 *   • «در انتظار»    = درخواست داده ولی هنوز قطعی نشده
 *   • «بدون اقدام»   = فعال و بدونِ هیچ درخواستِ باز
 *
 * نکته: «سال» در این گزارش همیشه **سال ورودی** است (نه سال تحصیلی)؛
 * سال یک شناسه است و هرگز نباید گروه‌بندیِ هزارگان بخورد (۱٬۴۰۳ ≠ ۱۴۰۳).
 */

export type CohortState = 'ASSIGNED' | 'PENDING' | 'NONE';

export const COHORT_STATE_LABELS: Record<CohortState, string> = {
  ASSIGNED: 'دارای استاد راهنما',
  PENDING: 'در انتظار تأیید',
  NONE: 'بدون اقدام',
};

/** وضعیت‌هایی که یک درخواست را «باز» نگه می‌دارند (ظرفیت را هم اشغال می‌کنند). */
export const COHORT_ACTIVE_REQUEST_STATUSES = ['SUBMITTED', 'SUPERVISOR_APPROVED', 'CONFIRMED'] as const;

export interface CohortSummary {
  majorId: number;
  entryYear: number;
  /** کل دانشجویان فعالِ این رشته در این سال ورودی */
  activeCount: number;
  /** دانشجویانی که درخواست راهنمایی داده‌اند (باز) */
  requestedCount: number;
  /** دانشجویانی که استاد راهنمایشان قطعی شده است */
  assignedCount: number;
  /** درخواست داده ولی هنوز قطعی نشده */
  pendingCount: number;
  /** فعال و بدونِ درخواست */
  noActionCount: number;
}

export interface CohortStudent {
  studentId: number;
  studentCode: string;
  studentName: string;
  majorId: number;
  entryYear: number;
  /** وضعیت آخرین درخواستِ دانشجو (null = هیچ درخواستی ثبت نشده) */
  requestStatus: string | null;
  /** نام استادِ راهنما (قطعی‌شده یا درخواست‌شده) */
  supervisorName: string | null;
  state: CohortState;
}

/**
 * طبقه‌بندی وضعیتِ یک دانشجو در چرخهٔ راهنمایی.
 * اولویت: استادِ قطعی > درخواستِ در جریان > بدون اقدام.
 */
export function cohortState(input: {
  activeRequestCount?: number | null;
  confirmedRequestCount?: number | null;
  hasAssignedSupervisor?: boolean | null;
}): CohortState {
  const confirmed = Number(input.confirmedRequestCount ?? 0) > 0;
  if (confirmed || input.hasAssignedSupervisor === true) return 'ASSIGNED';
  if (Number(input.activeRequestCount ?? 0) > 0) return 'PENDING';
  return 'NONE';
}

/** جمعِ ستون‌های یک خلاصهٔ cohort (برای فوترِ جدول). */
export function sumCohort(rows: readonly CohortSummary[]): {
  activeCount: number;
  requestedCount: number;
  assignedCount: number;
  pendingCount: number;
  noActionCount: number;
} {
  return rows.reduce(
    (acc, r) => ({
      activeCount: acc.activeCount + r.activeCount,
      requestedCount: acc.requestedCount + r.requestedCount,
      assignedCount: acc.assignedCount + r.assignedCount,
      pendingCount: acc.pendingCount + r.pendingCount,
      noActionCount: acc.noActionCount + r.noActionCount,
    }),
    { activeCount: 0, requestedCount: 0, assignedCount: 0, pendingCount: 0, noActionCount: 0 },
  );
}

/**
 * مشتقِ دو شمارندهٔ باقی‌مانده از دو شمارندهٔ پایه.
 * (درخواست‌داده − تعیین‌شده = در انتظار؛ فعال − درخواست‌داده = بدون اقدام)
 */
export function buildCohortSummary(rows: readonly {
  majorId: number;
  entryYear: number;
  activeCount: number;
  requestedCount: number;
  assignedCount: number;
}[]): CohortSummary[] {
  const map = new Map<string, CohortSummary>();
  for (const r of rows) {
    const key = `${r.majorId}:${r.entryYear}`;
    const cur = map.get(key) ?? {
      majorId: r.majorId,
      entryYear: r.entryYear,
      activeCount: 0,
      requestedCount: 0,
      assignedCount: 0,
      pendingCount: 0,
      noActionCount: 0,
    };
    cur.activeCount += Number(r.activeCount) || 0;
    cur.requestedCount += Number(r.requestedCount) || 0;
    cur.assignedCount += Number(r.assignedCount) || 0;
    map.set(key, cur);
  }
  return Array.from(map.values())
    .map((s) => ({
      ...s,
      pendingCount: Math.max(0, s.requestedCount - s.assignedCount),
      noActionCount: Math.max(0, s.activeCount - s.requestedCount),
    }))
    .sort((a, b) => b.entryYear - a.entryYear || a.majorId - b.majorId);
}

/** درصد پوشش راهنمایی (استادِ قطعی ÷ کل فعال) — عدد صحیح ۰..۱۰۰ */
export function coveragePercent(s: Pick<CohortSummary, 'activeCount' | 'assignedCount'>): number {
  if (!s.activeCount) return 0;
  return Math.round((s.assignedCount / s.activeCount) * 100);
}

/**
 * قالبِ سال — بدون جداکنندهٔ هزارگان.
 * ریشهٔ باگِ «سال ورودی مثلِ مبلغ دیده می‌شود»: `toLocaleString('fa-IR')`
 * عددِ ۱۴۰۵ را «۱٬۴۰۵» می‌نوشت. سال شناسه است، نه کمیت.
 */
export function formatYearFa(year: number | null | undefined): string {
  if (year === null || year === undefined || year === ('' as unknown as number)) return '—';
  const n = Number(year);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('fa-IR', { useGrouping: false });
}

/** بازهٔ سالِ تحصیلی «۱۴۰۵-۱۴۰۶» (برای حالتِ مبنای سالِ تحصیلی) */
export function formatAcademicRangeFa(year: number | null | undefined): string {
  if (year === null || year === undefined || year === ('' as unknown as number)) return '—';
  const n = Number(year);
  if (!Number.isFinite(n)) return '—';
  return `${formatYearFa(n)}-${formatYearFa(n + 1)}`;
}
