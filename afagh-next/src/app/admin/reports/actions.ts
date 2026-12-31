'use server';

import { db } from '@/db';
import { sql } from 'drizzle-orm';
import { requireRole } from '@/lib/auth';
import { getCurrentUniversity, isRealUniversityId } from '@/lib/university-scope';
import { CREDIT_LEDGER_TYPES, DEBT_LEDGER_TYPES } from '@/lib/ledger-balance';
import { parseTermSelection } from '@/lib/term-selection';
import { calculateOfficialGpaBreakdown } from '@/lib/regulations-engine';
import { appendAudit } from '@/lib/audit';
import { decryptPii, isPiiCiphertext } from '@/lib/pii';

const safeDecrypt = (v: string): string => { try { return decryptPii(v); } catch { return v; } };
import { getReportPrintBrand } from '@/lib/report-print-brand';
import {
  DEFAULT_EXPORT_SIGNERS,
  REPORT_EXPORT_ACTION,
  REPORT_EXPORT_FORMATS,
  REPORT_EXPORT_VERSION,
  buildReportCsv,
  buildReportExportAuditDetails,
  buildReportExportMeta,
  buildReportPrintHtml,
  buildSpreadsheetXml,
  csvCellValue,
  exportFormatMimeType,
  isReportExportFormat,
  safeExportFilename,
  selectReportColumns,
  type ReportExportFormat,
  type ReportExportMeta,
} from '@/lib/report-export-core';
import { clearReportFilterCache, readFilterCache, writeFilterCache } from './filter-cache';
import { applyExtraLabels, appendExtraGroupBy, appendExtraSelect, extraColumnDefs, extraGroupList, extraSelectList, orgJoins, resolveExtraColumns } from './report-extra-sql';
import {
  NUM,
  PER,
  STU_COLS,
  STU_FROM,
  faStatus,
  joinAnd,
  paged,
  studentListReport,
  studentWhere,
} from './report-helpers';
import type { FilterOptions, ReportColumn, ReportFilters, ReportResult } from './report-helpers';
export type { FilterOptions, ReportColumn, ReportFilters, ReportResult } from './report-helpers';

// ── ماژول‌های گزارش (هر خانواده یک فایل r-*.ts؛ اولین غیرnull برنده است) ──
import { run as runClass } from './r-class';
import { run as runCouncilLetters } from './r-council-letters';
import { run as runEduProbation } from './r-edu-probation';
import { run as runEduRoster } from './r-edu-roster';
import { run as runEduSchedule } from './r-edu-schedule';
import { run as runExam } from './r-exam';
import { run as runFinance } from './r-finance';
import { run as runFinanceStatements } from './r-finance-statements';
import { run as runGl } from './r-gl';
import { run as runStaff } from './r-staff';
import { run as runProfClass } from './r-prof-class';
import { run as runStatusOps } from './r-status-ops';
import { run as runThesis } from './r-thesis';
import { run as runCollect } from './r-collect-external';

// نقش‌های هر دو مرکز گزارش (آموزشی + مالی). کارشناس مالی نباید برای باز کردن
// مرکز مالی به نقش آموزشی نیاز داشته باشد؛ گیت ریز (assertReportPermission)
// همچنان اجازهٔ اجرای هر گزارش را با reports:<kind> / مرکز می‌دهد.
const ROLES = ['ADMIN', 'EDU_EXPERT', 'ARCHIVE_EXPERT', 'MILITARY_OFFICER', 'FINANCE_EXPERT', 'FINANCE', 'CASHIER'] as never[];

// ── دسته‌بندی مرکز گزارش‌ها ──
// kindهای دستهٔ «مالی» — همان cat: 'finance' در کلاینت (ReportsClient).
// برای اعطای سطح مرکز (reports:finance) بدون نیاز به دادن reports:<kind> تکتک.
const FINANCE_KINDS = new Set([
  'tuition',
  'tuition-tariff',
  'tuition-statement',
  'finance-worklist',
  'payroll-overview',
  'bi-teaching-quality',
  'bi-facilities',
  // گزارش‌های پرداختی/مالی (r-finance) — هم‌ریخت با اسناد رسمی
  'total-payments',
  'student-payments',
  'term-payments',
  'accounting-voucher',
  'term-financial',
  'tuition-overview',
  'tuition-faculty-detail',
  'semester-detail',
  'semester-major-detail',
  'faculty-financial',
  'semester-financial',
  'major-financial',
  // صورت‌های مالی کلان (r-finance-statements) — بدون این‌ها کارشناس مالی
  // این ۱۷ گزارش را در فهرست نمی‌دید و اجرای آن‌ها «دسترسی داده نشده» می‌داد.
  'sales-report',
  'income-statement',
  'costing-report',
  'budget-variance',
  'balance-sheet',
  'cash-flow',
  'contractor-report',
  'contractor-settlement',
  'insurance-report',
  'legal-report',
  'vat-report',
  'general-ledger',
  'daily-journal',
  'inventory-report',
  'company-expenses',
  'allocation-report',
  'revenue-hierarchy',
  // دفتر کلِ دوطرفه (r-gl) — تراز آزمایشی، ترازنامه و صورت سود و زیان
  'gl-trial-balance',
  'gl-balance-sheet',
  'gl-income-statement',
]);

/**
 * kindهای دفتر کلِ جدید (r-gl).
 *
 * چرا جدا؟ فهرستِ کانونیِ `ALL_REPORT_KINDS` در `report-helpers.ts` هنوز این سه
 * را ندارد و `page.tsx` فقط همان فهرست را به `allowedReportKinds` می‌دهد؛
 * بدونِ این اتحاد، کارشناس مالی کارت‌ها را نمی‌دید. گیتِ واقعی همچنان
 * `assertReportPermission` است (مرکزشان «مالی» است).
 */
const GL_KINDS = ['gl-trial-balance', 'gl-balance-sheet', 'gl-income-statement'] as const;

/** نگاشت kind → مرکز: فقط «مالی» جدا می‌شود؛ مابقی آموزشی‌اند */
function reportCenter(kind: string): 'finance' | 'edu' {
  return FINANCE_KINDS.has(kind) ? 'finance' : 'edu';
}

/**
 * کش کوتاه‌مدتِ گزینه‌های فیلتر (ترم/مقطع/دانشکده/گروه/رشته/ورودی/برند).
 * این داده به کاربر وابسته نیست و فقط به دانشگاه فعال + فرم امضا؛ کلید هم
 * همان دو مقدار است. ۸ کوئری سریالی در هر بازدید صفحهٔ گزارش‌ها حذف می‌شود.
 *
 * ⚠ خودِ کش در `filter-cache.ts` است: این ماژول `'use server'` است و
 * نمی‌تواند تابعِ همگام export کند («Server Actions must be async functions»).
 */
/** نسخهٔ قابل فراخوانی از کلاینت — حتماً قبل از پاک کردن کَش، نقش را چک میکند. */
export async function invalidateReportFilterCache(): Promise<void> {
  await requireRole(ROLES);
  clearReportFilterCache();
}

export async function getFilterOptions({ universityId, signerForm = 'edu-report' }: { universityId?: number; signerForm?: string } = {}): Promise<FilterOptions> {
  await requireRole(ROLES);
  // 🔒 اگر دانشگاهِ فعال معتبر نباشد (۰ = DENY_UNI یا نامشخص) از «هیچ دانشگاهی»
  // استفاده می‌شود، نه «همهٔ دانشگاه‌ها». پیش‌تر شرط کاملاً حذف می‌شد و فهرست
  // ترم/دانشکده/گروه/رشته/ورودیِ همهٔ دانشگاه‌ها لو می‌رفت (fail-open).
  const uid = isRealUniversityId(universityId) ? universityId : -1;
  const cacheKey = `${uid}|${signerForm}`;
  const cached = readFilterCache(cacheKey);
  if (cached) return cached;
  const terms = await db.execute<{ code: string; title: string | null }>(
    uid
      ? sql`SELECT DISTINCT "termCode" AS code, MAX(title) AS title FROM academic_terms WHERE "universityId" = ${uid} GROUP BY "termCode" ORDER BY "termCode" DESC`
      : sql`SELECT DISTINCT "termCode" AS code, MAX(title) AS title FROM academic_terms GROUP BY "termCode" ORDER BY "termCode" DESC`,
  );
  const degrees = await db.execute<{ id: number; title: string }>(
    sql`SELECT MIN(id) AS id, title FROM degree_level_configs GROUP BY title ORDER BY MIN(id)`,
  );
  const faculties = await db.execute<{ id: number; name: string }>(
    uid
      ? sql`SELECT id, name FROM faculties WHERE "universityId" = ${uid} OR "universityId" IS NULL ORDER BY id`
      : sql`SELECT id, name FROM faculties ORDER BY id`,
  );
  const departments = await db.execute<{ id: number; name: string; code: string | null }>(
    uid
      ? sql`SELECT id, name, "departmentCode" AS code FROM departments WHERE "universityId" = ${uid} OR "universityId" IS NULL ORDER BY name`
      : sql`SELECT id, name, "departmentCode" AS code FROM departments ORDER BY name`,
  );
  const majors = await db.execute<{ id: number; name: string; code: string | null }>(
    uid
      ? sql`SELECT id, name, "majorCode" AS code FROM majors WHERE "universityId" = ${uid} OR "universityId" IS NULL ORDER BY name`
      : sql`SELECT id, name, "majorCode" AS code FROM majors ORDER BY name`,
  );
  const years = await db.execute<{ y: number }>(
    sql`SELECT DISTINCT "entryYear" AS y FROM students ${uid ? sql`WHERE "universityId" = ${uid}` : sql``} ORDER BY 1 DESC`,
  );
  // ── هویت بصری سند چاپی (همان منبع واحدِ گزارشساز/گزارش‌های ذخیرهشده) ──
  const brand = await getReportPrintBrand(signerForm, uid > 0 ? uid : undefined);

  const result: FilterOptions = {
    terms: terms.rows,
    degrees: degrees.rows,
    faculties: faculties.rows,
    departments: departments.rows,
    majors: majors.rows,
    entryYears: years.rows.map(r => Number(r.y)),
    latestTerm: terms.rows[0]?.code ?? '',
    universities: (await db.execute<{ id: number; code: string; title: string; kind: string }>(
      sql`SELECT id, code, title, kind FROM universities WHERE "isActive" = 1 ORDER BY id`
    )).rows,
    universityTitle: brand.universityTitle,
    universityLogoUrl: brand.universityLogoUrl,
    signers: brand.signers,
  };
  writeFilterCache(cacheKey, result);
  return result;
}

export async function assertReportPermission(kind: string): Promise<void> {
  const user = await requireRole(ROLES);
  if (user.roles.includes('ADMIN')) return;
  const { getUserPermissions } = await import('@/lib/permissions-enforcer');
  const perms = await getUserPermissions(user.id);
  const ok =
    perms.has(`reports:${kind}`) ||
    (reportCenter(kind) === 'finance' ? perms.has('reports:finance') : perms.has('reports:edu'));
  if (!ok) {
    throw new Error('دسترسی به این گزارش در ماتریس دسترسی‌ها داده نشده است.');
  }
}

/** گزارش‌هایی که کاربر جاری مجاز است (برای فیلتر کارت‌ها) — ADMIN یعنی همه */
export async function allowedReportKinds(kinds: string[]): Promise<string[] | null> {
  const user = await requireRole(ROLES);
  if (user.roles.includes('ADMIN')) return null;
  const { getUserPermissions } = await import('@/lib/permissions-enforcer');
  const perms = await getUserPermissions(user.id);
  const hasEdu = perms.has('reports:edu');
  const hasFinance = perms.has('reports:finance');
  // کارت‌های دفتر کل هم در فهرستِ مجاز می‌آیند (توضیح در GL_KINDS).
  const all = [...new Set([...kinds, ...GL_KINDS])];
  return all.filter(k =>
    perms.has(`reports:${k}`) ||
    (reportCenter(k) === 'finance' ? hasFinance : hasEdu),
  );
}

/** فهرست ترم‌های فیلتر «چند ترم» (ویرگول/فاصله جداکننده؛ تکرار‌ها حذف شوند). */
function parseTermList(f: ReportFilters): string[] {
  const raw = typeof f.terms === 'string' ? f.terms : '';
  // همان تجزیه‌گرِ کلاینت: بازه («14031-14035») و ارقام فارسی هم پذیرفته می‌شود
  return parseTermSelection(raw).codes;
}

/** سقف ردیف‌های گردآوریشده برای هر ترم، تا اجرای چندترمهای بیتوقف نشود. */
const MULTI_TERM_CAP = 3000;

/**
 * نقطهٔ ورود گزارش‌ها.
 *
 * حالت عادی (یک ترم / همهٔ ترم‌ها با `term=''`) دقیقاً همان مسیر قدیمی است.
 * حالت «چند ترم» گزارش را برای تکتک ترم‌ها اجرا میکند، ستون «ترم» به
 * نتیجه اضافه میکند و ردیف‌ها را یکی کرده، دوباره صفحهبندی مینماید.
 * مزیت: هیچیک از ~۴۰ محل SQLـای `f.term` در ماژول‌های r-*.ts نیاز به
 * تغییر ندارند (هر اجرا همچنان یک `term` تکی میگیرد).
 */
export async function runReport(kind: string, f: ReportFilters): Promise<ReportResult> {
  const terms = parseTermList(f);
  // ترازنامه «تا تاریخ» است، نه دورهبه دوره؛ با چند ترم، جدیدترین ترم مبنای
  // as-of میشود (کد‌ها صعودیاند) و ردیف‌های چند تراکنش با هم ادغام نمیشوند.
  if (kind === 'gl-balance-sheet' && terms.length > 1) {
    return executeReport(kind, { ...f, terms: undefined, term: terms[terms.length - 1] });
  }
  if (terms.length > 1) return runReportMultiTerm(kind, f, terms);
  return executeReport(kind, f);
}

async function runReportMultiTerm(
  kind: string,
  f: ReportFilters,
  terms: string[],
): Promise<ReportResult> {
  await requireRole(ROLES);
  await assertReportPermission(kind);
  const uni = await getCurrentUniversity().catch(() => null);
  if (!isRealUniversityId(uni?.id)) {
    return {
      columns: [], rows: [], total: 0, page: 1, per: PER, totalPages: 1,
      summary: 'دانشگاه فعال شما مشخص نیست؛ اجرای گزارش ممکن نیست.',
    };
  }
  // همان اندازهٔ صفحهٔ درخواستی (پیش‌فرض ۵۰؛ مسیر چاپ تا ۱۰۰۰) تا شمارهٔ
  // صفحه‌ها و برشِ ادغام با `per` هماهنگ بمانند.
  const per = Math.min(Math.max(1, Number(f.pageSize) || PER), 1000);
  const base: ReportFilters = { ...f, universityId: uni.id, terms: undefined };
  const merged: Record<string, unknown>[] = [];
  let columns: ReportColumn[] = [];
  /** ترم‌هایی که سقفِ ۳۰۰۰ ردیف روی آن‌ها خورده — باید در سند اعلام شود. */
  const cappedTerms: string[] = [];
  let expectedTotal = 0;
  for (const t of terms) {
    const first = await executeReport(kind, { ...base, term: t, page: 1 });
    if (!columns.length && first.columns.length) {
      columns = first.columns.some(c => c.key === '__term')
        ? first.columns
        : [{ key: '__term', title: 'ترم' }, ...first.columns];
    }
    const rows = [...first.rows];
    for (let p = 2; p <= first.totalPages && rows.length < MULTI_TERM_CAP; p++) {
      const r = await executeReport(kind, { ...base, term: t, page: p });
      rows.push(...r.rows);
    }
    // جمعِ واقعیِ هر ترم از خودِ گزارش می‌آید، نه از طولِ بریده‌شده
    expectedTotal += Number(first.total) || rows.length;
    if (rows.length < (Number(first.total) || rows.length)) cappedTerms.push(t);
    for (const row of rows) merged.push({ ...row, __term: t });
  }
  const total = merged.length;
  const totalPages = Math.max(1, Math.ceil(total / per));
  const page = Math.min(Math.max(1, Number(f.page) || 1), totalPages);
  const capNote = cappedTerms.length
    ? ` — ⚠ ناقص: سقف ${MULTI_TERM_CAP.toLocaleString('fa-IR')} ردیف در ترم ${cappedTerms.join('، ')}`
    : '';
  return {
    columns: columns.length ? columns : [{ key: '__term', title: 'ترم' }],
    rows: merged.slice((page - 1) * per, page * per),
    total,
    // 🔒 totalِ «قابل‌انتظار» تا مسیر چاپ/CSV بفهمد ردیف جا افتاده است.
    //    اگر سقف خورده باشد، total بزرگ‌تر از rowsِ ادغام‌شده گزارش می‌شود.
    expectedTotal: Math.max(expectedTotal, total),
    truncated: cappedTerms.length > 0,
    page,
    per,
    totalPages,
    summary: `${terms.length.toLocaleString('fa-IR')} ترم (${terms.join('، ')}) — ${total.toLocaleString('fa-IR')} ردیف${capNote}`,
  };
}

async function executeReport(kind: string, f: ReportFilters): Promise<ReportResult> {
  await requireRole(ROLES);
  await assertReportPermission(kind);
  // تفکیک دانشگاه سمت سرورمشتق می‌شود؛ ورودی کلاینت نادیده گرفته می‌شود
  const uni = await getCurrentUniversity().catch(() => null);
  // 🔒 fail-closed واقعی: بدون دانشگاهِ معتبر هیچ گزارشی اجرا نمی‌شود.
  //    پیش‌تر مقدار جانشین ۱- بود و چون truthy است، شرط‌های درون گزارش‌ها
  //    «= -1 OR universityId IS NULL» می‌ساختند ⇒ رکورد‌های بدون دانشگاه
  //    (به‌جای «هیچ») برمی‌گشتند.
  if (!isRealUniversityId(uni?.id)) {
    return {
      columns: [], rows: [], total: 0, page: 1, per: 50, totalPages: 1,
      summary: 'دانشگاه فعال شما مشخص نیست؛ اجرای گزارش ممکن نیست.',
    };
  }
  f = { ...f, universityId: uni.id };
  const term = f.term || '';

  try {
  switch (kind) {
    // ── دانشجویان فعال هر ترم ──
    case 'active-term': {
      const effectiveTerm = term || (await db.execute<{ code: string }>(sql`SELECT "termCode" AS code FROM academic_terms ORDER BY "termCode" DESC LIMIT 1`)).rows[0]?.code || '';
      const conds = [sql`t."termCode" = ${effectiveTerm}`, ...studentWhere(f)];
      const from = sql`FROM enrollments e JOIN course_offerings o ON o.id = e."offeringId" JOIN academic_terms t ON t.id = o."termId" JOIN students s ON s.id = e."studentId" JOIN users u ON u.id = s."userId" LEFT JOIN majors m ON m.id = s."majorId" LEFT JOIN degree_level_configs d ON d.id = s."degreeLevelId" LEFT JOIN faculties fc ON fc.id = m."facultyId" LEFT JOIN departments dp ON dp.id = m."departmentId"`;
      /**
       * ستون‌های اختیاری — از پنل «ستون‌ها» با `f.extraCols` می‌آیند تا هم
       * گزارشِ خلاصه (بدون مشخصات شخصی) و هم گزارشِ کامل از همین یک گزارش
       * ساخته شود. تعریف/اعتبارسنجی در `report-extra-sql.ts` انجام می‌شود.
       */
      const baseColumns: ReportColumn[] = [
        { key: 'code', title: 'شماره دانشجویی' }, { key: 'name', title: 'نام' },
        { key: 'major', title: 'رشته' }, { key: 'degree', title: 'مقطع' },
        { key: 'units', title: 'تعداد درس' }, { key: 'avg', title: 'میانگین' },
      ];
      const extras = resolveExtraColumns('active-term', f.extraCols, baseColumns);
      const baseCols = sql`s."studentCode" AS code, u."firstName" || ' ' || u."lastName" AS name, m.name AS major, d.title AS degree, COUNT(e.id)::int AS units, ROUND(AVG(CASE WHEN e."gradeStatus" = 'FINALIZED' AND ${NUM} THEN e."gradeValue"::numeric END), 2) AS avg`;
      const cols = extras.length ? sql`${baseCols}, ${extraSelectList(extras)}` : baseCols;
      /* هر ستونِ انتخابی باید در GROUP BY هم باشد، چون این گزارش COUNT/AVG دارد */
      const baseGroup = sql`s."studentCode", u."firstName", u."lastName", m.name, d.title`;
      const groupBy = extras.length ? sql`${baseGroup}, ${extraGroupList(extras)}` : baseGroup;
      const r = await paged(
        [...baseColumns, ...extras.map(e => ({ key: e.key, title: e.title, format: e.format }))],
        from, conds, cols, sql`ORDER BY code`, f, groupBy,
      );
      if (extras.length) r.rows = applyExtraLabels(r.rows, extras);
      r.summary = `${r.total.toLocaleString('fa-IR')} دانشجو در ترم ${effectiveTerm}`;
      return r;
    }

    // ── خلاصه وضعیت تحصیلی ──
    case 'status-summary': {
      // 🔒 همهٔ فیلتر‌های دانشجویی (مقطع/دانشکده/گروه/رشته/ورودی/نیمسال ورود/جنسیت/سهمیه/کدملی)
      const where = joinAnd(studentWhere(f));
      const data = await db.execute<Record<string, unknown>>(sql`
        SELECT s.status AS st, d.title AS degree, COUNT(*)::int AS n
        ${STU_FROM}
        ${where}
        GROUP BY s.status, d.title ORDER BY 1, 2`);
      const rows = data.rows.map(x => ({ st: faStatus(x.st), degree: x.degree, n: x.n }));
      const total = rows.reduce((a, x) => a + Number(x.n), 0);
      return {
        columns: [{ key: 'st', title: 'وضعیت' }, { key: 'degree', title: 'مقطع' }, { key: 'n', title: 'تعداد' }],
        rows, total, page: 1, per: total || 1, totalPages: 1,
        summary: `جمع کل: ${total.toLocaleString('fa-IR')} پرونده`,
      };
    }

    // ── به تفکیک دانشکده ──
    case 'by-faculty': {
      const where = joinAnd(studentWhere(f));
      const data = await db.execute<Record<string, unknown>>(sql`
        SELECT COALESCE(fc.name, '— بدون دانشکده —') AS faculty, s.status AS st, COUNT(*)::int AS n
        ${STU_FROM}
        ${where}
        GROUP BY fc.name, s.status ORDER BY 1, 2`);
      const acc = new Map<string, Record<string, unknown>>();
      for (const r of data.rows) {
        const k = String(r.faculty);
        if (!acc.has(k)) acc.set(k, { faculty: k, total: 0 });
        const o = acc.get(k)!;
        o[String(r.st)] = r.n;
        o.total = Number(o.total) + Number(r.n);
      }
      const statuses = [...new Set(data.rows.map(r => String(r.st)))];
      const rows = [...acc.values()].map(o => {
        const out: Record<string, unknown> = { faculty: o.faculty, total: o.total };
        for (const s of statuses) out[s] = Number(o[s] ?? 0) ? `${Number(o[s]).toLocaleString('fa-IR')} ${faStatus(s)}` : '—';
        return out;
      });
      const cols: ReportColumn[] = [{ key: 'faculty', title: 'دانشکده' }, { key: 'total', title: 'جمع' },
        ...statuses.map(s => ({ key: s, title: faStatus(s) }))];
      return { columns: cols, rows, total: rows.length, page: 1, per: rows.length || 1, totalPages: 1 };
    }

    // ── به تفکیک رشته ──
    case 'by-major': {
      const conds = studentWhere(f);
      const where = joinAnd(conds);
      const data = await db.execute<Record<string, unknown>>(sql`
        SELECT m."majorCode" AS code, m.name AS major, d.title AS degree, COALESCE(fc.name, '—') AS faculty,
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE s.status = 'ACTIVE')::int AS a,
          COUNT(*) FILTER (WHERE s.status = 'GRADUATED')::int AS g,
          COUNT(*) FILTER (WHERE s.status = 'WITHDRAWN')::int AS w,
          COUNT(*) FILTER (WHERE s.status = 'NO_SHOW')::int AS n
        ${STU_FROM} ${where}
        GROUP BY m."majorCode", m.name, d.title, fc.name ORDER BY total DESC`);
      return {
        columns: [
          { key: 'code', title: 'کد' }, { key: 'major', title: 'رشته' },
          { key: 'degree', title: 'مقطع' }, { key: 'faculty', title: 'دانشکده' },
          { key: 'total', title: 'جمع' }, { key: 'a', title: 'فعال' },
          { key: 'g', title: 'فارغ‌التحصیل' }, { key: 'w', title: 'انصراف' }, { key: 'n', title: 'عدم مراجعه' },
        ],
        rows: data.rows, total: data.rows.length, page: 1, per: data.rows.length || 1, totalPages: 1,
      };
    }

    // ── وضعیت نمرات ترم ──
    case 'grade-status': {
      const conds = [sql`t."termCode" = ${term}`, ...studentWhere(f)];
      const data = await db.execute<Record<string, unknown>>(sql`
        SELECT e."gradeStatus" AS st, COUNT(*)::int AS n,
          ROUND(AVG(CASE WHEN ${NUM} THEN e."gradeValue"::numeric END), 2) AS avg
        FROM enrollments e
          JOIN course_offerings o ON o.id = e."offeringId"
          JOIN academic_terms t ON t.id = o."termId"
          JOIN students s ON s.id = e."studentId"
          JOIN users u ON u.id = s."userId"
          LEFT JOIN majors m ON m.id = s."majorId"
        WHERE ${sql.join(conds, sql` AND `)}
        GROUP BY 1 ORDER BY 2 DESC`);
      const total = data.rows.reduce((a, x) => a + Number(x.n), 0);
      return {
        columns: [{ key: 'st', title: 'وضعیت نمره' }, { key: 'n', title: 'تعداد' }, { key: 'avg', title: 'میانگین نمرات' }],
        rows: data.rows, total, page: 1, per: data.rows.length || 1, totalPages: 1,
        summary: `${total.toLocaleString('fa-IR')} رکورد نمره در ترم ${term}`,
      };
    }

    // ── مشروطی‌های ترم — مرز از آیین‌نامهٔ همان مقطع و از موتور رسمی ──
    // 🔒 پیش‌تر «AVG < 12» هاردکد بود (ارشد ۱۴ و دکتری ۱۶ دارند) و «تعداد درس»
    //    (نه واحد) معیار قرار می‌گرفت؛ تابستان و معادل‌سازی هم استثنا نمی‌شد.
    //    اکنون از calculateOfficialGpaBreakdown می‌آید: همان مرز مشروطیِ مقطع،
    //    واحد مؤثر، و همان ردیف‌هایی که در کارنامهٔ رسمی مشروط شمرده می‌شوند.
    case 'probation': {
      const isSummerOrEquiv = (code: string | null) => {
        const c = String(code ?? '');
        return /3$/.test(c) || /5$/.test(c) || c.toUpperCase().includes('EQ');
      };
      const CAP = 600;
      const pop = await db.execute<{
        id: number; code: string; name: string; major: string | null;
        degree: string | null; y: number | null; st: string | null;
      }>(sql`
        SELECT s.id AS id, s."studentCode" AS code, u."firstName" || ' ' || u."lastName" AS name,
               m.name AS major, d.title AS degree, s."entryYear" AS y, s.status AS st
        ${STU_FROM}
        WHERE ${sql.join(studentWhere(f), sql` AND `)}
        ORDER BY s."studentCode"
        LIMIT ${CAP}
      `);
      const out: Record<string, unknown>[] = [];
      for (const row of pop.rows ?? []) {
        const b = await calculateOfficialGpaBreakdown(row.id).catch(() => null);
        if (!b) continue;
        const probTerms = b.terms.filter(t =>
          t.isProbation
          && !isSummerOrEquiv(t.termCode)
          && (!term || String(t.termCode ?? '') === term));
        if (!probTerms.length) continue;
        const last = probTerms[probTerms.length - 1];
        out.push({
          code: row.code, name: row.name, major: row.major ?? '—', degree: row.degree ?? '—',
          y: row.y ?? '—', probTerms: probTerms.length,
          lastTerm: last.termTitle, lastGpa: last.gpa, threshold: b.probationThreshold,
          units: last.units, st: faStatus(row.st),
        });
      }
      out.sort((a, b2) => Number(b2.probTerms) - Number(a.probTerms));
      const page = Math.max(1, Number(f.page) || 1);
      const rows = out.slice((page - 1) * PER, page * PER);
      return {
        columns: [
          { key: 'code', title: 'شماره دانشجویی' }, { key: 'name', title: 'نام' },
          { key: 'major', title: 'رشته' }, { key: 'degree', title: 'مقطع' },
          { key: 'y', title: 'سال ورود' }, { key: 'probTerms', title: 'تعداد ترم مشروطی' },
          { key: 'lastTerm', title: 'آخرین ترم مشروط' }, { key: 'lastGpa', title: 'معدل آن ترم' },
          { key: 'threshold', title: 'مرز مشروطی مقطع' }, { key: 'units', title: 'واحد مؤثر' },
          { key: 'st', title: 'وضعیت' },
        ],
        rows, total: out.length, page, per: PER,
        totalPages: Math.max(1, Math.ceil(out.length / PER)),
        summary: `${out.length.toLocaleString('fa-IR')} دانشجوی مشروط بر پایهٔ مرز آیین‌نامهٔ مقطع (تابستان/معادل‌سازی شمرده نشد)`
          + ((pop.rows?.length ?? 0) >= CAP ? ` · توجه: سقف ${CAP} نفر برای سرعت؛ رشته/مقطع/سال و نیمسال ورود را فیلتر کنید.` : ''),
      };
    }

    // ── نمرات برتر هر رشته ──
    case 'top': {
      const from = sql`FROM enrollments e JOIN students s ON s.id = e."studentId" JOIN users u ON u.id = s."userId" LEFT JOIN majors m ON m.id = s."majorId" LEFT JOIN degree_level_configs d ON d.id = s."degreeLevelId"`;
      const conds = [sql`e."gradeStatus" = 'FINALIZED'`, sql`${NUM}`, ...studentWhere(f)];
      const cols = sql`s."studentCode" AS code, u."firstName" || ' ' || u."lastName" AS name, m.name AS major, d.title AS degree, s."entryYear" AS y, COUNT(*)::int AS units, ROUND(AVG(e."gradeValue"::numeric), 2) AS avg`;
      return paged(
        [
          { key: 'code', title: 'شماره دانشجویی' }, { key: 'name', title: 'نام' },
          { key: 'major', title: 'رشته' }, { key: 'degree', title: 'مقطع' },
          { key: 'y', title: 'ورودی' }, { key: 'units', title: 'درس' }, { key: 'avg', title: 'میانگین کل' },
        ],
        from, conds, cols, sql`ORDER BY avg DESC`, f,
        sql`s."studentCode", u."firstName", u."lastName", m.name, d.title, s."entryYear"`,
        sql`COUNT(*) >= 10 AND AVG(e."gradeValue"::numeric) >= 17`,
      );
    }

    // ── پرونده‌های ناقص (تکمیلی) ──
    case 'incomplete': {
      const miss = f.miss || 'national';
      const extra =
        miss === 'mobile' ? sql`u.mobile IS NULL OR u.mobile = '' OR u.mobile = '—'` :
        miss === 'major' ? sql`s."majorId" IS NULL` :
        sql`u."nationalCodeEnc" IS NULL OR u."nationalCodeEnc" = ''`;
      return studentListReport(
        [
          { key: 'code', title: 'شماره دانشجویی' }, { key: 'name', title: 'نام' },
          { key: 'nc', title: 'کد ملی' }, { key: 'major', title: 'رشته' },
          { key: 'degree', title: 'مقطع' }, { key: 'y', title: 'ورودی' }, { key: 'st', title: 'وضعیت' },
        ],
        [extra], f,
      );
    }

    // ── دروس بار سوم (مردودی دو بار قبلی) ──
    // «بار سوم» یعنی ثبت‌نام جاری (هنوز نمره‌نخورده) در ترمی که فیلتر ترم انتخاب
    // کرده، به‌علاوهٔ حداقل دو مردودی نهایی از **کل سابقه** (نه فقط همان ترم)؛
    // شمارش سابقه در LATERAL انجام می‌شود تا فیلتر ترم فقط «اخذِ جاری» را محدود کند.
    case 'third-attempt': {
      const from = sql`FROM enrollments ce
        JOIN course_offerings o ON o.id = ce."offeringId"
        JOIN courses c ON c.id = o."courseId"
        JOIN academic_terms t ON t.id = o."termId"
        JOIN students s ON s.id = ce."studentId"
        JOIN users u ON u.id = s."userId"
        LEFT JOIN majors m ON m.id = s."majorId"
        LEFT JOIN degree_level_configs d ON d.id = s."degreeLevelId"
        JOIN LATERAL (
          SELECT COUNT(*) FILTER (WHERE e."status" <> 'DROPPED')::int AS total_attempts,
            COUNT(*) FILTER (WHERE e."gradeStatus" = 'FINALIZED' AND ${NUM} AND e."gradeValue"::numeric < 10)::int AS failed_count,
            (ARRAY_AGG(e."gradeValue" ORDER BY t2."sortOrder" DESC NULLS LAST, t2."termCode" DESC, o2.id DESC)
              FILTER (WHERE e."gradeStatus" = 'FINALIZED' AND ${NUM}))[1] AS last_grade
          FROM enrollments e
            JOIN course_offerings o2 ON o2.id = e."offeringId"
            JOIN academic_terms t2 ON t2.id = o2."termId"
          WHERE e."studentId" = ce."studentId" AND o2."courseId" = o."courseId"
        ) h ON h.failed_count >= 2`;
      const cols = sql`s."studentCode" AS code, u."firstName" || ' ' || u."lastName" AS name,
        m.name AS major, d.title AS degree, s."entryYear" AS y,
        c.code AS course_code, c.title AS course_title,
        h.total_attempts, h.failed_count, t."termCode" AS current_term, h.last_grade`;
      const r = await paged(
        [
          { key: 'code', title: 'شماره دانشجویی' }, { key: 'name', title: 'نام' },
          { key: 'major', title: 'رشته' }, { key: 'degree', title: 'مقطع' },
          { key: 'y', title: 'ورودی' }, { key: 'course_code', title: 'کد درس' },
          { key: 'course_title', title: 'نام درس' }, { key: 'total_attempts', title: 'تکل تلاش' },
          { key: 'failed_count', title: 'تکرار مردودی' }, { key: 'current_term', title: 'ترم جاری' },
          { key: 'last_grade', title: 'آخرین نمره' },
        ],
        from,
        [
          sql`s.status = 'ACTIVE'`,
          sql`ce."status" IN ('REGISTERED', 'PENDING_COUNCIL', 'WAITLISTED')`,
          ...(term ? [sql`t."termCode" = ${term}`] : []),
          ...studentWhere(f),
        ],
        cols,
        sql`ORDER BY failed_count DESC, last_grade ASC NULLS LAST`,
        f,
        sql`s."studentCode", u."firstName", u."lastName", m.name, d.title, s."entryYear", c.code, c.title, t."termCode", h.total_attempts, h.failed_count, h.last_grade`,
      );
      r.summary = `${r.total.toLocaleString('fa-IR')} درس بار سوم (مردودی از کل سابقه) — ${term ? `اخذ در ترم ${term}` : 'اخذ در همه ترم‌ها'}`;
      return r;
    }

    // ── دانش‌آموختگان / ورودی‌ها / عدم مراجعه / انتقالی / میهمان ──
    case 'graduates':
      return studentListReport(
        [
          { key: 'code', title: 'شماره دانشجویی' }, { key: 'name', title: 'نام' },
          { key: 'nc', title: 'کد ملی' }, { key: 'major', title: 'رشته' },
          { key: 'degree', title: 'مقطع' }, { key: 'y', title: 'ورودی' },
        ],
        [sql`s.status = 'GRADUATED'`], f,
      );
    case 'entries': {
      const years = await db.execute<{ y: number }>(sql`SELECT DISTINCT "entryYear" AS y FROM students WHERE ("universityId" = ${f.universityId} OR "universityId" IS NULL) ORDER BY 1 DESC LIMIT 1`);
      const y = f.entryYear || Number(years.rows[0]?.y ?? 0);
      const r = await studentListReport(
        [
          { key: 'code', title: 'شماره دانشجویی' }, { key: 'name', title: 'نام' },
          { key: 'major', title: 'رشته' }, { key: 'degree', title: 'مقطع' }, { key: 'st', title: 'وضعیت' },
        ],
        [sql`s."entryYear" = ${y}`], f,
      );
      r.summary = `ورودی ${y} — ${r.total.toLocaleString('fa-IR')} نفر`;
      return r;
    }
    case 'noshow':
      return studentListReport(
        [
          { key: 'code', title: 'شماره دانشجویی' }, { key: 'name', title: 'نام' },
          { key: 'nc', title: 'کد ملی' }, { key: 'major', title: 'رشته' },
          { key: 'degree', title: 'مقطع' }, { key: 'y', title: 'ورودی' },
        ],
        [sql`s.status = 'NO_SHOW'`], f,
      );
    case 'transfers': {
      // Get transfer/guest students with the term they attended as guest/transfer
      const data = await db.execute<Record<string, unknown>>(sql`
        SELECT s."studentCode" AS code, u."firstName" || ' ' || u."lastName" AS name,
          u."nationalCodeEnc" AS nc, m.name AS major, d.title AS degree, s."entryYear" AS y,
          s.status AS st,
          sts."termCode" AS guest_transfer_term,
          sts."statusTitle" AS guest_transfer_status
        FROM students s JOIN users u ON u.id = s."userId"
          LEFT JOIN majors m ON m.id = s."majorId"
          LEFT JOIN degree_level_configs d ON d.id = s."degreeLevelId"
          LEFT JOIN student_term_states sts ON sts."studentId" = s.id
            AND (sts."normalizedStatusTitle" ILIKE '%میهمان%' OR sts."normalizedStatusTitle" ILIKE '%انتقال%' OR sts."statusTitle" ILIKE '%میهمان%' OR sts."statusTitle" ILIKE '%انتقال%')
        WHERE s.status IN ('TRANSFERRED', 'GUEST') AND ${sql.join(studentWhere(f), sql` AND `)}
        ORDER BY s."studentCode"`);
      const total = data.rows.length;
      return {
        columns: [
          { key: 'code', title: 'شماره دانشجویی' }, { key: 'name', title: 'نام' },
          { key: 'nc', title: 'کد ملی' }, { key: 'major', title: 'رشته' },
          { key: 'degree', title: 'مقطع' }, { key: 'y', title: 'ورودی' },
          { key: 'st', title: 'وضعیت کلی' }, { key: 'guest_transfer_term', title: 'ترم میهمانی/انتقال' },
          { key: 'guest_transfer_status', title: 'وضعیت ترم' },
        ],
        rows: data.rows.map(x => ({ ...x, nc: typeof x.nc === 'string' && isPiiCiphertext(x.nc) ? safeDecrypt(x.nc) : x.nc, st: faStatus(x.st) })),
        total, page: 1, per: total || 1, totalPages: 1,
        summary: `${total.toLocaleString('fa-IR')} دانشجو میهمان/انتقالی`,
      };
    }

    // ── گزارش شهریه / تراکنش‌های مالی ترم ──
    // 🔒 واژگان کانونی دفتر کل (ledger-balance.ts): این گزارش پیش‌تر روی نوع
    //    تراکنشِ **ناموجود** 'DEBIT' ساخته شده بود (در CHECK دیتابیس نیست) ⇒
    //    ستون بستانکار همیشه ۰ و «مانده» بی‌معنا/معکوس می‌شد.
    case 'tuition': {
      const termCond = term ? sql`AND t."termCode" = ${term}` : sql``;
      const studentConds = sql.join(studentWhere(f), sql` AND `);
      const debtIn = sql`sl."transactionType" IN (${sql.join(DEBT_LEDGER_TYPES.map(t => sql`${t}`), sql`, `)})`;
      const creditIn = sql`sl."transactionType" IN (${sql.join(CREDIT_LEDGER_TYPES.map(t => sql`${t}`), sql`, `)})`;
      /** ستون‌های پایه + «ستون‌های بیشتر» (مشخصات هویتی/تحصیلی/سازمانی) */
      const baseColumns: ReportColumn[] = [
        { key: 'code', title: 'شماره دانشجویی' }, { key: 'name', title: 'نام' },
        { key: 'major', title: 'رشته' }, { key: 'degree', title: 'مقطع' },
        { key: 'debt', title: 'بدهی (ریال)' }, { key: 'credit', title: 'اعتبار (ریال)' },
        { key: 'balance', title: 'مانده (ریال)' }, { key: 'txCount', title: 'تراکنش' },
      ];
      const extras = resolveExtraColumns('tuition', f.extraCols, baseColumns);
      const baseSelect = sql`s."studentCode" AS code, u."firstName" || ' ' || u."lastName" AS name,
          m.name AS major, d.title AS degree,
          COALESCE(SUM(CASE WHEN ${debtIn} THEN sl.amount ELSE 0 END), 0)::int AS debt,
          COALESCE(SUM(CASE WHEN ${creditIn} THEN sl.amount ELSE 0 END), 0)::int AS credit,
          (COALESCE(SUM(CASE WHEN ${debtIn} THEN sl.amount ELSE 0 END), 0)
            - COALESCE(SUM(CASE WHEN ${creditIn} THEN sl.amount ELSE 0 END), 0))::int AS balance,
          COUNT(sl.id)::int AS txCount`;
      const groupBy = appendExtraGroupBy(sql`s."studentCode", u."firstName", u."lastName", m.name, d.title`, extras);
      const data = await db.execute<Record<string, unknown>>(sql`
        SELECT ${appendExtraSelect(baseSelect, extras)}
        FROM students s JOIN users u ON u.id = s."userId"
          LEFT JOIN majors m ON m.id = s."majorId"
          LEFT JOIN degree_level_configs d ON d.id = s."degreeLevelId"
          ${orgJoins(extras)}
          LEFT JOIN student_ledger sl ON sl."studentId" = s.id
          LEFT JOIN academic_terms t ON t.id = sl."termId"
        WHERE s.status = 'ACTIVE' AND ${studentConds} ${termCond}
        GROUP BY ${groupBy}
        ORDER BY balance DESC`);
      const total = data.rows.length;
      const totalDebt = data.rows.reduce((a, x) => a + Number(x.debt), 0);
      const totalCredit = data.rows.reduce((a, x) => a + Number(x.credit), 0);
      return {
        columns: [...baseColumns, ...extraColumnDefs(extras)],
        rows: extras.length ? applyExtraLabels(data.rows, extras) : data.rows,
        total, page: 1, per: total || 1, totalPages: 1,
        summary: `جمع بدهی: ${totalDebt.toLocaleString('fa-IR')} ریال — جمع اعتبار: ${totalCredit.toLocaleString('fa-IR')} ریال (بر پایهٔ واژگان کانونی دفتر کل)`,
      };
    }

    // ── گزارش پاسخ‌های طرح پایش ──
    case 'payesh': {
      const uniCond = f.universityId ? sql`AND o."universityId" = ${f.universityId}` : sql``;
      const termCond = term ? sql`AND t."termCode" = ${term}` : sql``;
      const data = await db.execute<Record<string, unknown>>(sql`
        SELECT f.id AS fid, f.title AS form_title,
          q.id AS qid, q.text AS question,
          COUNT(r.id)::int AS responses,
          CASE WHEN q.type = 'SCALE' THEN ROUND(AVG(CASE WHEN qo.value IS NOT NULL THEN qo.value END), 1)::text ELSE NULL END AS avg_score
        FROM evaluation_periods p
          JOIN evaluation_forms f ON f."periodId" = p.id
          JOIN evaluation_questions q ON q."formId" = f.id
          LEFT JOIN question_options qo ON qo."questionId" = q.id
          LEFT JOIN evaluation_responses r ON r."questionId" = q.id AND r."selectedOptionId" = qo.id
          LEFT JOIN course_offerings o ON o.id = r."offeringId"
          LEFT JOIN academic_terms t ON t.id = o."termId"
        WHERE 1=1 ${termCond} ${uniCond}
        GROUP BY f.id, f.title, q.id, q.text, q.type
        ORDER BY f.id, q.id`);
      const total = data.rows.length;
      return {
        columns: [
          { key: 'form_title', title: 'فرم' }, { key: 'question', title: 'سؤال' },
          { key: 'responses', title: 'پاسخ‌ها' }, { key: 'avg_score', title: 'میانگین نمره' },
        ],
        rows: data.rows, total, page: 1, per: total || 1, totalPages: 1,
        summary: `${total.toLocaleString('fa-IR')} سؤال پایش`,
      };
    }

    // ── دانشجویان واجد شرایط آزمون جامع ──
    case 'jame': {
      const data = await db.execute<Record<string, unknown>>(sql`
        SELECT s."studentCode" AS code, u."firstName" || ' ' || u."lastName" AS name,
          m.name AS major, d.title AS degree, s."entryYear" AS y,
          COUNT(DISTINCT e."offeringId")::int AS courses_passed,
          ROUND(AVG(CASE WHEN e."gradeStatus" = 'FINALIZED' AND e."gradeValue"::text ~ '^[0-9]+(\\.[0-9]+)?$' THEN e."gradeValue"::numeric END), 2) AS avg
        FROM students s JOIN users u ON u.id = s."userId"
          LEFT JOIN majors m ON m.id = s."majorId"
          LEFT JOIN degree_level_configs d ON d.id = s."degreeLevelId"
          LEFT JOIN enrollments e ON e."studentId" = s.id AND e."gradeStatus" = 'FINALIZED' AND e."gradeValue"::text ~ '^[0-9]+(\\.[0-9]+)?$' AND e."gradeValue"::numeric >= 14
        WHERE s.status = 'ACTIVE'
          AND (d.code ~* '(PHD|دکتری تخصصی)' OR d.id IN (SELECT id FROM degree_level_configs WHERE code ILIKE 'SAMA-%' AND title ILIKE '%دکتري تخصص%'))
          AND ${sql.join(studentWhere(f), sql` AND `)}
        GROUP BY s."studentCode", u."firstName", u."lastName", m.name, d.title, s."entryYear"
        HAVING COUNT(DISTINCT e."offeringId") >= 10
          AND ROUND(AVG(CASE WHEN e."gradeStatus" = 'FINALIZED' AND e."gradeValue"::text ~ '^[0-9]+(\\.[0-9]+)?$' THEN e."gradeValue"::numeric END), 2) >= 16
        ORDER BY avg DESC`);
      const total = data.rows.length;
      return {
        columns: [
          { key: 'code', title: 'شماره دانشجویی' }, { key: 'name', title: 'نام' },
          { key: 'major', title: 'رشته' }, { key: 'degree', title: 'مقطع' },
          { key: 'y', title: 'ورودی' }, { key: 'courses_passed', title: 'درس قبول' },
          { key: 'avg', title: 'میانگین' },
        ],
        rows: data.rows, total, page: 1, per: total || 1, totalPages: 1,
        summary: `${total.toLocaleString('fa-IR')} دانشجو واجد شرایط جامع`,
      };
    }

    // ── مدارک دانشجو ──
    case 'docs': {
      const data = await db.execute<Record<string, unknown>>(sql`
        SELECT s."studentCode" AS code, u."firstName" || ' ' || u."lastName" AS name,
          m.name AS major, d.title AS degree, s.status AS st,
          COUNT(sd.id)::int AS doc_count,
          COUNT(DISTINCT sd."categoryId")::int AS cat_count
        FROM students s JOIN users u ON u.id = s."userId"
          LEFT JOIN majors m ON m.id = s."majorId"
          LEFT JOIN degree_level_configs d ON d.id = s."degreeLevelId"
          LEFT JOIN student_documents sd ON sd."personUserId" = u.id
        WHERE s.status = 'ACTIVE' AND ${sql.join(studentWhere(f), sql` AND `)}
        GROUP BY s."studentCode", u."firstName", u."lastName", m.name, d.title, s.status
        ORDER BY doc_count ASC`);
      const total = data.rows.length;
      const noDoc = data.rows.filter(r => Number(r.doc_count) === 0).length;
      return {
        columns: [
          { key: 'code', title: 'شماره دانشجویی' }, { key: 'name', title: 'نام' },
          { key: 'major', title: 'رشته' }, { key: 'degree', title: 'مقطع' },
          { key: 'doc_count', title: 'تعداد مدرک' }, { key: 'cat_count', title: 'دسته مدرک' },
        ],
        rows: data.rows, total, page: 1, per: total || 1, totalPages: 1,
        summary: `${total.toLocaleString('fa-IR')} پرونده فعال — ${noDoc.toLocaleString('fa-IR')} بدون مدرک`,
      };
    }

    default: {
      // ── گزارش‌های دفتر کلِ دوطرفه (r-gl) ──
      // تراز آزمایشی و صورت سود و زیان «گردشِ یک دوره»اند و بدون نیمسال
      // بی‌معنا می‌شوند؛ ترازنامه «تا تاریخ» است و نیمسال الزامی ندارد.
      if (kind === 'gl-trial-balance' || kind === 'gl-income-statement') {
        if (!term) {
          return {
            columns: [], rows: [], total: 0, page: 1, per: PER, totalPages: 1,
            summary: 'برای این گزارش انتخاب نیمسال الزامی است؛ ابتدا نیمسال را انتخاب و گزارش را دوباره اجرا کنید.',
          };
        }
      }
      // واگذاری به ماژول‌های خانواده‌ها (r-*.ts) — اولین پاسخی که null نیست
      const delegated =
        (await runClass(kind, f)) ??
        (await runCouncilLetters(kind, f)) ??
        (await runEduProbation(kind, f)) ??
        (await runEduRoster(kind, f)) ??
        (await runEduSchedule(kind, f)) ??
        (await runExam(kind, f)) ??
        (await runFinance(kind, f)) ??
        (await runFinanceStatements(kind, f)) ??
        (await runGl(kind, f)) ??
        (await runStaff(kind, f)) ??
        (await runProfClass(kind, f)) ??
        (await runStatusOps(kind, f)) ??
        (await runThesis(kind, f)) ??
        (await runCollect(kind, f));
      if (delegated) return delegated;
      return { columns: [], rows: [], total: 0, page: 1, per: PER, totalPages: 1 };
    }
  }
  } catch (e: unknown) {
    // لاگ تشخیصی سمت سرور — استک کامل برای ریشه‌یابی خطا‌های نامرئی کلاینت
    console.error(`[runReport:${kind}]`, e instanceof Error ? e.message : String(e));
    throw e;
  }
}

/** سقف ردیف‌های چاپ/خروجی — بالاتر از این، سند چاپی مرورگر را قفل می‌کند. */
const PRINT_MAX_ROWS = 10_000;
/** اندازهٔ صفحهٔ داخلی برای «همهٔ ردیف‌ها» — کمتربودنش = رفت‌وبرگشت بیشتر. */
const FETCH_PAGE_SIZE = 500;

/**
 * جمع‌آوری همهٔ ردیف‌های گزارش در یک مسیر مشترک (چاپ و CSV از همین می‌خورند).
 * با `pageSize` بزرگ، برای ۵٬۰۰۰ ردیف به‌جای ۱۰۰ اجرای ۵۰ردیفی، ۱۰ اجرا لازم است.
 */
async function collectReportRows(kind: string, f: ReportFilters, maxRows: number) {
  const first = await runReport(kind, { ...f, page: 1, pageSize: FETCH_PAGE_SIZE });
  const all = [...first.rows];
  const maxPages = Math.min(first.totalPages, Math.ceil(maxRows / FETCH_PAGE_SIZE));
  for (let p = 2; p <= maxPages && all.length < maxRows; p += 1) {
    const r = await runReport(kind, { ...f, page: p, pageSize: FETCH_PAGE_SIZE });
    if (!r.rows.length) break;
    all.push(...r.rows);
  }
  // 🔒 «کلِ قابل‌انتظار» = ماکسیممِ totalِ گزارش و totalِ پیش از سقفِ ماژول.
  //    قبلاً سقفِ چنده‌ترمی total را هم بریده بود و `truncated` هرگز true نمی‌شد.
  const expected = Math.max(Number(first.expectedTotal ?? first.total) || 0, Number(first.total) || 0);
  return {
    columns: first.columns,
    rows: all.slice(0, maxRows),
    total: first.total,
    expectedTotal: expected,
    truncated: Boolean(first.truncated) || expected > Math.min(all.length, maxRows),
    totals: first.totals,
    summary: first.summary,
  };
}

/**
 * ثبت ممیزی غیرحساس برای هر خروجی/چاپ گزارش.
 * فقط دامنهٔ دانشگاه، نوع گزارش، قالب، شمارش ردیف‌ها/ستون‌ها و نسخه ثبت می‌شود؛
 * هیچ فیلتر یا مقدار شخصی (کد ملی، فهرست دانشجو، جست‌وجو و…) وارد ممیزی نمی‌شود.
 * خطای ممیزی خروجی را متوقف می‌کند تا هیچ فایلی بی‌ردپا بیرون نرود.
 */
async function auditReportExport(params: {
  actorUserId: number;
  universityId: number;
  kind: string;
  format: ReportExportFormat;
  rowCount: number;
  total: number;
  truncated: boolean;
  columnCount: number;
  version?: string;
}): Promise<void> {
  const details = buildReportExportAuditDetails({
    universityId: params.universityId,
    kind: params.kind,
    format: params.format,
    rowCount: params.rowCount,
    total: params.total,
    truncated: params.truncated,
    columnCount: params.columnCount,
    version: params.version,
  });
  try {
    await db.transaction(async tx => {
      await appendAudit(tx, {
        actorUserId: params.actorUserId,
        action: REPORT_EXPORT_ACTION,
        entityType: 'report',
        entityId: null,
        details: JSON.stringify(details),
      });
    });
  } catch (e) {
    console.error('[report-export:audit]', e instanceof Error ? e.message : String(e));
    throw new Error('ثبت ممیزی خروجی گزارش ناموفق بود.');
  }
}

/**
 * همهٔ ردیف‌های گزارش برای سند چاپی.
 * ⚠ چرا این اکشن و نه خودِ CSV؟ خروجی CSV مقادیر **قالب‌بندی‌شده** (رشته)
 * را برمی‌گرداند و `ReportPrint` برای مبلغ/تاریخ به مقدار خام و `format`
 * ستون نیاز دارد؛ ضمناً CSV سقف و پیام بریدگی نداشت. اینجا ردیف خام
 * با سقف ۱۰٬۰۰۰ و `truncated` برمی‌گردد و همان داده در کلاینت برای
 * CSV هم قابل استفاده است.
 */
export async function fetchReportForPrint(kind: string, f: ReportFilters) {
  const user = await requireRole(ROLES);
  await assertReportPermission(kind);
  const uni = await getCurrentUniversity().catch(() => null);
  if (!isRealUniversityId(uni?.id)) {
    return { columns: [], rows: [], total: 0, truncated: false, totals: undefined, summary: undefined };
  }
  const data = await collectReportRows(kind, { ...f, universityId: uni.id }, PRINT_MAX_ROWS);
  await auditReportExport({
    actorUserId: user.id,
    universityId: uni.id,
    kind,
    format: 'print',
    rowCount: data.rows.length,
    total: data.total,
    truncated: data.truncated,
    columnCount: data.columns.length,
    version: REPORT_EXPORT_VERSION,
  });
  return data;
}

/**
 * ثبت ممیزی چاپِ صفحهٔ جاری (وقتی نتیجه کهنه است و واکشی کامل انجام نمی‌شود).
 * آمار ورودی فقط برای گزارش ممیزی است و به سقف‌های مجاز محدود می‌شود؛ داده‌ای
 * از گزارش به کلاینت یا از کلاینت به کوئری منتقل نمی‌شود.
 */
export async function auditReportPrintExport(
  kind: string,
  stats?: { rowCount?: number; total?: number; truncated?: boolean; columnCount?: number },
): Promise<void> {
  const user = await requireRole(ROLES);
  await assertReportPermission(kind);
  const uni = await getCurrentUniversity().catch(() => null);
  if (!isRealUniversityId(uni?.id)) return;
  const clampCount = (v: unknown, max: number): number => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.min(Math.trunc(n), max) : 0;
  };
  await auditReportExport({
    actorUserId: user.id,
    universityId: uni.id,
    kind,
    format: 'print',
    rowCount: clampCount(stats?.rowCount, PRINT_MAX_ROWS),
    total: clampCount(stats?.total, Number.MAX_SAFE_INTEGER),
    truncated: Boolean(stats?.truncated),
    columnCount: clampCount(stats?.columnCount, 500),
    version: REPORT_EXPORT_VERSION,
  });
}

export type ReportExportOptions = {
  format?: ReportExportFormat;
  columns?: string[];
  title?: string;
  includeSignatures?: boolean;
  version?: string;
};

export type ReportExportResult = {
  /** سازگاری عقب‌رو: عنوان/سلول‌های بدون نقل‌قول (متن‌ها گارد فرمول دارند) */
  header: string[];
  lines: string[][];
  total: number;
  truncated: boolean;
  format: ReportExportFormat;
  /** محتوای آمادهٔ فایل/نمای چاپی (CSV با BOM، صفحه‌گستردهٔ XML یا HTML) */
  content: string;
  filename: string;
  mimeType: string;
  meta: ReportExportMeta;
};

/**
 * خروجی چندقالبی گزارش — از همان مسیر «همهٔ ردیف‌ها» (سقف ۱۰٬۰۰۰) استفاده
 * می‌کند و برای CSV، صفحه‌گستردهٔ XLS و نمای چاپی HTML خروجی می‌سازد.
 */
export async function exportReport(
  kind: string,
  f: ReportFilters,
  options: ReportExportOptions = {},
): Promise<ReportExportResult> {
  const user = await requireRole(ROLES);
  await assertReportPermission(kind);
  const formatRaw = options.format ?? 'csv';
  if (!isReportExportFormat(formatRaw)) throw new Error('فرمت خروجی نامعتبر است');
  if (!(REPORT_EXPORT_FORMATS as readonly string[]).includes(formatRaw)) throw new Error('فرمت خروجی نامعتبر است');
  const format: ReportExportFormat = formatRaw;
  const uni = await getCurrentUniversity().catch(() => null);
  // 🔒 همان گارد fail-closed مسیر جدول؛ وگرنه خروجی می‌توانست دادهٔ
  //    همهٔ دانشگاه‌ها را برگرداند (در مسیر خروجی مقدار جانشین falsy می‌شد و
  //    شرط‌های دانشگاه کلاً حذف می‌شدند).
  if (!isRealUniversityId(uni?.id)) {
    const generatedAt = new Date();
    const meta = buildReportExportMeta({
      title: options.title ?? kind,
      kind,
      version: options.version ?? REPORT_EXPORT_VERSION,
      generatedAt,
      rowCount: 0,
      total: 0,
      truncated: false,
      signers: [],
    });
    return {
      header: [],
      lines: [],
      total: 0,
      truncated: false,
      format,
      content: '',
      filename: safeExportFilename(`report-${kind}`, format, generatedAt),
      mimeType: exportFormatMimeType(format),
      meta,
    };
  }

  const data = await collectReportRows(kind, { ...f, universityId: uni.id }, PRINT_MAX_ROWS);
  const allColumns = data.columns;
  const requestedColumns = Array.isArray(options.columns)
    ? options.columns.map(k => String(k))
    : undefined;
  const columns = selectReportColumns(allColumns, requestedColumns);
  // 🔒 اگر کاربر ستون‌هایی فرستاده ولی هیچ‌کدام معتبر نبود، هرگز به «همهٔ
  //    ستون‌ها» برنگرد (ممکن است شامل ستون‌های حساسِ پنهان‌شده باشد).
  if (requestedColumns && requestedColumns.length > 0 && columns.length === 0 && allColumns.length > 0) {
    throw new Error('ستون انتخاب‌شده برای خروجی معتبر نیست.');
  }

  const brand = await getReportPrintBrand(
    reportCenter(kind) === 'finance' ? 'finance-report' : 'edu-report',
    uni.id,
  ).catch(() => ({ universityTitle: 'سامانه جامع آفاق', universityLogoUrl: '', signers: [] as string[] }));
  const signers =
    options.includeSignatures === false
      ? []
      : brand.signers.length
        ? brand.signers
        : [...DEFAULT_EXPORT_SIGNERS];

  const generatedAt = new Date();
  const meta = buildReportExportMeta({
    title: options.title?.trim() || `گزارش ${kind}`,
    kind,
    version: options.version || REPORT_EXPORT_VERSION,
    generatedAt,
    universityTitle: brand.universityTitle,
    rowCount: data.rows.length,
    total: data.total,
    truncated: data.truncated,
    signers,
  });

  let content: string;
  if (format === 'csv') {
    content = buildReportCsv(columns, data.rows);
  } else if (format === 'xls') {
    content = buildSpreadsheetXml({ columns, rows: data.rows, meta, totals: data.totals });
  } else {
    content = buildReportPrintHtml({
      columns,
      rows: data.rows,
      meta,
      totals: data.totals,
      summary: data.summary,
    });
  }

  await auditReportExport({
    actorUserId: user.id,
    universityId: uni.id,
    kind,
    format,
    rowCount: data.rows.length,
    total: data.total,
    truncated: data.truncated,
    columnCount: columns.length,
    version: meta.version,
  });

  return {
    header: columns.map(c => csvCellValue(c.title)),
    lines: data.rows.map(row => columns.map(c => csvCellValue(row[c.key], c.format))),
    total: data.total,
    truncated: data.truncated,
    format,
    content,
    filename: safeExportFilename(`report-${kind}`, format, generatedAt),
    mimeType: exportFormatMimeType(format),
    meta,
  };
}
