/**
 * نگاشتِ «ستون‌های بیشتر» به SQL — فقط سمت سرور.
 *
 * کلید/عنوان/قالب از `report-extra-columns.ts` (مشترک با کلاینت) می‌آید و
 * این‌جا فقط ستون SQL هر کلید تعریف می‌شود. همهٔ عبارت‌ها با نام‌های مستعارِ
 * متعارفِ گزارش‌ها نوشته شده‌اند:
 *   s = students · u = users · m = majors · d = degree_level_configs
 *   fc = faculties · dp = departments
 * پس هر گزارشی که این جدول‌ها را با همین نام‌ها join کرده باشد می‌تواند از
 * `resolveExtraColumns` استفاده کند.
 */
import { sql } from 'drizzle-orm';
import type { ExtraColumnDef } from './report-extra-columns';
import { extraColumnsFor, ROSTER_EXTRA_COLUMNS } from './report-extra-columns';
import { STUDENT_STATUS_FA, quotaFa } from '@/lib/student-labels';

type Sql = ReturnType<typeof sql>;

export type ResolvedExtraColumn = ExtraColumnDef & { expr: Sql };

/** عبارت SQL (بدون alias) هر کلید اختیاری */
const SQL_EXPR: Record<string, Sql> = {
  // ── users ──
  nc: sql`u."nationalCodeEnc"`,
  fatherName: sql`u."fatherName"`,
  gender: sql`u.gender`,
  mobile: sql`u.mobile`,
  email: sql`u.email`,
  birthDate: sql`u."birthDate"`,
  birthCertNo: sql`u."birthCertNo"`,
  placeOfBirth: sql`u."placeOfBirth"`,
  address: sql`u.address`,
  postalCode: sql`u."postalCode"`,

  // ── students ──
  st: sql`s.status`,
  y: sql`s."entryYear"`,
  entryTerm: sql`s."entryTerm"`,
  entryDate: sql`s."entryDate"`,
  currentTermNo: sql`s."currentTermNo"`,
  totalAverage: sql`s."totalAverage"`,
  totalTakenUnits: sql`s."totalTakenUnits"`,
  totalPassedUnits: sql`s."totalPassedUnits"`,
  totalFailedUnits: sql`s."totalFailedUnits"`,
  studyingMode: sql`s."studyingMode"`,
  militaryStatus: sql`s."militaryStatus"`,
  quotaType: sql`s."quotaType"`,
  scholarshipType: sql`s."scholarshipType"`,
  admissionSource: sql`s."admissionSource"`,
  sanjeshFileNumber: sql`s."sanjeshFileNumber"`,
  nativeType: sql`s."nativeType"`,
  graduateDate: sql`s."graduateDate"`,
  eduEndYear: sql`s."eduEndYear"`,
  eduEndSemester: sql`s."eduEndSemester"`,

  // ── سازمان آموزشی ──
  faculty: sql`fc.name`,
  department: sql`dp.name`,
  majorCode: sql`m."majorCode"`,
  degreeCode: sql`d.code`,
};

/**
 * ستون‌های اختیاریِ درخواستیِ کاربر برای یک گزارش را به تعریف‌های SQL تبدیل
 * می‌کند. کلیدهای تکراری/ناشناخته/غیرمجاز برای آن گزارش حذف می‌شوند تا نه
 * خروجی دو ستون هم‌نام داشته باشد و نه کاربر بتواند ستون دلخواه تزریق کند.
 */
function resolveFromDefs(
  defs: ExtraColumnDef[],
  extraCols: string | undefined,
  existingColumns: { key: string }[],
): ResolvedExtraColumn[] {
  const allowed = new Map(defs.map(d => [d.key, d]));
  const seen = new Set(existingColumns.map(c => c.key));
  const out: ResolvedExtraColumn[] = [];
  for (const raw of String(extraCols ?? '').split(',')) {
    const key = raw.trim();
    if (!key || seen.has(key)) continue;
    const def = allowed.get(key);
    const expr = SQL_EXPR[key];
    if (!def || !expr) continue;
    seen.add(key);
    out.push({ ...def, expr });
  }
  return out;
}

export function resolveExtraColumns(
  kind: string,
  extraCols: string | undefined,
  existingColumns: { key: string }[],
): ResolvedExtraColumn[] {
  return resolveFromDefs(extraColumnsFor(kind), extraCols, existingColumns);
}

/**
 * نسخهٔ عمومی برای «فهرست دانشجویان» — چون همهٔ گزارش‌های این خانواده از
 * `studentListReport` می‌گذرند و همین فهرست مشترک را دارند، نیازی به دانستن
 * `kind` در عمق هلپر نیست.
 */
export function resolveRosterExtraColumns(
  extraCols: string | undefined,
  existingColumns: { key: string }[],
): ResolvedExtraColumn[] {
  return resolveFromDefs(ROSTER_EXTRA_COLUMNS, extraCols, existingColumns);
}

/** فهرست `expr AS "key"` برای افزودن به SELECT */
export function extraSelectList(extras: ResolvedExtraColumn[]): Sql {
  if (!extras.length) return sql``;
  return sql.join(extras.map(e => sql`${e.expr} AS ${sql.identifier(e.key)}`), sql`, `);
}

/** فهرست عبارت‌ها برای GROUP BY (گزارش‌های تجمیعی) */
export function extraGroupList(extras: ResolvedExtraColumn[]): Sql {
  if (!extras.length) return sql``;
  return sql.join(extras.map(e => e.expr), sql`, `);
}

/** SELECT پایه + ستون‌های اختیاری (با کاما) */
export function appendExtraSelect(base: Sql, extras: ResolvedExtraColumn[]): Sql {
  return extras.length ? sql`${base}, ${extraSelectList(extras)}` : base;
}

/** GROUP BY پایه + عبارت‌های ستون‌های اختیاری */
export function appendExtraGroupBy(base: Sql, extras: ResolvedExtraColumn[]): Sql {
  return extras.length ? sql`${base}, ${extraGroupList(extras)}` : base;
}

/**
 * تعریف ستون‌های خروجی برای ستون‌های اختیاری — برای افزودن به `columns`
 * گزارش. فقط وقتی از `report-helpers` ایمپورت تایپ می‌شود که چرخهٔ رانتایم
 * نسازد (type-only).
 */
export function extraColumnDefs(extras: ResolvedExtraColumn[]): {
  key: string;
  title: string;
  format?: ExtraColumnDef['format'];
}[] {
  return extras.map(e => ({ key: e.key, title: e.title, format: e.format }));
}

/**
 * جوین‌های لازم برای ستون‌های سازمانی — فقط اگر کاربر همان ستون را خواسته
 * باشد، تا گزارش‌های ساده سنگین نشوند. نیاز به alias `m` (majors) دارد.
 */
export function orgJoins(extras: ResolvedExtraColumn[]): Sql {
  const needFaculty = extras.some(e => e.key === 'faculty');
  const needDept = extras.some(e => e.key === 'department');
  return sql`${needFaculty ? sql` LEFT JOIN faculties fc ON fc.id = m."facultyId"` : sql``}${needDept ? sql` LEFT JOIN departments dp ON dp.id = m."departmentId"` : sql``}`;
}

/** کدهای خام را در ردیف‌ها به متن فارسی تبدیل می‌کند (وضعیت/جنسیت/سهمیه). */
export function applyExtraLabels(
  rows: Record<string, unknown>[],
  extras: ResolvedExtraColumn[],
): Record<string, unknown>[] {
  if (!extras.length) return rows;
  const labeled = extras.filter(e => e.label);
  if (!labeled.length) return rows;
  return rows.map(row => {
    const o = { ...row };
    for (const e of labeled) {
      const v = o[e.key];
      if (e.label === 'status') o[e.key] = STUDENT_STATUS_FA[String(v ?? '')] ?? (v ?? '—');
      else if (e.label === 'gender') o[e.key] = v === 'MALE' ? 'مرد' : v === 'FEMALE' ? 'زن' : '—';
      else if (e.label === 'quota') o[e.key] = quotaFa(String(v ?? ''));
    }
    return o;
  });
}
