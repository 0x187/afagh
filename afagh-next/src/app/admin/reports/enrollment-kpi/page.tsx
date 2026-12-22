import Link from 'next/link';
import { sql } from 'drizzle-orm';
import { db } from '@/db';
import { requireRole } from '@/lib/auth';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';
import {
  computeEnrollmentKpi,
  ENROLLMENT_STATUS_OPTIONS,
  parseEnrollmentKpiFilters,
  type EnrollmentKpiFilters,
  type EnrollmentKpiRow,
} from '@/lib/enrollment-kpi-core';

export const dynamic = 'force-dynamic';

/**
 * «KPI آمار ثبت‌نام ترم» — گزارش خلاصه + جدول تفکیکی ثبت‌نام‌ها.
 *
 * فیلترهای کلیدی: ترم، دانشکده، رشته، مقطع، وضعیت.
 * خروجی: کارت‌های شاخص (کل، ثبت‌نام قطعی، در انتظار شورا، لیست انتظار،
 * حذف‌شده، دانشجوی یکتا، ارائه، مجموع واحد) + جدول به تفکیک
 * دانشکده × رشته × مقطع با ستون‌های وضعیت.
 *
 * 🔒 دامنه (fail-closed): اگر دانشگاه فعال «واقعی» نباشد (DENY_UNI = 0 یا
 * نامشخص) هیچ کوئری‌ای اجرا نمی‌شود. همهٔ کوئری‌ها (گزینه‌های فیلتر و
 * ردیف‌های ثبت‌نام) به `universityId` دانشگاه فعال مقیدند؛ ردیف‌های قدیمیِ
 * بدون دانشگاه فقط وقتی می‌آیند که ترم/ارائه/ثبت‌نام متعلق به همین دانشگاه
 * باشند.
 *
 * محاسبهٔ فیلتر/خلاصه/جدول در `src/lib/enrollment-kpi-core.ts` است (خالص و
 * تست‌شده در `tests/enrollment-kpi.test.ts`).
 */

/** سقف سخت ردیف‌های خام برای محافظت از حافظه (در صورت رسیدن، هشدار نشان داده می‌شود) */
const MAX_ROWS = 100_000;

const fa = (n: number | null | undefined): string =>
  n == null || !Number.isFinite(Number(n)) ? '—' : Number(n).toLocaleString('fa-IR');

const faUnit = (n: number | null | undefined): string => {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  return Number(n).toLocaleString('fa-IR', { maximumFractionDigits: 2 });
};

type SearchParams = Record<string, string | string[] | undefined>;

type TermOption = { id: number; termCode: string; title: string | null; isCurrent: number };
type FacultyOption = { id: number; name: string };
type MajorOption = { id: number; name: string; facultyId: number | null; degreeLevelId: number | null };
type DegreeOption = { id: number; title: string };

type RawRow = {
  enrollmentId: number | string;
  studentId: number | string;
  offeringId: number | string;
  termId: number | string;
  termCode: string | null;
  termTitle: string | null;
  facultyId: number | string | null;
  facultyName: string | null;
  majorId: number | string | null;
  majorName: string | null;
  degreeLevelId: number | string | null;
  degreeTitle: string | null;
  status: string | null;
  units: number | string | null;
};

const numOf = (v: unknown): number => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};
const idOf = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};

export default async function EnrollmentKpiPage({
  searchParams,
}: {
  searchParams?: Promise<SearchParams>;
}) {
  await requireRole(['ADMIN', 'EDU_EXPERT']);

  const university = await getCurrentUniversity().catch(() => null);

  // ── fail-closed: بدون دانشگاهِ واقعی هیچ کوئری‌ای اجرا نمی‌شود ──
  if (!university || !isRealUniversityId(university.id)) {
    return (
      <div dir="rtl" className="min-h-[60vh] flex items-center justify-center p-6">
        <div className="bg-white rounded-2xl shadow-sm border border-rose-200 p-6 max-w-md text-center space-y-2">
          <div className="text-2xl"><span aria-hidden="true">🔒</span></div>
          <h2 className="font-extrabold text-slate-900">دانشگاه فعال مشخص نیست</h2>
          <p className="text-xs text-slate-600 font-bold leading-relaxed">
            برای دیدن آمار ثبت‌نام ترم باید یک دانشگاه فعالِ مجاز انتخاب شود.
            اگر چند دانشگاه دارید، از سوییچرِ سربرگ دانشگاه را انتخاب کنید.
          </p>
          <Link
            prefetch={false}
            href="/admin/reports"
            className="inline-block mt-1 text-2xs font-extrabold text-indigo-800 hover:underline"
          >
            بازگشت به مرکز گزارش‌ها
          </Link>
        </div>
      </div>
    );
  }

  const universityId = university.id;
  const sp = (await (searchParams ?? Promise.resolve<SearchParams>({}))) ?? {};

  // ── گزینه‌های فیلتر — همه مقید به دانشگاه فعال ──
  const [termRes, facultyRes, majorRes, degreeRes] = await Promise.all([
    db.execute<TermOption>(sql`
      SELECT id,
             "termCode" AS "termCode",
             title,
             COALESCE("isCurrent", 0)::int AS "isCurrent"
      FROM academic_terms
      WHERE "universityId" = ${universityId}
      ORDER BY "sortOrder" DESC NULLS LAST, "termCode" DESC
      LIMIT 200
    `).catch(() => ({ rows: [] as TermOption[] })),
    db.execute<FacultyOption>(sql`
      SELECT id, name
      FROM faculties
      WHERE "universityId" = ${universityId}
      ORDER BY name ASC
    `).catch(() => ({ rows: [] as FacultyOption[] })),
    db.execute<MajorOption>(sql`
      SELECT id, name, "facultyId" AS "facultyId", "degreeLevelId" AS "degreeLevelId"
      FROM majors
      WHERE "universityId" = ${universityId}
      ORDER BY name ASC
    `).catch(() => ({ rows: [] as MajorOption[] })),
    db.execute<DegreeOption>(sql`
      SELECT d.id AS id, d.title AS title
      FROM degree_level_configs d
      WHERE d.id IN (
        SELECT m."degreeLevelId" FROM majors m
        WHERE m."universityId" = ${universityId} AND m."degreeLevelId" IS NOT NULL
        UNION
        SELECT s."degreeLevelId" FROM students s
        WHERE s."universityId" = ${universityId} AND s."degreeLevelId" IS NOT NULL
      )
      ORDER BY d.title ASC
    `).catch(() => ({ rows: [] as DegreeOption[] })),
  ]);

  const terms = (termRes.rows ?? []).map((t) => ({
    id: numOf(t.id),
    termCode: String(t.termCode ?? ''),
    title: t.title ?? null,
    isCurrent: numOf(t.isCurrent),
  })).filter((t) => t.id > 0);
  const faculties = (facultyRes.rows ?? []).map((f) => ({ id: numOf(f.id), name: String(f.name ?? '') })).filter((f) => f.id > 0);
  const majors = (majorRes.rows ?? []).map((m) => ({
    id: numOf(m.id),
    name: String(m.name ?? ''),
    facultyId: idOf(m.facultyId),
    degreeLevelId: idOf(m.degreeLevelId),
  })).filter((m) => m.id > 0);
  const degrees = (degreeRes.rows ?? []).map((d) => ({ id: numOf(d.id), title: String(d.title ?? '') })).filter((d) => d.id > 0);

  // ── فیلترها: اگر پارامتر ترم اصلاً نیامده باشد، پیش‌فرض «ترم جاری» است ──
  //   term=all (یا هر مقدار غیرعددی) ⇒ همهٔ ترم‌ها.
  let filters: EnrollmentKpiFilters = parseEnrollmentKpiFilters(sp);
  const termParamPresent = sp.term !== undefined && sp.term !== null && String(Array.isArray(sp.term) ? sp.term[0] : sp.term).trim() !== '';
  if (!termParamPresent && terms.length > 0) {
    const current = terms.find((t) => t.isCurrent === 1) ?? terms[0];
    filters = { ...filters, termId: current.id };
  }

  // ── ردیف‌های ثبت‌نام (خام، یک ردیف به‌ازای هر ثبت‌نام) — اسکوپ سخت به دانشگاه ──
  let rawRows: RawRow[] = [];
  let loadError = false;
  try {
    const dataRes = await db.execute<RawRow>(sql`
      SELECT e.id AS "enrollmentId",
             e."studentId" AS "studentId",
             e."offeringId" AS "offeringId",
             t.id AS "termId",
             t."termCode" AS "termCode",
             t.title AS "termTitle",
             fc.id AS "facultyId",
             fc.name AS "facultyName",
             m.id AS "majorId",
             m.name AS "majorName",
             d.id AS "degreeLevelId",
             d.title AS "degreeTitle",
             e.status AS "status",
             COALESCE(c.units, 0)::float8 AS "units"
      FROM enrollments e
      JOIN course_offerings co ON co.id = e."offeringId"
      JOIN academic_terms t ON t.id = co."termId"
      JOIN courses c ON c.id = co."courseId"
      JOIN students s ON s.id = e."studentId"
      LEFT JOIN majors m ON m.id = s."majorId"
      LEFT JOIN faculties fc ON fc.id = m."facultyId"
      LEFT JOIN degree_level_configs d ON d.id = s."degreeLevelId"
      WHERE t."universityId" = ${universityId}
        AND (co."universityId" = ${universityId} OR co."universityId" IS NULL)
        AND (e."universityId" = ${universityId} OR e."universityId" IS NULL)
        ${filters.termId != null ? sql`AND t.id = ${filters.termId}` : sql``}
      LIMIT ${MAX_ROWS}
    `);
    rawRows = (dataRes.rows ?? []) as unknown as RawRow[];
  } catch {
    loadError = true;
    rawRows = [];
  }

  const truncated = rawRows.length >= MAX_ROWS;

  const rows: EnrollmentKpiRow[] = rawRows.map((r) => ({
    enrollmentId: numOf(r.enrollmentId),
    studentId: numOf(r.studentId),
    offeringId: numOf(r.offeringId),
    termId: numOf(r.termId),
    termCode: r.termCode ?? '',
    termTitle: r.termTitle ?? null,
    facultyId: idOf(r.facultyId),
    facultyName: r.facultyName ?? null,
    majorId: idOf(r.majorId),
    majorName: r.majorName ?? null,
    degreeLevelId: idOf(r.degreeLevelId),
    degreeTitle: r.degreeTitle ?? null,
    status: r.status ?? 'UNKNOWN',
    units: r.units == null ? null : numOf(r.units),
  }));

  const { summary, table, statusBreakdown } = computeEnrollmentKpi(rows, filters);

  const selectedTerm = filters.termId != null ? terms.find((t) => t.id === filters.termId) ?? null : null;
  const termLabel =
    filters.termId == null
      ? 'همهٔ ترم‌ها'
      : selectedTerm
        ? `${selectedTerm.title ?? selectedTerm.termCode}${selectedTerm.termCode ? ` (${selectedTerm.termCode})` : ''}`
        : `ترم #${filters.termId}`;

  const facultyNameById = new Map(faculties.map((f) => [f.id, f.name]));
  const activeFilterCount = [
    filters.termId != null,
    filters.facultyId != null,
    filters.majorId != null,
    filters.degreeLevelId != null,
    filters.status != null,
  ].filter(Boolean).length;

  const cards: { label: string; value: string; hint: string; border: string; tone: string }[] = [
    {
      label: 'کل ثبت‌نام‌ها',
      value: fa(summary.total),
      hint: `${fa(table.length)} گروه دانشکده/رشته/مقطع`,
      border: 'border-slate-200',
      tone: 'text-slate-900',
    },
    {
      label: 'ثبت‌نام قطعی',
      value: fa(summary.activeSeats),
      hint: `ثبت‌شده ${fa(summary.registered)} · نهایی‌شده ${fa(summary.finalized)}`,
      border: 'border-emerald-200',
      tone: 'text-emerald-700',
    },
    {
      label: 'در انتظار شورا',
      value: fa(summary.pendingCouncil),
      hint: 'ارجاع‌شده برای تصمیم شورا',
      border: 'border-amber-200',
      tone: 'text-amber-700',
    },
    {
      label: 'لیست انتظار',
      value: fa(summary.waitlisted),
      hint: 'بدون اشغال صندلی',
      border: 'border-sky-200',
      tone: 'text-sky-700',
    },
    {
      label: 'حذف‌شده',
      value: fa(summary.dropped),
      hint: 'حذف نرم (DROPPED)',
      border: 'border-rose-200',
      tone: 'text-rose-700',
    },
    {
      label: 'دانشجویان یکتا',
      value: fa(summary.uniqueStudents),
      hint: 'در ردیف‌های فیلترشده',
      border: 'border-indigo-200',
      tone: 'text-indigo-800',
    },
    {
      label: 'ارائه‌های دارای ثبت‌نام',
      value: fa(summary.uniqueOfferings),
      hint: 'کلاس/گروه یکتا',
      border: 'border-violet-200',
      tone: 'text-violet-800',
    },
    {
      label: 'مجموع واحد',
      value: faUnit(summary.totalUnits),
      hint: 'بدون ثبت‌نام‌های حذف‌شده',
      border: 'border-teal-200',
      tone: 'text-teal-800',
    },
  ];

  const selectClass =
    'mt-1 block w-full min-w-[9rem] rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-bold text-slate-800';
  const labelClass = 'text-2xs font-extrabold text-slate-600';

  return (
    <div dir="rtl" className="space-y-4 sm:space-y-5">
      {/* ═══ سربرگ ═══ */}
      <div className="bg-gradient-to-l from-indigo-950 via-indigo-900 to-slate-900 text-white rounded-2xl p-5 shadow-lg border border-indigo-700/50">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              <span className="px-2.5 py-0.5 rounded-full text-2xs font-bold bg-amber-400 text-slate-950">
                KPI آمار ثبت‌نام ترم
              </span>
              <span className="text-xs text-indigo-200">{university.title}</span>
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight"><span aria-hidden="true">📊</span> آمار ثبت‌نام ترم</h1>
            <p className="mt-1 text-xs text-indigo-200 font-bold leading-relaxed">
              {termLabel} · {fa(summary.total)} ثبت‌نام · {fa(summary.uniqueStudents)} دانشجو ·{' '}
              {fa(summary.uniqueOfferings)} ارائه
              {activeFilterCount > 0 ? ` · ${fa(activeFilterCount)} فیلتر فعال` : ''}
            </p>
          </div>
          <Link
            href="/admin/reports"
            prefetch={false}
            className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white font-extrabold text-xs shadow-md transition"
          >
            ← بازگشت به مرکز گزارش‌ها
          </Link>
        </div>
      </div>

      {/* ═══ فیلترها ═══ */}
      <form
        method="get"
        action="/admin/reports/enrollment-kpi"
        className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 space-y-3 print:hidden"
      >
        <div className="flex flex-wrap items-end gap-3">
          <label className={labelClass}>
            ترم
            <select name="term" defaultValue={filters.termId != null ? String(filters.termId) : 'all'} className={selectClass}>
              <option value="all">همهٔ ترم‌ها</option>
              {terms.map((t) => (
                <option key={t.id} value={String(t.id)}>
                  {t.title ?? t.termCode} ({t.termCode}){t.isCurrent === 1 ? ' — جاری' : ''}
                </option>
              ))}
            </select>
          </label>

          <label className={labelClass}>
            دانشکده
            <select name="faculty" defaultValue={filters.facultyId != null ? String(filters.facultyId) : ''} className={selectClass}>
              <option value="">همهٔ دانشکده‌ها</option>
              {faculties.map((f) => (
                <option key={f.id} value={String(f.id)}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>

          <label className={labelClass}>
            رشته
            <select name="major" defaultValue={filters.majorId != null ? String(filters.majorId) : ''} className={selectClass}>
              <option value="">همهٔ رشته‌ها</option>
              {majors.map((m) => {
                const fac = m.facultyId != null ? facultyNameById.get(m.facultyId) : null;
                return (
                  <option key={m.id} value={String(m.id)}>
                    {m.name}{fac ? ` — ${fac}` : ''}
                  </option>
                );
              })}
            </select>
          </label>

          <label className={labelClass}>
            مقطع
            <select name="degree" defaultValue={filters.degreeLevelId != null ? String(filters.degreeLevelId) : ''} className={selectClass}>
              <option value="">همهٔ مقاطع</option>
              {degrees.map((d) => (
                <option key={d.id} value={String(d.id)}>
                  {d.title}
                </option>
              ))}
            </select>
          </label>

          <label className={labelClass}>
            وضعیت
            <select name="status" defaultValue={filters.status ?? ''} className={selectClass}>
              <option value="">همهٔ وضعیت‌ها</option>
              {ENROLLMENT_STATUS_OPTIONS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>

          <button
            type="submit"
            className="rounded-lg bg-indigo-700 hover:bg-indigo-800 px-4 py-2 text-white font-black text-xs shadow-sm transition"
          >
            اعمال فیلتر
          </button>
          <Link
            href="/admin/reports/enrollment-kpi"
            prefetch={false}
            className="rounded-lg bg-slate-100 hover:bg-slate-200 px-4 py-2 text-slate-700 font-black text-xs transition"
          >
            پاک‌کردن فیلترها
          </Link>
        </div>
        <p className="text-3xs font-bold text-slate-400 leading-relaxed">
          اگر ترم انتخاب نشود، در نخستین ورود «ترم جاری» دانشگاه نمایش داده می‌شود؛ گزینهٔ «همهٔ ترم‌ها» ثبت‌نام‌های همهٔ ترم‌های همین دانشگاه را جمع می‌زند.
          فیلتر دانشکده بر اساس دانشکدهٔ رشتهٔ دانشجو و مقطع بر اساس مقطع پروندهٔ دانشجو اعمال می‌شود.
        </p>
      </form>

      {/* ═══ هشدارها ═══ */}
      {loadError && (
        <div className="rounded-2xl border border-rose-300 bg-rose-50 p-4 text-xs font-extrabold text-rose-800 leading-relaxed">
          
          <span aria-hidden="true">⚠️</span> خطا در خواندن ردیف‌های ثبت‌نام. اعداد زیر صفر هستند و قابل اتکا نیستند؛ دوباره تلاش کنید.
        </div>
      )}
      {truncated && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs font-extrabold text-amber-900 leading-relaxed">
          
          <span aria-hidden="true">⚠️</span> تعداد ردیف‌های خام به سقف {fa(MAX_ROWS)} رسید و ادامهٔ ردیف‌ها خوانده نشد. برای دقت بیشتر ترم، دانشکده، رشته یا مقطع را فیلتر کنید.
        </div>
      )}

      {/* ═══ کارت‌های شاخص ═══ */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {cards.map((c) => (
          <div key={c.label} className={`bg-white rounded-2xl shadow-sm border p-4 ${c.border}`}>
            <div className="text-2xs font-extrabold text-slate-500">{c.label}</div>
            <div className={`mt-1 text-2xl font-extrabold ${c.tone}`}>{c.value}</div>
            <div className="mt-1 text-3xs font-bold text-slate-400 leading-5">{c.hint}</div>
          </div>
        ))}
      </div>

      {/* ═══ تفکیک وضعیت ═══ */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4">
        <h2 className="text-sm font-extrabold text-slate-900 mb-2"><span aria-hidden="true">🧾</span> خلاصه به تفکیک وضعیت</h2>
        {statusBreakdown.length === 0 ? (
          <p className="text-2xs font-bold text-slate-400">برای فیلترهای انتخابی هیچ ثبت‌نامی یافت نشد.</p>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {statusBreakdown.map((s) => (
              <span
                key={s.status}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-2xs font-extrabold text-slate-700"
              >
                <span>{s.label}</span>
                <span className="rounded-full bg-white border border-slate-200 px-1.5 py-0.5 font-mono text-3xs text-slate-600">
                  {fa(s.count)}
                </span>
              </span>
            ))}
            <span className="text-3xs font-bold text-slate-400 mr-auto">
              مجموع: {fa(summary.total)}
            </span>
          </div>
        )}
      </div>

      {/* ═══ جدول تفکیکی ═══ */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-extrabold text-slate-900 text-sm">
            
            <span aria-hidden="true">📋</span> جدول ثبت‌نام به تفکیک دانشکده، رشته و مقطع
          </h2>
          <span className="text-2xs text-slate-500 font-bold">
            مرتب‌شده بر اساس بیشترین تعداد ثبت‌نام · {termLabel}
          </span>
        </div>

        {table.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center space-y-1">
            <div className="text-2xl"><span aria-hidden="true">🗂️</span></div>
            <h3 className="font-extrabold text-slate-800 text-sm">برای این فیلترها ثبت‌نامی یافت نشد</h3>
            <p className="text-2xs text-slate-500 font-bold leading-relaxed">
              ترم یا یکی از فیلترهای دانشکده/رشته/مقطع/وضعیت را تغییر دهید یا فیلترها را پاک کنید.
            </p>
          </div>
        ) : (
          <div className="rt-wrap overflow-x-auto">
            <table className="w-full border-collapse text-xs rt rt--scroll">
              <caption className="sr-only">جزئیات ثبت‌نام به تفکیک دانشکده و رشته</caption>
              <thead>
                <tr className="bg-slate-900 text-white text-center">
                  <th scope="col" className="p-2.5 border border-slate-800 text-right">دانشکده</th>
                  <th scope="col" className="p-2.5 border border-slate-800 text-right">رشته</th>
                  <th scope="col" className="p-2.5 border border-slate-800">مقطع</th>
                  <th scope="col" className="p-2.5 border border-slate-800">کل</th>
                  <th scope="col" className="p-2.5 border border-slate-800">ثبت‌شده</th>
                  <th scope="col" className="p-2.5 border border-slate-800">نهایی‌شده</th>
                  <th scope="col" className="p-2.5 border border-slate-800">در انتظار شورا</th>
                  <th scope="col" className="p-2.5 border border-slate-800">لیست انتظار</th>
                  <th scope="col" className="p-2.5 border border-slate-800">حذف‌شده</th>
                  <th scope="col" className="p-2.5 border border-slate-800">سایر</th>
                  <th scope="col" className="p-2.5 border border-slate-800">دانشجوی یکتا</th>
                  <th scope="col" className="p-2.5 border border-slate-800">ارائه</th>
                  <th scope="col" className="p-2.5 border border-slate-800">واحد</th>
                </tr>
              </thead>
              <tbody>
                {table.map((r) => (
                  <tr key={r.key} className="text-center hover:bg-slate-50 transition">
                    <td className="p-2.5 border border-slate-200 text-right font-extrabold text-slate-800">{r.facultyName}</td>
                    <td className="p-2.5 border border-slate-200 text-right font-bold text-slate-700">{r.majorName}</td>
                    <td className="p-2.5 border border-slate-200 font-bold text-slate-700">{r.degreeTitle}</td>
                    <td className="p-2.5 border border-slate-200 font-extrabold text-slate-900">{fa(r.total)}</td>
                    <td className="p-2.5 border border-slate-200 font-extrabold text-emerald-700">{fa(r.registered)}</td>
                    <td className="p-2.5 border border-slate-200 font-bold text-emerald-700">{fa(r.finalized)}</td>
                    <td className="p-2.5 border border-slate-200 font-bold text-amber-700">{fa(r.pendingCouncil)}</td>
                    <td className="p-2.5 border border-slate-200 font-bold text-sky-700">{fa(r.waitlisted)}</td>
                    <td className="p-2.5 border border-slate-200 font-bold text-rose-700">{fa(r.dropped)}</td>
                    <td className="p-2.5 border border-slate-200 font-bold text-slate-500">{fa(r.other)}</td>
                    <td className="p-2.5 border border-slate-200 font-bold text-indigo-800">{fa(r.students)}</td>
                    <td className="p-2.5 border border-slate-200 font-bold text-violet-800">{fa(r.offerings)}</td>
                    <td className="p-2.5 border border-slate-200 font-bold text-teal-800">{faUnit(r.units)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 text-slate-800 font-black text-2xs text-center">
                  <td className="p-2.5 border border-slate-200 text-right" colSpan={3}>
                    جمع کل ({fa(table.length)} گروه)
                  </td>
                  <td className="p-2.5 border border-slate-200">{fa(summary.total)}</td>
                  <td className="p-2.5 border border-slate-200 text-emerald-800">{fa(summary.registered)}</td>
                  <td className="p-2.5 border border-slate-200 text-emerald-800">{fa(summary.finalized)}</td>
                  <td className="p-2.5 border border-slate-200 text-amber-800">{fa(summary.pendingCouncil)}</td>
                  <td className="p-2.5 border border-slate-200 text-sky-800">{fa(summary.waitlisted)}</td>
                  <td className="p-2.5 border border-slate-200 text-rose-800">{fa(summary.dropped)}</td>
                  <td className="p-2.5 border border-slate-200">{fa(summary.other)}</td>
                  <td className="p-2.5 border border-slate-200 text-indigo-800" colSpan={2}>
                    دانشجوی یکتا: {fa(summary.uniqueStudents)} · ارائه: {fa(summary.uniqueOfferings)}
                  </td>
                  <td className="p-2.5 border border-slate-200 text-teal-800">{faUnit(summary.totalUnits)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        <p className="text-3xs text-slate-500 font-bold leading-relaxed">
          تعریف‌ها: «ثبت‌نام قطعی» = ثبت‌شده (REGISTERED) + نهایی‌شده (FINALIZED)؛ «در انتظار شورا» = PENDING_COUNCIL؛
          «لیست انتظار» = WAITLISTED؛ «حذف‌شده» = DROPPED (حذف نرم). مجموع واحد فقط ثبت‌نام‌های غیرحذف‌شده را جمع می‌زند.
          فیلتر مقطع/دانشکده/رشته از روی پروندهٔ دانشجو (مقطع پرونده، دانشکده و رشتهٔ انتخاب‌شده) خوانده می‌شود.
        </p>
      </div>
    </div>
  );
}
