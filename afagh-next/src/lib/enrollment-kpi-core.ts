/**
 * ══════════════════════════════════════════════════════════════════════
 *  هستهٔ خالصِ گزارش «KPI آمار ثبت‌نام ترم» (بدون DB / Next)
 * ══════════════════════════════════════════════════════════════════════
 *  صفحهٔ `src/app/admin/reports/enrollment-kpi/page.tsx` ردیف‌های خام
 *  ثبت‌نام را از دیتابیس (محدود به دانشگاه فعال و ترم انتخابی) می‌گیرد و
 *  فیلتر، خلاصهٔ شاخص‌ها و جدول تفکیکی را همین ماژول می‌سازد. این ماژول
 *  هیچ وابستگی‌ای به دیتابیس/Next ندارد تا مستقیم در `npm test` آزموده شود.
 *
 *  🔒 مرز امنیتیِ دانشگاه عمداً اینجا نیست: صفحه پیش از هر کوئری با
 *  `getCurrentUniversity` + `isRealUniversityId` دامنه را قفل می‌کند و همهٔ
 *  کوئری‌ها شرط `universityId = دانشگاه فعال` دارند. این ماژول فقط روی
 *  ردیف‌هایی کار می‌کند که از قبل scoped شده‌اند.
 */

/** واژگان وضعیت ثبت‌نام (هم‌سو با enrollment-count.ts / IntegrityClient) */
export const ENROLLMENT_STATUSES = [
  'REGISTERED',
  'FINALIZED',
  'PENDING_COUNCIL',
  'WAITLISTED',
  'DROPPED',
] as const;

export type EnrollmentStatus = (typeof ENROLLMENT_STATUSES)[number];

/** برچسب فارسی وضعیت ثبت‌نام — یک نقطهٔ حقیقت برای این گزارش */
export const ENROLLMENT_STATUS_FA: Record<string, string> = {
  REGISTERED: 'ثبت‌شده',
  FINALIZED: 'نهایی‌شده',
  PENDING_COUNCIL: 'در انتظار شورا',
  WAITLISTED: 'لیست انتظار',
  DROPPED: 'حذف‌شده',
};

/** گزینه‌های کشویی فیلتر وضعیت (ترتیب نمایش) */
export const ENROLLMENT_STATUS_OPTIONS: { value: EnrollmentStatus; label: string }[] =
  ENROLLMENT_STATUSES.map((value) => ({ value, label: ENROLLMENT_STATUS_FA[value] }));

export function enrollmentStatusFa(status: string | null | undefined): string {
  const s = normalizeStatus(status);
  if (!s) return 'نامشخص';
  return ENROLLMENT_STATUS_FA[s] ?? s;
}

const normalizeStatus = (status: unknown): string =>
  String(status ?? '').trim().toUpperCase();

/** یک ردیف ثبت‌نام (پس از JOIN با ارائه/ترم/دانشجو/رشته/دانشکده/مقطع) */
export interface EnrollmentKpiRow {
  enrollmentId: number;
  studentId: number;
  offeringId: number;
  termId: number;
  termCode: string;
  termTitle?: string | null;
  facultyId: number | null;
  facultyName: string | null;
  majorId: number | null;
  majorName: string | null;
  degreeLevelId: number | null;
  degreeTitle: string | null;
  status: string;
  /** واحد درسِ ارائه (course.units) — ممکن است برای ردیف‌های کهنه null باشد */
  units: number | null;
}

export interface EnrollmentKpiFilters {
  /** null = همهٔ ترم‌ها (فیلتر ترم اعمال نمی‌شود) */
  termId: number | null;
  facultyId: number | null;
  majorId: number | null;
  degreeLevelId: number | null;
  /** کد وضعیت (حروف بزرگ) یا null = همهٔ وضعیت‌ها */
  status: string | null;
}

export const EMPTY_ENROLLMENT_KPI_FILTERS: EnrollmentKpiFilters = Object.freeze({
  termId: null,
  facultyId: null,
  majorId: null,
  degreeLevelId: null,
  status: null,
});

const firstValue = (v: unknown): string => {
  const x = Array.isArray(v) ? v[0] : v;
  return x == null ? '' : String(x).trim();
};

const parsePositiveInt = (v: unknown): number | null => {
  const s = firstValue(v);
  if (!/^\d{1,9}$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

/**
 * پارس فیلترهای گزارش از پارامترهای URL.
 * مقدار نامعتبر (منفی/صفر/غیرعددی) ⇒ «بدون فیلتر» (نه خطا)؛ برای وضعیت فقط
 * کدهای لاتینِ بزرگ با خط زیر پذیرفته می‌شوند (جلوگیری از مقادیر دلبخواهی).
 */
export function parseEnrollmentKpiFilters(
  input: Record<string, unknown> | null | undefined,
): EnrollmentKpiFilters {
  const sp = input ?? {};
  const statusRaw = firstValue(sp.status).toUpperCase();
  const status = /^[A-Z][A-Z_]{1,29}$/.test(statusRaw) ? statusRaw : null;
  return {
    termId: parsePositiveInt(sp.term),
    facultyId: parsePositiveInt(sp.faculty),
    majorId: parsePositiveInt(sp.major),
    degreeLevelId: parsePositiveInt(sp.degree),
    status,
  };
}

const sameId = (rowId: number | null | undefined, filterId: number | null): boolean => {
  if (filterId == null) return true;
  return rowId != null && Number(rowId) === filterId;
};

export function matchesEnrollmentKpiFilters(
  row: EnrollmentKpiRow,
  filters: EnrollmentKpiFilters,
): boolean {
  if (filters.termId != null && Number(row.termId) !== filters.termId) return false;
  if (!sameId(row.facultyId, filters.facultyId)) return false;
  if (!sameId(row.majorId, filters.majorId)) return false;
  if (!sameId(row.degreeLevelId, filters.degreeLevelId)) return false;
  if (filters.status != null && normalizeStatus(row.status) !== filters.status) return false;
  return true;
}

export function filterEnrollmentKpiRows(
  rows: EnrollmentKpiRow[],
  filters: EnrollmentKpiFilters,
): EnrollmentKpiRow[] {
  if (!rows.length) return [];
  return rows.filter((r) => matchesEnrollmentKpiFilters(r, filters));
}

const unitOf = (units: number | null | undefined): number => {
  const n = Number(units);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

const round2 = (n: number): number => Math.round(n * 100) / 100;

export interface EnrollmentKpiSummary {
  /** تعداد کل ردیف‌های ثبت‌نام (همهٔ وضعیت‌ها) */
  total: number;
  registered: number;
  finalized: number;
  pendingCouncil: number;
  waitlisted: number;
  dropped: number;
  /** هر وضعیت ناشناختهٔ دیگر */
  other: number;
  /** ثبت‌نام قطعیِ صندلی‌گیر = REGISTERED + FINALIZED */
  activeSeats: number;
  /** دانشجویان یکتا در ردیف‌های فیلترشده (همهٔ وضعیت‌ها) */
  uniqueStudents: number;
  /** ارائه‌های یکتا (کلاس/گروه) در ردیف‌های فیلترشده */
  uniqueOfferings: number;
  /** مجموع واحد ثبت‌نام‌های غیرحذف‌شده (status <> DROPPED) */
  totalUnits: number;
}

export function summarizeEnrollmentKpi(rows: EnrollmentKpiRow[]): EnrollmentKpiSummary {
  const summary: EnrollmentKpiSummary = {
    total: 0,
    registered: 0,
    finalized: 0,
    pendingCouncil: 0,
    waitlisted: 0,
    dropped: 0,
    other: 0,
    activeSeats: 0,
    uniqueStudents: 0,
    uniqueOfferings: 0,
    totalUnits: 0,
  };
  const studentIds = new Set<number>();
  const offeringIds = new Set<number>();
  let units = 0;

  for (const row of rows) {
    const status = normalizeStatus(row.status);
    summary.total++;
    if (status === 'REGISTERED') summary.registered++;
    else if (status === 'FINALIZED') summary.finalized++;
    else if (status === 'PENDING_COUNCIL') summary.pendingCouncil++;
    else if (status === 'WAITLISTED') summary.waitlisted++;
    else if (status === 'DROPPED') summary.dropped++;
    else summary.other++;

    if (row.studentId != null && Number.isFinite(Number(row.studentId))) {
      studentIds.add(Number(row.studentId));
    }
    if (row.offeringId != null && Number.isFinite(Number(row.offeringId))) {
      offeringIds.add(Number(row.offeringId));
    }
    if (status !== 'DROPPED') units += unitOf(row.units);
  }

  summary.activeSeats = summary.registered + summary.finalized;
  summary.uniqueStudents = studentIds.size;
  summary.uniqueOfferings = offeringIds.size;
  summary.totalUnits = round2(units);
  return summary;
}

/** یک ردیف جدول تفکیکی (گروه: دانشکده × رشته × مقطع) */
export interface EnrollmentKpiTableRow {
  key: string;
  facultyId: number | null;
  facultyName: string;
  majorId: number | null;
  majorName: string;
  degreeLevelId: number | null;
  degreeTitle: string;
  total: number;
  registered: number;
  finalized: number;
  pendingCouncil: number;
  waitlisted: number;
  dropped: number;
  other: number;
  activeSeats: number;
  students: number;
  offerings: number;
  units: number;
}

const labelOf = (name: string | null | undefined, fallback: string): string => {
  const s = String(name ?? '').trim();
  return s || fallback;
};

/**
 * جدول تفکیکی: هر گروه (دانشکده، رشته، مقطع) یک ردیف با شمارش هر وضعیت،
 * تعداد دانشجوی یکتا، ارائه‌های یکتا و مجموع واحد غیرحذف‌شده.
 * مرتب‌سازی: بیشترین کل ثبت‌نام اول، سپس نام‌ها (فارسی).
 */
export function groupEnrollmentKpiRows(rows: EnrollmentKpiRow[]): EnrollmentKpiTableRow[] {
  type Acc = EnrollmentKpiTableRow & { _students: Set<number>; _offerings: Set<number> };
  const groups = new Map<string, Acc>();

  for (const row of rows) {
    const facultyId = row.facultyId == null ? null : Number(row.facultyId);
    const majorId = row.majorId == null ? null : Number(row.majorId);
    const degreeLevelId = row.degreeLevelId == null ? null : Number(row.degreeLevelId);
    const key = `${facultyId ?? 'n'}:${majorId ?? 'n'}:${degreeLevelId ?? 'n'}`;

    let g = groups.get(key);
    if (!g) {
      g = {
        key,
        facultyId,
        facultyName: labelOf(row.facultyName, 'بدون دانشکده'),
        majorId,
        majorName: labelOf(row.majorName, 'بدون رشته'),
        degreeLevelId,
        degreeTitle: labelOf(row.degreeTitle, 'بدون مقطع'),
        total: 0,
        registered: 0,
        finalized: 0,
        pendingCouncil: 0,
        waitlisted: 0,
        dropped: 0,
        other: 0,
        activeSeats: 0,
        students: 0,
        offerings: 0,
        units: 0,
        _students: new Set<number>(),
        _offerings: new Set<number>(),
      };
      groups.set(key, g);
    }

    const status = normalizeStatus(row.status);
    g.total++;
    if (status === 'REGISTERED') g.registered++;
    else if (status === 'FINALIZED') g.finalized++;
    else if (status === 'PENDING_COUNCIL') g.pendingCouncil++;
    else if (status === 'WAITLISTED') g.waitlisted++;
    else if (status === 'DROPPED') g.dropped++;
    else g.other++;

    if (row.studentId != null && Number.isFinite(Number(row.studentId))) {
      g._students.add(Number(row.studentId));
    }
    if (row.offeringId != null && Number.isFinite(Number(row.offeringId))) {
      g._offerings.add(Number(row.offeringId));
    }
    if (status !== 'DROPPED') g.units += unitOf(row.units);
  }

  return [...groups.values()]
    .map((g) => {
      const { _students, _offerings, ...rest } = g;
      return {
        ...rest,
        activeSeats: rest.registered + rest.finalized,
        students: _students.size,
        offerings: _offerings.size,
        units: round2(rest.units),
      };
    })
    .sort(
      (a, b) =>
        b.total - a.total ||
        a.facultyName.localeCompare(b.facultyName, 'fa') ||
        a.majorName.localeCompare(b.majorName, 'fa') ||
        a.degreeTitle.localeCompare(b.degreeTitle, 'fa') ||
        a.key.localeCompare(b.key, 'en'),
    );
}

/** خلاصهٔ شمارش به تفکیک وضعیت (فقط وضعیت‌های موجود، با ترتیب ثابت) */
export function enrollmentStatusBreakdown(
  rows: EnrollmentKpiRow[],
): { status: string; label: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const status = normalizeStatus(row.status) || 'UNKNOWN';
    counts.set(status, (counts.get(status) ?? 0) + 1);
  }
  const ordered: string[] = [];
  for (const st of ENROLLMENT_STATUSES) {
    if (counts.has(st)) ordered.push(st);
  }
  for (const st of [...counts.keys()].sort()) {
    if (!ordered.includes(st)) ordered.push(st);
  }
  return ordered.map((status) => ({
    status,
    label: enrollmentStatusFa(status),
    count: counts.get(status) ?? 0,
  }));
}

export interface EnrollmentKpiReport {
  summary: EnrollmentKpiSummary;
  table: EnrollmentKpiTableRow[];
  statusBreakdown: { status: string; label: string; count: number }[];
}

/** خروجی کامل گزارش: فیلتر → خلاصه + جدول + تفکیک وضعیت */
export function computeEnrollmentKpi(
  rows: EnrollmentKpiRow[],
  filters: EnrollmentKpiFilters = EMPTY_ENROLLMENT_KPI_FILTERS,
): EnrollmentKpiReport {
  const filtered = filterEnrollmentKpiRows(rows, filters);
  return {
    summary: summarizeEnrollmentKpi(filtered),
    table: groupEnrollmentKpiRows(filtered),
    statusBreakdown: enrollmentStatusBreakdown(filtered),
  };
}
