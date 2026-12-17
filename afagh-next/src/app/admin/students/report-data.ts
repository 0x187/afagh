/**
 * ════════════════════════════════════════════════════════════════════════
 *  گزارش‌گیری از فهرست دانشجویان — منبعِ واحدِ کوئری
 *
 *  چرا جدا از `page.tsx`؟
 *    • همان شرط‌ها هم برای «پیش‌نمایش» (صفحه) و هم برای «خروجی CSV» (route)
 *      لازم است؛ اگر دو جا نوشته شود، دیر یا زود از هم جدا می‌شوند.
 *    • «اجرا» گیت دارد: تا وقتی کاربر `rep=1` نفرستد هیچ کوئری‌ای اجرا
 *      نمی‌شود (کاهش بار سیستم روی ۴۲هزار رکورد).
 * ════════════════════════════════════════════════════════════════════════
 */
import { sql, type SQL } from 'drizzle-orm';
import { db } from '@/db';
import { degree_level_configs, majors, students, users } from '@/db/schema';
import { escapeLikeChars, fullNameCond, toEnDigits } from '@/lib/persian-search';
import { maskMobile, maskNationalCode } from '@/lib/pii-mask';
import { studentStatusFa } from '@/lib/student-labels';

/** نقش‌هایی که اجازهٔ دیدن پروندهٔ دانشجو و در نتیجه این گزارش را دارند */
export const STUDENT_REPORT_ROLES = [
  'ADMIN',
  'EDU_EXPERT',
  'ARCHIVE_EXPERT',
  'MILITARY_OFFICER',
  'GRADUATEAFFAIRS',
] as const;
export const STUDENT_REPORT_PERMS = ['students:view_dossier'] as const;

export interface StudentReportFilters {
  /** سال ورود (مثلاً ۱۴۰۳) */
  year: number | null;
  /** نام رشته — عمداً «نام»، نه id: رکورد‌های تکراریِ majors نباید دانشجو را گم کنند */
  major: string | null;
  degreeLevelId: number | null;
  status: string | null;
  /** نام/نام خانوادگی/شماره دانشجویی/کد ملی */
  q: string | null;
}

export interface StudentReportRow {
  code: string | null;
  first: string | null;
  last: string | null;
  nc: string | null;
  major: string | null;
  degree: string | null;
  year: number | null;
  status: string | null;
  mobile: string | null;
}

export interface StudentReportResult {
  rows: StudentReportRow[];
  total: number;
  /** توضیح خوانا از فیلتر‌های اعمال‌شده */
  summary: string;
}

type SP = Record<string, unknown>;

const one = (sp: SP, key: string): string => {
  const v = sp[key];
  const s = Array.isArray(v) ? v[0] : v;
  return String(s ?? '').trim();
};

export function parseStudentReportFilters(sp: SP): StudentReportFilters {
  const yearRaw = toEnDigits(one(sp, 'rep_year')).replace(/[^\d]/g, '');
  const degRaw = toEnDigits(one(sp, 'rep_degree')).replace(/[^\d]/g, '');
  const status = one(sp, 'rep_status').toUpperCase().replace(/[^A-Z_]/g, '');
  return {
    year: /^\d{4}$/.test(yearRaw) ? Number(yearRaw) : null,
    major: one(sp, 'rep_major').slice(0, 160) || null,
    degreeLevelId: /^\d{1,4}$/.test(degRaw) && Number(degRaw) > 0 ? Number(degRaw) : null,
    status: status && status !== 'ALL' ? status.slice(0, 24) : null,
    q: one(sp, 'rep_q').slice(0, 60) || null,
  };
}

/** آیا کاربر «اجرای گزارش» را زده است؟ (بدون این، هیچ کوئری‌ای اجرا نمی‌شود) */
export function reportWasRun(sp: SP): boolean {
  return one(sp, 'rep') === '1';
}

/** شرط‌های مشترکِ پیش‌نمایش و خروجی */
function reportConds(
  f: StudentReportFilters,
  universityId: number | null,
  scopeMajorIds: number[] | null,
): SQL[] {
  const c: SQL[] = [];
  // 🔒 بدون دانشگاه معتبر هیچ ردیفی برنمی‌گردد (قبلاً undefined یعنی «همهٔ دانشگاه‌ها»)
  c.push(
    universityId && universityId > 0
      ? sql`${students.universityId} = ${universityId}`
      : sql`1 = 0`,
  );
  // دامنهٔ کارشناس آموزش: فقط رشته‌های مجاز
  if (scopeMajorIds) {
    c.push(
      scopeMajorIds.length
        ? sql`${students.majorId} IN (${sql.join(scopeMajorIds.map(id => sql`${id}`), sql`, `)})`
        : sql`1 = 0`,
    );
  }
  if (f.year) c.push(sql`${students.entryYear} = ${f.year}`);
  if (f.major) c.push(sql`${majors.name} = ${f.major}`);
  if (f.degreeLevelId) c.push(sql`${students.degreeLevelId} = ${f.degreeLevelId}`);
  if (f.status) c.push(sql`${students.status} = ${f.status}`);
  if (f.q) {
    const like = `%${escapeLikeChars(toEnDigits(f.q))}%`;
    // نام + نام خانوادگی با هم، هر ترتیبی، و پسوندِ فامیل
    const nameCond = fullNameCond(users.firstName, users.lastName, f.q) ?? sql`1 = 0`;
    c.push(
      sql`(${nameCond} OR ${students.studentCode} ILIKE ${like} ESCAPE '\\' OR ${users.nationalCode} ILIKE ${like} ESCAPE '\\')`,
    );
  }
  return c;
}

const FROM = sql`FROM ${students}
  INNER JOIN ${users} ON ${users.id} = ${students.userId}
  LEFT JOIN ${majors} ON ${majors.id} = ${students.majorId}
  LEFT JOIN ${degree_level_configs} ON ${degree_level_configs.id} = ${students.degreeLevelId}`;

const SELECT_COLS = sql`
  ${students.studentCode} AS code,
  ${users.firstName} AS first,
  ${users.lastName} AS last,
  ${users.nationalCode} AS nc,
  ${majors.name} AS major,
  ${degree_level_configs.title} AS degree,
  ${students.entryYear} AS year,
  ${students.status} AS status,
  ${users.mobile} AS mobile`;

/** `db.execute` در درایور‌های مختلف شکل متفاوت دارد؛ اینجا یکسان می‌شود. */
function rowsOf<T>(res: unknown): T[] {
  if (Array.isArray(res)) return res as T[];
  const r = res as { rows?: T[] };
  return Array.isArray(r?.rows) ? r.rows : [];
}

function describeFilters(f: StudentReportFilters, degreeTitle?: string | null): string {
  const faYear = (y: number) => String(y).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
  const parts: string[] = [];
  if (f.year) parts.push(`ورودی ${faYear(f.year)}`);
  if (f.major) parts.push(`رشتهٔ «${f.major}»`);
  if (f.degreeLevelId) parts.push(`مقطع ${degreeTitle || 'انتخابی'}`);
  if (f.status) parts.push(`وضعیت ${studentStatusFa(f.status)}`);
  if (f.q) parts.push(`جست‌وجوی «${f.q}»`);
  return parts.length ? parts.join(' · ') : 'همهٔ دانشجویان این دانشگاه';
}

function maskReportRow(row: StudentReportRow): StudentReportRow {
  return {
    ...row,
    nc: maskNationalCode(row.nc),
    mobile: maskMobile(row.mobile),
  };
}

/**
 * اجرای گزارش. `limit` فقط روی پیش‌نمایش اثر دارد؛ خروجی CSV سقف جدا دارد.
 * نکته: پیش‌فرض ۲۰۰ ردیف تا صفحه روی ۴۲هزار رکورد کند نشود.
 */
export async function runStudentReport(
  f: StudentReportFilters,
  universityId: number | null,
  scopeMajorIds: number[] | null = null,
  limit = 200,
  degreeTitle?: string | null,
): Promise<StudentReportResult> {
  const conds = reportConds(f, universityId, scopeMajorIds);
  const where = sql`WHERE ${sql.join(conds, sql` AND `)}`;
  const cap = Math.min(Math.max(limit, 1), 5000);

  const [dataRes, countRes] = await Promise.all([
    db.execute(sql`SELECT ${SELECT_COLS} ${FROM} ${where}
      ORDER BY ${students.entryYear} DESC NULLS LAST, ${students.studentCode}
      LIMIT ${cap}`),
    db.execute(sql`SELECT count(*)::int AS n ${FROM} ${where}`),
  ]);

  const total = Number(rowsOf<{ n: number | string }>(countRes)[0]?.n ?? 0);
  return {
    rows: rowsOf<StudentReportRow>(dataRes).map(maskReportRow),
    total,
    summary: describeFilters(f, degreeTitle),
  };
}

/** گزینه‌های فیلتر: سال‌های ورود و نام رشته‌های یکتا (بدون تکرار) */
export async function getStudentReportOptions(universityId: number | null): Promise<{
  years: number[];
  majorNames: string[];
}> {
  const uniCond = universityId && universityId > 0 ? sql`${students.universityId} = ${universityId}` : sql`1 = 0`;
  const [yearRes, majorRes] = await Promise.all([
    db.execute(sql`SELECT DISTINCT ${students.entryYear} AS y FROM ${students}
      WHERE ${uniCond} AND ${students.entryYear} IS NOT NULL ORDER BY 1 DESC LIMIT 40`),
    db.execute(sql`SELECT DISTINCT ${majors.name} AS name FROM ${majors}
      INNER JOIN ${students} ON ${students.majorId} = ${majors.id}
      WHERE ${uniCond} AND ${majors.name} IS NOT NULL ORDER BY 1 LIMIT 500`),
  ]);
  return {
    years: rowsOf<{ y: number | string }>(yearRes)
      .map(r => Number(r.y))
      .filter(n => Number.isFinite(n) && n > 1300),
    majorNames: rowsOf<{ name: string }>(majorRes)
      .map(r => String(r.name ?? '').trim())
      .filter(Boolean),
  };
}

// ───────────────────────── خروجی CSV (Excel) ─────────────────────────

function csvCell(v: unknown): string {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * خروجی Excel-readable CSV با BOM (وگرنه Excel فارسی را «Ù†Ø§Ù…» نشان می‌دهد).
 * سقف ۵۰٬۰۰۰ ردیف — کل دانشگاه ۴۲هزار رکورد است، پس عملاً کامل است.
 */
export async function studentReportCsv(
  f: StudentReportFilters,
  universityId: number | null,
  scopeMajorIds: number[] | null = null,
): Promise<string> {
  const conds = reportConds(f, universityId, scopeMajorIds);
  const where = sql`WHERE ${sql.join(conds, sql` AND `)}`;
  const res = await db.execute(sql`SELECT ${SELECT_COLS} ${FROM} ${where}
    ORDER BY ${students.entryYear} DESC NULLS LAST, ${students.studentCode}
    LIMIT 50000`);
  const rows = rowsOf<StudentReportRow>(res);

  const header = [
    'شماره دانشجویی', 'نام', 'نام خانوادگی', 'کد ملی', 'مقطع', 'رشته', 'سال ورود', 'وضعیت', 'موبایل',
  ];
  const body = rows.map((r) => {
    const masked = maskReportRow(r);
    return [
      masked.code ?? '',
      masked.first ?? '',
      masked.last ?? '',
      masked.nc ?? '',
      masked.degree ?? '',
      masked.major ?? '',
      masked.year ?? '',
      studentStatusFa(masked.status),
      masked.mobile ?? '',
    ];
  });
  return `\uFEFF${[header, ...body].map(cells => cells.map(csvCell).join(',')).join('\r\n')}`;
}
