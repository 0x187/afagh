import type { ReportColumn, ReportFilters, ReportResult, ReportRow } from './report-helpers';
import { PER, joinAnd, paged, studentWhere } from './report-helpers';
import { applyExtraLabels, appendExtraSelect, extraColumnDefs, orgJoins, resolveExtraColumns } from './report-extra-sql';
import { sql } from 'drizzle-orm';
import { db } from '@/db';
import { CREDIT_LEDGER_TYPES, DEBT_LEDGER_TYPES, DISCOUNT_LEDGER_TYPES, PAID_LEDGER_TYPES, ledgerTypesCsv } from '@/lib/ledger-balance';
import { escapeLikeChars, fullNameCond } from '@/lib/persian-search';
import { requireRole } from '@/lib/auth';
import { faNum } from '@/lib/report-format';
import { loadLegacyFinancial, sumTotals, withBalance } from '@/app/admin/finance/reports/legacy-financial';

/**
 * عدد فارسی با جداکنندهٔ هزارگان — هم‌تراز با خروجی formatReportCell.
 * به‌جای `toLocaleString('fa-IR')` که به ICU محیط اجرا گره خورده و بین
 * سرور/بیلد ناسازگار است؛ «عدد en-US + faNum» در همهٔ محیط‌ها یکسان است.
 */
const faAmount = (n: number): string =>
  faNum(Math.round(Number(n) || 0).toLocaleString('en-US'));

/**
 * برچسبِ «نمایش N از M» برای فهرست‌های صفحه‌بندی‌شده.
 *
 * جمع‌ها روی کلِ مجموعهٔ فیلترشده محاسبه می‌شوند؛ این برچسب جلوی این توهم را
 * می‌گیرد که «جمع» باید با تعدادِ ردیف‌های دیده‌شده بخواند (fix d).
 */
const pagedNote = (r: ReportResult): string =>
  r.rows.length < r.total ? ` — نمایش ${faAmount(r.rows.length)} از ${faAmount(r.total)}` : '';

const ROLES = ['ADMIN', 'EDU_EXPERT', 'FINANCE_EXPERT', 'FINANCE', 'CASHIER'];

/**
 * شرطِ `IN` روی نوع تراکنش — فهرست‌ها از `ledger-balance.ts` (واژگان کانونی)
 * می‌آیند. تعریفِ محلیِ تازه ممنوع است: همین تکرار بود که `CREDIT` (پرداختیِ
 * دادهٔ مهاجرت) و زیرنوع‌های `TUITION_BATES_*` را از گزارش‌ها جا می‌انداخت و
 * «کل پرداختی» را برای دانشجویانِ مؤسسه‌های منحله صفر نشان می‌داد.
 *
 * ⚠ نامِ مستعار فقط از کدِ همین ماژول می‌آید (نه ورودی کاربر) ⇒ تزریق ممکن نیست.
 */
const typesIn = (alias: string, types: readonly string[]) =>
  sql.raw(`"${alias}"."transactionType" IN (${ledgerTypesCsv(types)})`);

const inTypes = (types: readonly string[]) => typesIn('sl', types);

const CHARGE = inTypes(DEBT_LEDGER_TYPES);
const DISC = inTypes(DISCOUNT_LEDGER_TYPES);
const PAID = inTypes(PAID_LEDGER_TYPES);
/**
 * طرفِ بستانکارِ سند = تخفیف‌ها + پرداخت‌ها (همان `CREDIT_LEDGER_TYPES`
 * کانونی، بدون تکرار). با `CHARGE` (بدهکار) مکملِ کاملِ ۲۰ نوعِ واژگان است؛
 * هر نوعی که در هیچ‌کدام نباشد در ستون «طبقه‌بندی‌نشده» می‌آید.
 */
const CREDIT = inTypes([...DISCOUNT_LEDGER_TYPES, ...PAID_LEDGER_TYPES]);
/** واژگانِ کاملِ کانونی — مبنای تشخیصِ نوعِ خارج از واژگان. */
const KNOWN_TXN_TYPES = [
  ...new Set<string>([...DEBT_LEDGER_TYPES, ...DISCOUNT_LEDGER_TYPES, ...PAID_LEDGER_TYPES]),
];
const KNOWN_TXN_CSV = ledgerTypesCsv(KNOWN_TXN_TYPES);

/** شرطِ «نوعِ خارج از واژگان» برای هر نامِ مستعار (فقط از کد می‌آید). */
const unmappedIn = (alias: string) =>
  sql.raw(`("${alias}"."transactionType" IS NULL OR "${alias}"."transactionType" NOT IN (${KNOWN_TXN_CSV}))`);

/** هر ردیفی که نه بدهکار است نه بستانکار — نباید بی‌صدا حذف شود. */
const UNCLASSIFIED = unmappedIn('sl');

/**
 * جمعِ دفترِ مالیِ یک دانشجو با **سقفِ تخفیف در سطح (دانشجو × ترم)**.
 *
 * ⚠ چرا LATERAL و نه JOIN + GROUP BY در بیرون؟ چون سقف باید *قبل از* جمعِ
 *   کلِ دوره اعمال شود: تخفیفِ هر ترم حداکثر به اندازهٔ شهریهٔ همان ترم است.
 *   اگر تخفیف را روی کلِ دوره جمع بزنیم، تخفیفِ اضافیِ یک ترم بدهیِ ترمِ دیگر
 *   را خنثی می‌کند و «مانده» کمتر از واقعیت درمی‌آید. همین قاعده در
 *   `ledgerCte()` صورت‌های مالی (r-finance-statements.ts) و در منبعِ
 *   `finance-balance` گزارش‌ساز (catalog/finance.ts) پیاده شده است.
 *
 * ستون‌های خروجی (با نامِ مستعارِ `sl`): charge، discount، paid، unmapped، txnCount.
 * اگر دانشجو هیچ ردیفِ دفتری نداشته باشد، یک ردیفِ صفر برمی‌گردد (رفتارِ
 * LEFT JOIN LATERAL با تجمیعِ بدون GROUP BY).
 */
function ledgerSumJoin(opts: { term?: string; uni?: number } = {}) {
  const termCond = opts.term
    ? sql`AND sl2."termId" = (SELECT id FROM academic_terms WHERE "termCode" = ${opts.term} LIMIT 1)`
    : sql``;
  const uniCond = opts.uni
    ? sql`AND (sl2."universityId" = ${opts.uni} OR sl2."universityId" IS NULL)`
    : sql``;
  return sql`LEFT JOIN LATERAL (
      SELECT
        COALESCE(SUM(t."charge"), 0)::bigint AS "charge",
        COALESCE(SUM(LEAST(t."discount", t."charge")), 0)::bigint AS "discount",
        COALESCE(SUM(t."paid"), 0)::bigint AS "paid",
        COALESCE(SUM(t."unmapped"), 0)::bigint AS "unmapped",
        COALESCE(SUM(t."txnCount"), 0)::int AS "txnCount"
      FROM (
        SELECT sl2."termId",
          COALESCE(SUM(sl2.amount) FILTER (WHERE ${typesIn('sl2', DEBT_LEDGER_TYPES)}), 0) AS "charge",
          COALESCE(SUM(sl2.amount) FILTER (WHERE ${typesIn('sl2', DISCOUNT_LEDGER_TYPES)}), 0) AS "discount",
          COALESCE(SUM(sl2.amount) FILTER (WHERE ${typesIn('sl2', PAID_LEDGER_TYPES)}), 0) AS "paid",
          COALESCE(SUM(sl2.amount) FILTER (WHERE ${unmappedIn('sl2')}), 0) AS "unmapped",
          COUNT(sl2.id)::int AS "txnCount"
        FROM student_ledger sl2
        WHERE sl2."studentId" = s.id ${termCond} ${uniCond}
        GROUP BY sl2."termId"
      ) t
    ) sl ON TRUE`;
}


export const CARDS = [
  { kind: 'tuition-tariff', icon: '💰', title: 'تعرفه تحصیلی', needsTerm: true },
  { kind: 'tuition-statement', icon: '🧾', title: 'صورت‌حساب شهریه دانشجو', needsTerm: true },
  // ── گزارش‌های پرداختی (هم‌ریخت با اسناد رسمی سما) ──
  { kind: 'total-payments', icon: '📊', title: 'گزارش کل پرداختی دانشجویان', needsTerm: true },
  { kind: 'student-payments', icon: '🧾', title: 'گزارش پرداختی دانشجویان (تفصیلی)', needsTerm: true },
  { kind: 'term-payments', icon: '💳', title: 'گزارش مبلغ پرداختی نیمسال', needsTerm: true },
  { kind: 'accounting-voucher', icon: '📑', title: 'سند حسابداری (دفتر روزنامه)', needsTerm: true },
  { kind: 'term-financial', icon: '📈', title: 'گزارش مالی نیمسال (تجمیعی)', needsTerm: true },
  // ── گزارش‌های مدیریتی تجمیعی شهریه ──
  { kind: 'tuition-overview', icon: '🧮', title: 'مدیریت کلان وضعیت شهریه (هر دانشجو)', needsTerm: true },
  { kind: 'tuition-faculty-detail', icon: '🏛️', title: 'تفصیلی مالی (دانشکده × مقطع)', needsTerm: true },
  { kind: 'semester-detail', icon: '🧾', title: 'گزارش تفصیلی مالی دانشجویان در نیمسال', needsTerm: true },
  { kind: 'semester-major-detail', icon: '📐', title: 'گزارش مالی نیمسال (رشته × نیمسال ورود)', needsTerm: true },
  { kind: 'faculty-financial', icon: '🏢', title: 'گزارش مالی دانشکده‌ها', needsTerm: true },
  { kind: 'major-financial', icon: '📚', title: 'گزارش مالی نیمسال (مقطع × رشته)', needsTerm: true },
];

/** برچسب فارسی نوع واریز — برای ستون «نوع پرداخت» */
const DEPOSIT_FA: Record<string, string> = {
  CASH: 'نقدی',
  ONLINE: 'آنلاین',
  CARD: 'کارت‌خوان',
  CHECK: 'چک',
  LOAN: 'وام',
  SPONSOR: 'حامی مالی',
  TRANSFER: 'انتقال بانکی',
};
/** روش/نوع پرداخت از transactionType وقتی depositType خالی است */
const TXN_FA: Record<string, string> = {
  PAYMENT: 'پرداخت',
  POS_PAYMENT: 'پرداخت کارت‌خوان',
  LOAN: 'وام',
  SPONSORSHIP: 'حمایت مالی',
};



/**
 * فرم رسمی سام `qSumTa` — «گزارش وضعیت مالی دانشکده و رشته تحصیلی در نیمسال».
 *
 * دانشگاهی که دانشجو را «در همان نیمسال» دارد، جدول `legacy_moshgel_enrollments`
 * است (معادل `dbo.moshgel` در UEMS) — نه صرفاً دفتر مالی. بههمین دلیل شمارش
 * دانشجو و مبالغ دقیقاً همان چیزی است که Procedure `SumTermAms_PerDanReshte`
 * چاپ میکند. تمام مبالغ بهصورت زنده از `student_ledger` جمع میشوند؛ جدول
 * moshgel فقط «عضویت دانشجو در نیمسال» را میدهد (دادهٔ ثبت‌نام، نه مبلغ ثابت).
 */
async function runQSumTa(f: ReportFilters, detailed: boolean, group: 'major' | 'faculty' = 'major'): Promise<ReportResult> {
  const facultyMode = group === 'faculty';
  const columns = [
    { key: 'code', title: 'کد' },
    ...(facultyMode
      ? [{ key: 'faculty', title: 'دانشکده' }]
      : [{ key: 'major', title: 'رشته' }]),
    { key: 'entry', title: 'ورودی', format: 'YEAR' as const },
    { key: 'students', title: 'تعداد دانشجو', format: 'NUMBER' as const },
    { key: 'variable', title: 'شهریه متغیر', format: 'AMOUNT' as const, pair: 'p1', line: 'top' as const },
    { key: 'fixed', title: 'شهریه ثابت', format: 'AMOUNT' as const, pair: 'p1', line: 'bottom' as const },
    { key: 'discVar', title: 'تخفیفات متغیر', format: 'AMOUNT' as const, pair: 'p2', line: 'top' as const },
    { key: 'discFixed', title: 'تخفیفات ثابت', format: 'AMOUNT' as const, pair: 'p2', line: 'bottom' as const },
    { key: 'discAmount', title: 'تخفیفات مبلغی', format: 'AMOUNT' as const, pair: 'p3', line: 'top' as const },
    { key: 'paid', title: 'پرداختی‌ها', format: 'AMOUNT' as const, pair: 'p3', line: 'bottom' as const },
    { key: 'loan', title: 'مساعده', format: 'AMOUNT' as const, pair: 'p4', line: 'top' as const },
    { key: 'subject', title: 'مبالغ موضوعی', format: 'AMOUNT' as const, pair: 'p4', line: 'bottom' as const },
    { key: 'debit', title: 'جمع بدهکار', format: 'AMOUNT' as const, pair: 'p5', line: 'top' as const },
    { key: 'credit', title: 'جمع بستانکار', format: 'AMOUNT' as const, pair: 'p5', line: 'bottom' as const },
    { key: 'debtBalance', title: 'مانده بدهکار', format: 'AMOUNT' as const },
    { key: 'creditBalance', title: 'مانده بستانکار', format: 'AMOUNT' as const },
  ];
  if (!f.term || !f.universityId) {
    return {
      columns, rows: [], total: 0, page: 1, per: PER, totalPages: 1,
      summary: !f.universityId
        ? 'دانشگاه فعال مشخص نیست؛ ابتدا دانشگاه خود را انتخاب کنید.'
        : 'برای اینreports ابتدا یک نیمسال را در فیلتر‌ها انتخاب کنید.',
    };
  }

  const res = await db.execute<{
    facultyCode: number; faculty: string; majorCode: number; major: string; entry: string;
    students: number; variable: string | number; fixed: string | number;
    discVar: string | number; discFixed: string | number; discAmount: string | number;
    paid: string | number; loan: string | number; subject: string | number;
  }>(sql`
    WITH me AS (
      SELECT "facultyCode", "majorCode", "entryCode", stno
      FROM legacy_moshgel_enrollments
      WHERE "termCode" = ${String(f.term)}
    ), fin AS (
      SELECT s."studentCode" AS stno,
        COALESCE(SUM(sl.amount) FILTER (WHERE sl."transactionType" = 'TUITION_VARIABLE'), 0) AS variable,
        COALESCE(SUM(sl.amount) FILTER (WHERE sl."transactionType" IN ('TUITION_FIXED', 'TUITION_CHARGE')), 0) AS fixed,
        COALESCE(SUM(sl.amount) FILTER (WHERE sl."transactionType" IN ('DISCOUNT_VARIABLE', 'TUITION_BATES_VARIABLE')), 0) AS "discVar",
        COALESCE(SUM(sl.amount) FILTER (WHERE sl."transactionType" IN ('DISCOUNT_FIXED', 'TUITION_BATES_FIXED')), 0) AS "discFixed",
        COALESCE(SUM(sl.amount) FILTER (WHERE sl."transactionType" IN ('TUITION_BATES', 'TUITION_BATES_AMOUNT', 'TUITION_ADJUST_INC')), 0) AS "discAmount",
        COALESCE(SUM(sl.amount) FILTER (WHERE sl."transactionType" IN ('PAYMENT', 'POS_PAYMENT', 'SPONSORSHIP', 'CREDIT')), 0) AS paid,
        COALESCE(SUM(sl.amount) FILTER (WHERE sl."transactionType" = 'LOAN'), 0) AS loan,
        (
          COALESCE(SUM(sl.amount) FILTER (WHERE sl."transactionType" IN ('TUITION_ADJUST_INC', 'SUBJECT_ADDITIVE')), 0)
          - COALESCE(SUM(sl.amount) FILTER (WHERE sl."transactionType" IN ('TUITION_ADJUST_DEC', 'SUBJECT_DEDUCTIVE')), 0)
        ) AS subject
      FROM student_ledger sl
      JOIN students s ON s.id = sl."studentId" AND s."universityId" = ${f.universityId}
      WHERE sl."universityId" = ${f.universityId}
        AND sl."termId" = (SELECT id FROM academic_terms
          WHERE "termCode" = ${String(f.term)} AND "universityId" = ${f.universityId}
          ORDER BY id DESC LIMIT 1)
      GROUP BY s."studentCode"
    )
    SELECT me."facultyCode", COALESCE(fc.title, 'نامشخص') AS faculty,
      me."majorCode", COALESCE(mj.title, 'نامشخص') AS major,
      me."entryCode" AS entry, COUNT(*)::int AS students,
      COALESCE(SUM(fin.variable), 0)::bigint AS variable,
      COALESCE(SUM(fin.fixed), 0)::bigint AS fixed,
      COALESCE(SUM(fin."discVar"), 0)::bigint AS "discVar",
      COALESCE(SUM(fin."discFixed"), 0)::bigint AS "discFixed",
      COALESCE(SUM(fin."discAmount"), 0)::bigint AS "discAmount",
      COALESCE(SUM(fin.paid), 0)::bigint AS paid,
      COALESCE(SUM(fin.loan), 0)::bigint AS loan,
      COALESCE(SUM(fin.subject), 0)::bigint AS subject
    FROM me
    LEFT JOIN fin ON fin.stno = me.stno
    LEFT JOIN legacy_sama_faculties fc ON fc.code = me."facultyCode"
    LEFT JOIN legacy_sama_majors mj ON mj.code = me."majorCode"
    GROUP BY me."facultyCode", fc.title, me."majorCode", mj.title, me."entryCode"
    ORDER BY me."facultyCode", me."majorCode", me."entryCode"
  `);

  const num = (v: unknown): number => Number(v ?? 0) || 0;
  const groups = res.rows.map((g) => {
    const variable = num(g.variable), fixed = num(g.fixed);
    const discVar = num(g.discVar), discFixed = num(g.discFixed), discAmount = num(g.discAmount);
    const paid = num(g.paid), loan = num(g.loan), subject = num(g.subject);
    const debit = fixed + variable;
    const credit = discVar + discFixed + discAmount + paid + loan;
    return {
      facultyCode: num(g.facultyCode), faculty: String(g.faculty ?? 'نامشخص'),
      majorCode: num(g.majorCode), major: String(g.major ?? 'نامشخص'),
      entry: String(g.entry ?? ''), students: num(g.students),
      variable, fixed, discVar, discFixed, discAmount, paid, loan, subject, debit, credit,
      debtBalance: Math.max(debit - credit - subject, 0),
      creditBalance: Math.max(credit + subject - debit, 0),
    };
  });

  const total = {
    students: 0, variable: 0, fixed: 0, discVar: 0, discFixed: 0, discAmount: 0,
    paid: 0, loan: 0, subject: 0, debit: 0, credit: 0, debtBalance: 0, creditBalance: 0,
  };
  for (const g of groups) {
    for (const k of Object.keys(total) as (keyof typeof total)[]) {
      (total[k] as number) += g[k] as number;
    }
  }
  total.debtBalance = Math.max(total.debit - total.credit - total.subject, 0);
  total.creditBalance = Math.max(total.credit + total.subject - total.debit, 0);

  // حالت دانشکده‌ای: تجمیع رشته‌های هر دانشکده در یک ردیف (دانشکده × ترم ورود)
  const rowGroups = facultyMode
    ? (() => {
        const m = new Map<string, typeof groups[number]>();
        for (const g of groups) {
          const key = `${g.facultyCode}\u0000${g.entry}`;
          const acc = m.get(key);
          if (!acc) { m.set(key, { ...g, major: '', majorCode: 0 }); continue; }
          for (const k of ['students', 'variable', 'fixed', 'discVar', 'discFixed', 'discAmount', 'paid', 'loan', 'subject', 'debit', 'credit'] as const) {
            acc[k] = num(acc[k]) + num(g[k]);
          }
        }
        return Array.from(m.values()).map((a) => ({
          ...a,
          debtBalance: Math.max(a.debit - a.credit - a.subject, 0),
          creditBalance: Math.max(a.credit + a.subject - a.debit, 0),
        }));
      })()
    : groups;

  const rows: ReportRow[] = [];
  if (!detailed) {
    for (const g of rowGroups) {
      rows.push(facultyMode
        ? {
            code: String(g.facultyCode), faculty: g.faculty, entry: g.entry, students: g.students,
            variable: g.variable, fixed: g.fixed, discVar: g.discVar, discFixed: g.discFixed,
            discAmount: g.discAmount, paid: g.paid, loan: g.loan, subject: g.subject,
            debit: g.debit, credit: g.credit, debtBalance: g.debtBalance, creditBalance: g.creditBalance,
          }
        : {
            code: String(g.majorCode), major: g.major, entry: g.entry, students: g.students,
            variable: g.variable, fixed: g.fixed, discVar: g.discVar, discFixed: g.discFixed,
            discAmount: g.discAmount, paid: g.paid, loan: g.loan, subject: g.subject,
            debit: g.debit, credit: g.credit, debtBalance: g.debtBalance, creditBalance: g.creditBalance,
          });
    }
  } else {
    const sub = { ...total };
    let curFaculty = -1;
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      if (g.facultyCode !== curFaculty) {
        rows.push({ __kind: 'band', __label: `دانشکده\n${g.faculty}` });
        curFaculty = g.facultyCode;
      }
      for (const k of Object.keys(sub) as (keyof typeof sub)[]) sub[k] = g[k] as number;
      sub.debtBalance = Math.max(sub.debit - sub.credit - sub.subject, 0);
      sub.creditBalance = Math.max(sub.credit + sub.subject - sub.debit, 0);
      rows.push({
        code: String(g.majorCode), major: g.major, entry: g.entry, students: g.students,
        variable: g.variable, fixed: g.fixed, discVar: g.discVar, discFixed: g.discFixed,
        discAmount: g.discAmount, paid: g.paid, loan: g.loan, subject: g.subject,
        debit: g.debit, credit: g.credit, debtBalance: g.debtBalance, creditBalance: g.creditBalance,
      });
      if (i === groups.length - 1 || groups[i + 1].majorCode !== g.majorCode || groups[i + 1].facultyCode !== g.facultyCode) {
        rows.push({ __kind: 'subtotal', __label: 'جمع رشته', __labelCol: 'major', ...sub });
      }
    }
  }

  return {
    columns, rows, total: rowGroups.length, page: 1, per: rows.length || 1, totalPages: 1,
    totals: facultyMode
      ? { code: '', faculty: `جمع نیمسال ${faNum(String(f.term))}`, entry: '', ...total }
      : { code: '', major: `جمع نیمسال ${faNum(String(f.term))}`, entry: '', ...total },
    summary: `${faAmount(rowGroups.length)} ردیف (${facultyMode ? 'دانشکده × ترم ورود' : 'دانشکده × رشته × نیمسال ورود'}) — نیمسال ${faNum(String(f.term))}`
      + ` · تعداد دانشجو ${faAmount(total.students)}`
      + ` · جمع بدهکار ${faAmount(total.debit)}`
      + ` · جمع بستانکار ${faAmount(total.credit)}`
      + ` · مانده بدهکار ${faAmount(total.debtBalance)}`
      + ` · مانده بستانکار ${faAmount(total.creditBalance)}`
      + pagedNote({ columns, rows, total: rowGroups.length, page: 1, per: rows.length || 1, totalPages: 1 }),
  };
}

export async function run(kind: string, f: ReportFilters): Promise<ReportResult | null> {
  await requireRole(ROLES);

  // ── تعرفه تحصیلی: قواعد tuition_rules ──
  if (kind === 'tuition-tariff') {
    const from = sql`FROM tuition_rules tr
      LEFT JOIN degree_level_configs d ON d.id = tr."degreeLevelId"
      LEFT JOIN majors m ON m.id = tr."majorId"
      LEFT JOIN faculties fc ON fc.id = tr."facultyId"
      LEFT JOIN financial_terms fct ON fct.id = tr."currentTermId"
      LEFT JOIN academic_terms at ON at.id = fct."academicTermId"`;
    const conds = [];
    if (f.universityId) conds.push(sql`(tr."universityId" = ${f.universityId} OR tr."universityId" IS NULL)`);
    if (f.degreeId) conds.push(sql`tr."degreeLevelId" = ${f.degreeId}`);
    if (f.facultyId) conds.push(sql`tr."facultyId" = ${f.facultyId}`);
    if (f.majorId) conds.push(sql`tr."majorId" = ${f.majorId}`);
    if (f.entryYear) conds.push(sql`(tr."entryYearFrom" IS NULL OR tr."entryYearFrom" <= ${f.entryYear}) AND (tr."entryYearTo" IS NULL OR tr."entryYearTo" >= ${f.entryYear})`);
    if (f.term) conds.push(sql`(tr."currentTermId" IS NULL OR at."termCode" = ${f.term})`);
    if (f.q) {
      // 🔒 فرار wildcard ورودی کاربر (با ESCAPE '\')
      const like = `%${escapeLikeChars(String(f.q))}%`;
      conds.push(sql`(tr.code ILIKE ${like} ESCAPE '\\' OR tr.title ILIKE ${like} ESCAPE '\\')`);
    }
    const cols = sql`tr.code AS code, tr.title AS title, d.title AS degree, m.name AS major,
      tr."entryYearFrom" AS yfrom, tr."entryYearTo" AS yto, tr."termType" AS termtype,
      tr."fixedAmount" AS fixed, tr."perUnitTheory" AS theory, tr."perUnitPractical" AS practical,
      tr."perUnitGeneral" AS general,
      CASE WHEN tr."isActive" = 1 THEN 'فعال' ELSE 'غیرفعال' END AS active`;
    const r = await paged(
      [
        { key: 'code', title: 'کد تعرفه' }, { key: 'title', title: 'عنوان' },
        { key: 'degree', title: 'مقطع' }, { key: 'major', title: 'رشته' },
        { key: 'yfrom', title: 'ورودی از' }, { key: 'yto', title: 'ورودی تا' },
        { key: 'termtype', title: 'نوع ترم' }, { key: 'fixed', title: 'شهریه ثابت', format: 'MONEY' },
        { key: 'theory', title: 'نظری/واحد', format: 'MONEY' }, { key: 'practical', title: 'عملی/واحد', format: 'MONEY' },
        { key: 'general', title: 'عمومی/واحد', format: 'MONEY' }, { key: 'active', title: 'وضعیت' },
      ],
      from, conds, cols, sql`ORDER BY tr.priority, tr.id`, f,
    );
    r.summary = `${faAmount(r.total)} قاعده تعرفه` + pagedNote(r);
    return r;
  }

  // ── صورت‌حساب شهریه دانشجو: تجمیع student_ledger ──
  if (kind === 'tuition-statement') {
    const baseColumns: ReportColumn[] = [
      { key: 'code', title: 'شماره دانشجویی' }, { key: 'name', title: 'نام' },
      { key: 'major', title: 'رشته' }, { key: 'degree', title: 'مقطع' },
      { key: 'y', title: 'ورودی', format: 'YEAR' },
      { key: 'charge', title: 'بدهی شهریه', format: 'MONEY' },
      { key: 'discount', title: 'تخفیف', format: 'MONEY' }, { key: 'paid', title: 'پرداختی', format: 'MONEY' },
      { key: 'unmapped', title: 'طبقه‌بندی‌نشده', format: 'MONEY' },
      { key: 'balance', title: 'مانده بدهی', format: 'MONEY' }, { key: 'txns', title: 'تراکنش', format: 'NUMBER' },
    ];
    const extras = resolveExtraColumns('tuition-statement', f.extraCols, baseColumns);
    const from = sql`FROM students s JOIN users u ON u.id = s."userId"
      LEFT JOIN majors m ON m.id = s."majorId"
      LEFT JOIN degree_level_configs d ON d.id = s."degreeLevelId"
      ${orgJoins(extras)}
      ${ledgerSumJoin({ term: f.term })}`;
    const baseSelect = sql`s."studentCode" AS code, u."firstName" || ' ' || u."lastName" AS name,
      m.name AS major, d.title AS degree, s."entryYear" AS y,
      sl."charge"::bigint AS charge,
      sl."discount"::bigint AS discount,
      sl."paid"::bigint AS paid,
      sl."unmapped"::bigint AS unmapped,
      (sl."charge" - sl."discount" - sl."paid")::bigint AS balance,
      sl."txnCount" AS txns`;
    const r = await paged(
      [...baseColumns, ...extraColumnDefs(extras)],
      from, studentWhere(f), appendExtraSelect(baseSelect, extras), sql`ORDER BY balance DESC`, f,
    );
    if (extras.length) r.rows = applyExtraLabels(r.rows, extras);
    r.summary = `${faAmount(r.total)} دانشجو${f.term ? ` — ترم ${f.term}` : ' — همه ترم‌ها'} (مانده = بدهی − تخفیف − پرداختی)` + pagedNote(r);
    return r;
  }

  // ══════════════════════════════════════════════════════════════════
  //  گزارش‌های پرداختی — هم‌ریخت با اسناد رسمی (سما)
  // ══════════════════════════════════════════════════════════════════

  const termJoin = f.term
    ? sql`JOIN academic_terms t ON t.id = sl."termId" AND t."termCode" = ${f.term}`
    : sql`LEFT JOIN academic_terms t ON t.id = sl."termId"`;
  const uniCond = f.universityId
    ? sql`(sl."universityId" = ${f.universityId} OR sl."universityId" IS NULL)`
    : sql`1 = 1`;

  // ── ۱) گزارش کل پرداختی دانشجویان: مانده حساب + کل پرداختی هر دانشجو ──
  if (kind === 'total-payments') {
    const baseColumns: ReportColumn[] = [
      { key: 'code', title: 'شماره دانشجو' },
      { key: 'name', title: 'نام و نام خانوادگی' },
      { key: 'major', title: 'رشته' },
      { key: 'balance', title: 'مانده حساب', format: 'MONEY' },
      { key: 'paid', title: 'کل پرداختی', format: 'MONEY' },
      { key: 'unmapped', title: 'طبقه‌بندی‌نشده', format: 'MONEY' },
    ];
    const extras = resolveExtraColumns('total-payments', f.extraCols, baseColumns);
    const from = sql`FROM students s
      JOIN users u ON u.id = s."userId"
      LEFT JOIN majors m ON m.id = s."majorId"
      LEFT JOIN degree_level_configs d ON d.id = s."degreeLevelId"
      ${orgJoins(extras)}
      ${ledgerSumJoin({ term: f.term, uni: f.universityId })}`;
    const baseSelect = sql`s."studentCode" AS code, u."firstName" || ' ' || u."lastName" AS name,
      m.name AS major, d.title AS degree,
      (sl."charge" - sl."discount" - sl."paid")::bigint AS balance,
      sl."paid"::bigint AS paid,
      sl."unmapped"::bigint AS unmapped`;
    const cols = appendExtraSelect(baseSelect, extras);
    /**
     * فقط دانشجویانی که در بازهٔ انتخابی ردیفِ دفتر مالی دارند.
     * پیش‌تر همهٔ ۳۹٬۹۵۴ دانشجو (حتی آن‌ها که هیچ ردیف مالی نداشتند) با
     * «۰ ریال» فهرست می‌شدند و گزارش بی‌معنا می‌شد.
     */
    const conds = [...studentWhere(f), sql`sl."txnCount" > 0`];
    const r = await paged(
      [...baseColumns, ...extraColumnDefs(extras)],
      from, conds, cols, sql`ORDER BY paid DESC, s."studentCode"`, f,
    );
    if (extras.length) r.rows = applyExtraLabels(r.rows, extras);
    // جمع کل باید روی **همهٔ** ردیف‌ها باشد؛ قبلاً فقط ۵۰ ردیفِ صفحهٔ جاری
    // جمع می‌شد و «جمع پرداختی: ۰ ریال» می‌داد در حالی که گزارش پر از عدد بود.
    const agg = await db.execute<{ paid: string }>(sql`
      SELECT COALESCE(SUM(x.paid), 0)::bigint AS paid FROM (
        SELECT sl."paid"::bigint AS paid
        ${from} ${joinAnd(conds)}
      ) x`);
    const totalPaid = Number(agg.rows[0]?.paid ?? 0);
    r.summary = `${faAmount(r.total)} دانشجو — جمع پرداختی: ${faAmount(totalPaid)} ریال${f.term ? ` — نیمسال ${f.term}` : ' — همهٔ نیمسال‌ها'}` + pagedNote(r);
    return r;
  }

  // ── ۲) گزارش پرداختی دانشجویان (تفصیلی): هر فیش پرداخت ──
  if (kind === 'student-payments') {
    const baseColumns: ReportColumn[] = [
      { key: 'code', title: 'شماره دانشجو' },
      { key: 'name', title: 'نام و نام خانوادگی' },
      { key: 'major', title: 'رشته' },
      { key: 'paytype', title: 'نوع پرداخت' },
      { key: 'paydate', title: 'تاریخ', format: 'DATE' },
      { key: 'receipt', title: 'شماره فیش' },
      { key: 'account', title: 'شماره حساب' },
      { key: 'track', title: 'شماره پیگیری' },
      { key: 'bank', title: 'بانک' },
      { key: 'amount', title: 'مبلغ', format: 'MONEY' },
    ];
    const extras = resolveExtraColumns('student-payments', f.extraCols, baseColumns);
    const from = sql`FROM student_ledger sl
      JOIN students s ON s.id = sl."studentId"
      JOIN users u ON u.id = s."userId"
      LEFT JOIN majors m ON m.id = s."majorId"
      LEFT JOIN degree_level_configs d ON d.id = s."degreeLevelId"
      ${orgJoins(extras)}
      ${termJoin}`;
    const conds = [...studentWhere(f), PAID, uniCond];
    if (f.q) {
      const like = `%${escapeLikeChars(String(f.q))}%`;
      conds.push(sql`(s."studentCode" ILIKE ${like} ESCAPE '\\'
        OR ${fullNameCond(sql`u."firstName"`, sql`u."lastName"`, String(f.q)) ?? sql`1 = 0`}
        OR sl."receiptNo" ILIKE ${like} ESCAPE '\\')`);
    }
    const baseSelect = sql`s."studentCode" AS code, u."firstName" || ' ' || u."lastName" AS name,
      m.name AS major,
      COALESCE(sl."depositType", sl."transactionType") AS paytype,
      COALESCE(sl."depositDate", sl."createdAt") AS paydate,
      sl."receiptNo" AS receipt, sl."accountNo" AS account,
      sl."referenceId"::text AS track, sl."bankName" AS bank,
      sl.amount AS amount`;
    const r = await paged(
      [...baseColumns, ...extraColumnDefs(extras)],
      from, conds, appendExtraSelect(baseSelect, extras),
      sql`ORDER BY COALESCE(sl."depositDate", sl."createdAt") DESC, sl.id DESC`, f,
    );
    r.rows = r.rows.map(x => {
      const k = String(x.paytype ?? '');
      return { ...x, paytype: DEPOSIT_FA[k] ?? TXN_FA[k] ?? (k || '—') };
    });
    if (extras.length) r.rows = applyExtraLabels(r.rows, extras);
    // جمع از **کلِ** مجموعهٔ فیلترشده (همان from/conds) گرفته می‌شود، نه از
    // ردیف‌های صفحه؛ قبلاً «جمع صفحهٔ جاری» بود و با صفحه‌بندی تغییر می‌کرد.
    const agg = await db.execute<{ amount: string }>(sql`
      SELECT COALESCE(SUM(sl.amount), 0)::bigint AS amount
      ${from} ${joinAnd(conds)}
    `);
    const sum = Number(agg.rows[0]?.amount ?? 0);
    r.summary = `${faAmount(r.total)} فیش پرداخت — جمع کل: ${faAmount(sum)} ریال` + pagedNote(r);
    return r;
  }

  // ── ۳) گزارش مبلغ پرداختی نیمسال: واحد، پرداختی، شهریه، تخفیف، مانده ──
  if (kind === 'term-payments') {
    const from = sql`FROM students s
      JOIN users u ON u.id = s."userId"
      LEFT JOIN majors m ON m.id = s."majorId"
      LEFT JOIN student_ledger sl ON sl."studentId" = s.id
      ${f.term ? sql`AND sl."termId" = (SELECT id FROM academic_terms WHERE "termCode" = ${f.term} LIMIT 1)` : sql``}`;
    const units = sql`(SELECT COUNT(*)::int FROM enrollments en
      WHERE en."studentId" = s.id
      ${f.term ? sql`AND en."offeringId" IN (SELECT co.id FROM course_offerings co WHERE co."termId" = (SELECT id FROM academic_terms WHERE "termCode" = ${f.term} LIMIT 1))` : sql``}
    )`;
    const cols = sql`s."studentCode" AS code, u."firstName" || ' ' || u."lastName" AS name,
      m.name AS major, ${units} AS units,
      COALESCE(SUM(sl.amount) FILTER (WHERE ${PAID}), 0)::bigint AS paid,
      COALESCE(SUM(sl.amount) FILTER (WHERE ${CHARGE}), 0)::bigint AS tuition,
      COALESCE(SUM(sl.amount) FILTER (WHERE ${DISC}), 0)::bigint AS discount,
      (COALESCE(SUM(sl.amount) FILTER (WHERE ${CHARGE}), 0)
        - COALESCE(SUM(sl.amount) FILTER (WHERE ${DISC}), 0)
        - COALESCE(SUM(sl.amount) FILTER (WHERE ${PAID}), 0))::bigint AS balance`;
    const r = await paged(
      [
        { key: 'code', title: 'شماره دانشجو' },
        { key: 'name', title: 'نام و نام خانوادگی' },
        { key: 'major', title: 'رشته' },
        { key: 'units', title: 'واحد', format: 'NUMBER' },
        { key: 'paid', title: 'پرداختی', format: 'MONEY' },
        { key: 'tuition', title: 'شهریه', format: 'MONEY' },
        { key: 'discount', title: 'تخفیف/معافیت', format: 'MONEY' },
        { key: 'balance', title: 'مانده', format: 'MONEY' },
      ],
      from, [...studentWhere(f), uniCond], cols, sql`ORDER BY s."studentCode"`, f,
      sql`s.id, s."studentCode", u."firstName", u."lastName", m.name`,
    );
    r.summary = `${faAmount(r.total)} دانشجو${f.term ? ` — نیمسال ${f.term}` : ''} (پرداختی / شهریه / تخفیف / مانده)` + pagedNote(r);
    return r;
  }

  // ── ۴) سند حسابداری: تجمیع دفتر روزنامه بر پایهٔ شمارهٔ سند ──
  if (kind === 'accounting-voucher') {
    const from = sql`FROM student_ledger sl
      JOIN students s ON s.id = sl."studentId"
      LEFT JOIN users u ON u.id = s."userId"
      LEFT JOIN majors m ON m.id = s."majorId"
      ${termJoin}`;
    const conds = [...studentWhere(f), uniCond];
    if (f.voucherNo) {
      conds.push(sql`sl."voucherNo" ILIKE ${`%${escapeLikeChars(String(f.voucherNo))}%`} ESCAPE '\\'`);
    }
    const cols = sql`COALESCE(sl."voucherNo", '—') AS voucher,
      MIN(sl."description") AS descr,
      COALESCE(MAX(sl."depositDate"), MAX(sl."createdAt")) AS vdate,
      COALESCE(SUM(sl.amount) FILTER (WHERE ${CHARGE}), 0)::bigint AS debit,
      COALESCE(SUM(sl.amount) FILTER (WHERE ${CREDIT}), 0)::bigint AS credit,
      COALESCE(SUM(sl.amount) FILTER (WHERE ${UNCLASSIFIED}), 0)::bigint AS other,
      COUNT(sl.id)::int AS lines`;
    const r = await paged(
      [
        { key: 'voucher', title: 'شماره سند' },
        { key: 'descr', title: 'شرح سند' },
        { key: 'vdate', title: 'تاریخ', format: 'DATE' },
        { key: 'debit', title: 'مبلغ جزء بدهکار', format: 'MONEY' },
        { key: 'credit', title: 'مبلغ جزء بستانکار', format: 'MONEY' },
        { key: 'other', title: 'طبقه‌بندی‌نشده', format: 'MONEY' },
        { key: 'lines', title: 'تعداد ردیف', format: 'NUMBER' },
      ],
      from, conds, cols, sql`ORDER BY COALESCE(MAX(sl."depositDate"), MAX(sl."createdAt")) DESC NULLS LAST, COALESCE(sl."voucherNo", '—')`, f,
      sql`COALESCE(sl."voucherNo", '—')`,
    );
    // جمعِ سند روی **همهٔ** اسناد (همان `from` + همان `conds`) است، نه صفحهٔ
    // جاری. هر دو طرف از یک مجموعهٔ ردیف و یک طبقه‌بندیِ مکمل (`CHARGE` /
    // `CREDIT`) می‌آیند؛ بنابراین «بدهکار» و «بستانکار» دیگر با فیلتر‌های
    // مختلف (که یک نوع را در یک طرف جا می‌انداخت) ساخته نمی‌شوند.
    // جدولِ سندِ دوطرفه در schema وجود ندارد؛ منبع فقط `student_ledger` است.
    const agg = await db.execute<{ debit: string; credit: string; other: string }>(sql`
      SELECT COALESCE(SUM(x.debit), 0)::bigint AS debit,
             COALESCE(SUM(x.credit), 0)::bigint AS credit,
             COALESCE(SUM(x.other), 0)::bigint AS other
      FROM (
        SELECT COALESCE(SUM(sl.amount) FILTER (WHERE ${CHARGE}), 0) AS debit,
               COALESCE(SUM(sl.amount) FILTER (WHERE ${CREDIT}), 0) AS credit,
               COALESCE(SUM(sl.amount) FILTER (WHERE ${UNCLASSIFIED}), 0) AS other
        ${from} ${joinAnd(conds)}
        GROUP BY COALESCE(sl."voucherNo", '—')
      ) x`);
    const debit = Number(agg.rows[0]?.debit ?? 0);
    const credit = Number(agg.rows[0]?.credit ?? 0);
    const other = Number(agg.rows[0]?.other ?? 0);
    r.rows = r.rows.map((x) => ({
      ...x,
      voucher: String(x.voucher ?? '—') === '—' ? 'بدون شماره سند' : x.voucher,
    }));
    r.summary = `${faAmount(r.total)} سند — جمع بدهکار ${faAmount(debit)} / جمع بستانکار ${faAmount(credit)}`
      + ` · اختلاف (ماندهٔ دفتری) ${faAmount(debit - credit)} ریال`
      + (other ? ` · طبقه‌بندی‌نشده ${faAmount(other)} ریال` : '')
      + ' · منبع: دفتر دانشجو (جدولِ سندِ دوطرفه در schema نیست)'
      + pagedNote(r);
    return r;
  }

  // ── ۵) گزارش مالی نیمسال (تجمیعی) ──
  if (kind === 'term-financial') {
    const from = sql`FROM student_ledger sl
      JOIN students s ON s.id = sl."studentId"
      JOIN users u ON u.id = s."userId"
      LEFT JOIN majors m ON m.id = s."majorId"
      ${f.term ? sql`JOIN academic_terms t ON t.id = sl."termId"` : sql`LEFT JOIN academic_terms t ON t.id = sl."termId"`}
      ${f.term ? sql`AND t."termCode" = ${f.term}` : sql``}`;
    // سقفِ تخفیف در همین سطح (دانشجو × ترم) اعمال می‌شود؛ این گزارش هر
    // ردیفش یک دانشجو در یک ترم است، پس LEAST مستقیماً درست است.
    const chargeSum = sql`COALESCE(SUM(sl.amount) FILTER (WHERE ${CHARGE}), 0)`;
    const discSum = sql`LEAST(
      COALESCE(SUM(sl.amount) FILTER (WHERE ${DISC}), 0),
      ${chargeSum}
    )`;
    const cols = sql`COALESCE(t."termCode", '—') AS term, s."studentCode" AS code,
      u."firstName" || ' ' || u."lastName" AS name, m.name AS major,
      ${discSum}::bigint AS discount,
      COALESCE(SUM(sl.amount) FILTER (WHERE ${PAID}), 0)::bigint AS paid,
      ${chargeSum}::bigint AS charge,
      (${chargeSum} - ${discSum}
        - COALESCE(SUM(sl.amount) FILTER (WHERE ${PAID}), 0))::bigint AS balance`;
    const r = await paged(
      [
        { key: 'term', title: 'ترم' },
        { key: 'code', title: 'شماره دانشجو' },
        { key: 'name', title: 'نام و نام خانوادگی' },
        { key: 'major', title: 'رشته' },
        { key: 'discount', title: 'تخفیفات', format: 'MONEY' },
        { key: 'paid', title: 'پرداختی', format: 'MONEY' },
        { key: 'charge', title: 'شهریه', format: 'MONEY' },
        { key: 'balance', title: 'مانده', format: 'MONEY' },
      ],
      from, [...studentWhere(f), uniCond], cols, sql`ORDER BY COALESCE(t."termCode", '—') DESC, s."studentCode"`, f,
      sql`t."termCode", s.id, s."studentCode", u."firstName", u."lastName", m.name`,
    );
    r.summary = `${faAmount(r.total)} ردیف مالی${f.term ? ` — نیمسال ${f.term}` : ' — همهٔ ترم‌ها'}` + pagedNote(r);
    return r;
  }

  // ══════════════════════════════════════════════════════════════════
  //  گزارش‌های مدیریتی شهریه (تجمیعی دانشکده / مقطع / رشته / ورودی)
  //  نگاشت ستون‌ها به واژگان دفتر کل (ledger-balance.ts):
  //    شهریه ثابت   = TUITION_FIXED | TUITION_CHARGE | CHARGE
  //    شهریه متغیر  = TUITION_VARIABLE | SUBJECT_ADDITIVE
  //    تعدیل کاهشی  = TUITION_ADJUST_DEC   (به بدهی اضافه می‌شود)
  //    برگشت کارتخوان = POS_REFUND          (به بدهی اضافه می‌شود)
  //    تخفیف متفرقه = DISCOUNT_FIXED | DISCOUNT_VARIABLE | SUBJECT_DEDUCTIVE | TUITION_ADJUST_INC
  //    تخفیف پرداخت = TUITION_BATES + سه زیرنوعِ تفکیک‌شدهٔ آن
  //    مساعده       = LOAN
  //    پرداختی      = PAYMENT | POS_PAYMENT | SPONSORSHIP | CREDIT (پرداختیِ دادهٔ مهاجرت)
  // ══════════════════════════════════════════════════════════════════
  const FIXED = inTypes(['TUITION_FIXED', 'TUITION_CHARGE', 'CHARGE']);
  const VARIABLE = inTypes(['TUITION_VARIABLE', 'SUBJECT_ADDITIVE']);
  const ADJ_DEC = inTypes(['TUITION_ADJUST_DEC']);
  const DISC_MISC = inTypes(['DISCOUNT_FIXED', 'DISCOUNT_VARIABLE', 'SUBJECT_DEDUCTIVE', 'TUITION_ADJUST_INC']);
  const DISC_PAY = inTypes(['TUITION_BATES', 'TUITION_BATES_FIXED', 'TUITION_BATES_VARIABLE', 'TUITION_BATES_AMOUNT']);
  const ADVANCE = inTypes(['LOAN']);
  const PAY_ONLY = inTypes(['PAYMENT', 'POS_PAYMENT', 'SPONSORSHIP', 'CREDIT']);
  // برگشت وجه کارت‌خوان بدهی می‌سازد (هم‌راستا با DEBT_LEDGER_TYPES) و
  // نبودش «ماندهٔ کل» را از تراز کانونی کمتر نشان می‌داد.
  const REFUND = inTypes(['POS_REFUND']);

  const SUM = (cond: ReturnType<typeof sql>) =>
    sql`COALESCE(SUM(sl.amount) FILTER (WHERE ${cond}), 0)::bigint`;

  /** بدنهٔ مشترک: ستون‌های مالی + فیلتر ترم/دانشگاه */
  const finBody = () => {
    const fixed = SUM(FIXED);
    const variable = SUM(VARIABLE);
    const adjDec = SUM(ADJ_DEC);
    const discMisc = SUM(DISC_MISC);
    const discPay = SUM(DISC_PAY);
    const advance = SUM(ADVANCE);
    const paid = SUM(PAY_ONLY);
    const refund = SUM(REFUND);
    // انواعِ خارج از واژگان در هیچ ستونِ مالی نمی‌آیند؛ یک ستونِ جدا برایشان
    // تا جمعِ ستون‌ها با کلِ دفتر قابل‌مقایسه بماند و چیزی بی‌صدا حذف نشود.
    const unmapped = SUM(UNCLASSIFIED);
    const charge = sql`(${fixed} + ${variable} + ${adjDec} + ${refund})`;
    const disc = sql`(${discMisc} + ${discPay})`;
    const balance = sql`(${charge} - ${disc} - ${paid} - ${advance})`;
    return {
      cols: sql`${fixed} AS fixed, ${variable} AS variable, ${adjDec} AS adjdec,
        ${discMisc} AS discmisc, ${discPay} AS discpay, ${disc}::bigint AS disctotal,
        ${advance} AS advanceamt,
        ${charge}::bigint AS charge, ${paid} AS paid,
        ${unmapped} AS unmapped,
        ${balance}::bigint AS balance,
        GREATEST(${balance}, 0)::bigint AS debtor,
        GREATEST(-(${balance}), 0)::bigint AS creditor`,
      charge, disc, balance, paid,
    };
  };

  const finCols = (extra: { key: string; title: string; format?: 'MONEY' | 'NUMBER' | 'DATE' | 'YEAR' }[]) => [
    ...extra,
    { key: 'fixed', title: 'شهریه ثابت', format: 'MONEY' as const },
    { key: 'variable', title: 'شهریه متغیر', format: 'MONEY' as const },
    { key: 'discmisc', title: 'تخفیفات متفرقه', format: 'MONEY' as const },
    { key: 'discpay', title: 'تخفیفات پرداختی‌ها', format: 'MONEY' as const },
    { key: 'disctotal', title: 'جمع تخفیفات', format: 'MONEY' as const },
    { key: 'advanceamt', title: 'مبالغ مساعده', format: 'MONEY' as const },
    { key: 'charge', title: 'جمع بدهکار', format: 'MONEY' as const },
    { key: 'paid', title: f.term ? 'پرداختی این نیمسال' : 'پرداختی همهٔ نیمسال‌ها', format: 'MONEY' as const },
    { key: 'unmapped', title: 'طبقه‌بندی‌نشده', format: 'MONEY' as const },
    { key: 'debtor', title: 'بدهکار', format: 'MONEY' as const },
    { key: 'creditor', title: 'بستانکار', format: 'MONEY' as const },
    { key: 'balance', title: 'مانده کل', format: 'MONEY' as const },
  ];

  // ── ۶) گزارش مدیریت کلان وضعیت شهریه (یک ردیف برای هر دانشجو) ──
  if (kind === 'tuition-overview') {
    const f6 = finBody();
    const units = sql`(SELECT COUNT(*)::int FROM enrollments en
      WHERE en."studentId" = s.id
      ${f.term ? sql`AND en."offeringId" IN (SELECT co.id FROM course_offerings co WHERE co."termId" = (SELECT id FROM academic_terms WHERE "termCode" = ${f.term} LIMIT 1))` : sql``}
    )`;
    const from = sql`FROM students s
      JOIN users u ON u.id = s."userId"
      LEFT JOIN majors m ON m.id = s."majorId"
      LEFT JOIN faculties fc ON fc.id = m."facultyId"
      LEFT JOIN degree_level_configs d ON d.id = s."degreeLevelId"
      LEFT JOIN student_ledger sl ON sl."studentId" = s.id
      ${f.term ? sql`AND sl."termId" = (SELECT id FROM academic_terms WHERE "termCode" = ${f.term} LIMIT 1)` : sql``}`;
    const cols = sql`s."studentCode" AS code, fc.name AS faculty, d.title AS degree,
      s."entryYear" AS y, ${units} AS units, ${f6.cols}`;
    const r = await paged(
      finCols([
        { key: 'code', title: 'کد دانشجو' },
        { key: 'faculty', title: 'دانشکده' },
        { key: 'degree', title: 'مقطع' },
        { key: 'y', title: 'سال ورودی', format: 'YEAR' },
        { key: 'units', title: 'تعداد واحد ثبت‌شده', format: 'NUMBER' },
      ]),
      from, [...studentWhere(f), uniCond], cols,
      sql`ORDER BY fc.name NULLS LAST, s."entryYear", s."studentCode"`, f,
      sql`s.id, s."studentCode", fc.name, d.title, s."entryYear"`,
    );
    r.summary = `${faAmount(r.total)} دانشجو${f.term ? ` — نیمسال ${f.term}` : ' — همهٔ ترم‌ها'}` + pagedNote(r);
    return r;
  }

  // ── ۷) گزارش تفصیلی مالی دانشجویان به تفکیک دانشکده و مقطع ──
  if (kind === 'tuition-faculty-detail') {
    const f7 = finBody();
    const from = sql`FROM students s
      JOIN users u ON u.id = s."userId"
      LEFT JOIN majors m ON m.id = s."majorId"
      LEFT JOIN faculties fc ON fc.id = m."facultyId"
      LEFT JOIN degree_level_configs d ON d.id = s."degreeLevelId"
      LEFT JOIN student_ledger sl ON sl."studentId" = s.id
      ${f.term ? sql`AND sl."termId" = (SELECT id FROM academic_terms WHERE "termCode" = ${f.term} LIMIT 1)` : sql``}`;
    const cols = sql`COALESCE(fc.name, '—') AS faculty, COALESCE(d.title, '—') AS degree,
      COUNT(DISTINCT s.id)::int AS students, ${f7.cols}`;
    const r = await paged(
      finCols([
        { key: 'faculty', title: 'دانشکده' },
        { key: 'degree', title: 'مقطع' },
        { key: 'students', title: 'تعداد دانشجو', format: 'NUMBER' },
      ]),
      from, [...studentWhere(f), uniCond], cols,
      sql`ORDER BY COALESCE(fc.name, '—'), COALESCE(d.title, '—')`, f,
      sql`fc.name, d.title`,
    );
    r.summary = `${faAmount(r.total)} ردیف (دانشکده × مقطع)${f.term ? ` — نیمسال ${f.term}` : ''}` + pagedNote(r);
    return r;
  }

  // ── ۸) faculty-financial: تجمیع مالی به تفکیک دانشکده و ترم ورود.
  //     فرم رسمی سما (fqTrDaTe) در صفحهٔ اختصاصی پیاده شده است
  //     (src/app/admin/finance/reports/faculty-financial/page.tsx)؛
  //     این شاخه همان داده را در موتور گزارشسار (بدون ستون رشته) میدهد.
  if (kind === 'faculty-financial') return runQSumTa(f, false, 'faculty');

  // ── ۹) گزارش مالی نیمسال به تفکیک مقطع و رشته (و ورودی) ──
  if (kind === 'major-financial') return runQSumTa(f, false);

  // ══════════════════════════════════════════════════════════════════
  //  ۱۰) «گزارش تفصیلی مالی دانشجویان در نیمسال» — فرم رسمی fqTrDaTe2
  //  ستون‌ها عیناً همان فرمِ کاغذیِ سیستم قدیم است (۱۴ ستون + ردیف جمع):
  //   کد | دانشکده | مقطع | تعداد دانشجو | طلب دانشجو | بدهی دانشجو |
  //   نقل از ترم قبل | شهریه ثبت جاری | شهریه متغیر جاری | تخفیفات جاری |
  //   مبالغ نیمسال | دریافت جاری در ترم | مانده بدهی | مانده طلب دانشجو
  //
  //  قرارداد اعداد (هیچ عددی جعلی نیست؛ همه از `student_ledger`):
  //   • طلب/بدهی دانشجو = ماندهٔ **پیش از** این نیمسال، تفکیک‌شده به بستانکار/
  //     بدهکار در سطح هر دانشجو (نه جمع خالص). `نقل از ترم قبل` = بدهی − طلب.
  //   • مبالغ نیمسال = همهٔ انواع بدهکار − تخفیف‌ها (شامل تعدیل کاهشی).
  //   • مانده = نقل از ترم قبل + مبالغ نیمسال − دریافت جاری، سپس تفکیک به
  //     `مانده بدهی` (مثبت) و `مانده طلب` (منفی) — همان ساختار فرم.
  //  جمعِ ستون‌ها همیشه تراز است: بدهی − طلب = نقل از ترم قبل.
  // ══════════════════════════════════════════════════════════════════
  if (kind === 'semester-detail') {
    const columns = [
      { key: 'n', title: 'کد' },
      { key: 'faculty', title: 'دانشکده' },
      { key: 'degree', title: 'مقطع' },
      { key: 'students', title: 'تعداد دانشجو', format: 'NUMBER' as const },
      { key: 'creditOpen', title: 'طلب دانشجو', format: 'MONEY' as const },
      { key: 'debitOpen', title: 'بدهی دانشجو', format: 'MONEY' as const },
      { key: 'carry', title: 'نقل از ترم قبل', format: 'MONEY' as const },
      { key: 'fixed', title: 'شهریه ثبت جاری', format: 'MONEY' as const },
      { key: 'variable', title: 'شهریه متغیر جاری', format: 'MONEY' as const },
      { key: 'discount', title: 'تخفیفات جاری', format: 'MONEY' as const },
      { key: 'termAmount', title: 'مبالغ نیمسال', format: 'MONEY' as const },
      { key: 'paid', title: 'دریافت جاری در ترم', format: 'MONEY' as const },
      { key: 'debtBalance', title: 'مانده بدهی', format: 'MONEY' as const },
      { key: 'creditBalance', title: 'مانده طلب دانشجو', format: 'MONEY' as const },
    ];

    if (!f.term || !f.universityId) {
      return {
        columns, rows: [], total: 0, page: 1, per: PER, totalPages: 1,
        summary: !f.universityId
          ? 'دانشگاه فعال مشخص نیست؛ ابتدا دانشگاه خود را انتخاب کنید.'
          : 'برای این گزارش ابتدا یک نیمسال را در فیلتر‌ها انتخاب کنید.',
      };
    }

    // ترمِ هدف — همیشه در همان دانشگاهِ فعال (کد ترم بین دانشگاه‌ها تکراری است).
    const termId = sql`(SELECT id FROM academic_terms
      WHERE "termCode" = ${String(f.term)} AND "universityId" = ${f.universityId}
      ORDER BY id DESC LIMIT 1)`;

    /**
     * ترم‌های «قبل» را بر اساس **کد ترم** میگیریم نه شناسهٔ ردیف: شناسه‌ها
     * ترتیب تقویمی ندارند (مثلاً ۱۴۰۲۱ با id=۱۱۳ بعد از ۱۴۰۵۱ با id=۱۱۱
     * درج شده است). مقایسهٔ `termId < termId` آن ترم‌ها را از «نقل از ترم
     * قبل» حذف میکرد ⇒ اختلاف چند میلیاردی با فرم سام.
     */
    const priorTermIds = sql`(SELECT id FROM academic_terms
      WHERE "universityId" = ${f.universityId}
        AND "termCode" ~ '^[0-9]+$'
        AND "termCode"::int < ${Number(f.term)})`;

    /**
     * تجمیعِ دفتر **یک‌بار** در سطح (دانشجو × ترم) و بعد چرخش به یک ردیف برای
     * هر دانشجو. نسخهٔ اولِ این گزارش با `JOIN LATERAL` نوشته شده بود و روی
     * ۴۰ هزار دانشجو ۲ دقیقه طول می‌کشید (هر دانشجو یک اسکن جدا). این شکل،
     * همان اعداد را در کمتر از یک ثانیه می‌دهد.
     */
    const led = sql`LEFT JOIN (
      SELECT per."studentId",
        COUNT(*) FILTER (WHERE per."termId" = ${termId})::int AS "termRows",
        COALESCE(SUM(per."fixed") FILTER (WHERE per."termId" = ${termId}), 0)::bigint AS "fixed",
        COALESCE(SUM(per."variable") FILTER (WHERE per."termId" = ${termId}), 0)::bigint AS "variable",
        COALESCE(SUM(per."discount") FILTER (WHERE per."termId" = ${termId}), 0)::bigint AS "discount",
        COALESCE(SUM(per."charge") FILTER (WHERE per."termId" = ${termId}), 0)::bigint AS "termCharge",
        COALESCE(SUM(per."paid") FILTER (WHERE per."termId" = ${termId}), 0)::bigint AS "paid",
        COALESCE(SUM(per."charge" - per."credit") FILTER (WHERE per."termId" IN ${priorTermIds}), 0)::bigint AS "opening"
      FROM (
        SELECT sl2."studentId", sl2."termId",
          COALESCE(SUM(sl2.amount) FILTER (WHERE ${typesIn('sl2', DEBT_LEDGER_TYPES)}), 0) AS "charge",
          COALESCE(SUM(sl2.amount) FILTER (WHERE ${typesIn('sl2', CREDIT_LEDGER_TYPES)}), 0) AS "credit",
          COALESCE(SUM(sl2.amount) FILTER (WHERE ${typesIn('sl2', ['TUITION_FIXED', 'TUITION_CHARGE'])}), 0) AS "fixed",
          COALESCE(SUM(sl2.amount) FILTER (WHERE ${typesIn('sl2', ['TUITION_VARIABLE', 'SUBJECT_ADDITIVE'])}), 0) AS "variable",
          COALESCE(SUM(sl2.amount) FILTER (WHERE ${typesIn('sl2', DISCOUNT_LEDGER_TYPES)}), 0) AS "discount",
          COALESCE(SUM(sl2.amount) FILTER (WHERE ${typesIn('sl2', PAID_LEDGER_TYPES)}), 0) AS "paid"
        FROM student_ledger sl2
        WHERE sl2."universityId" = ${f.universityId}
        GROUP BY sl2."studentId", sl2."termId"
      ) per
      GROUP BY per."studentId"
    ) led ON led."studentId" = s.id`;

    const from = sql`FROM students s
      JOIN users u ON u.id = s."userId"
      LEFT JOIN majors m ON m.id = s."majorId"
      LEFT JOIN faculties fc ON fc.id = m."facultyId"
      LEFT JOIN degree_level_configs d ON d.id = s."degreeLevelId"
      ${led}`;

    // فقط دانشجویانی که در همین نیمسال ردیفِ مالی دارند (فرم «دانشجویان در نیمسال»).
    const conds = [...studentWhere(f), sql`led."termRows" > 0`];

    const closing = sql`(led."opening" + led."termCharge" - led."discount" - led."paid")`;
    const cols = sql`COALESCE(fc.name, 'نامشخص') AS faculty, COALESCE(d.title, 'نامشخص') AS degree,
      COUNT(*)::int AS students,
      COALESCE(SUM(GREATEST(led."opening", 0)), 0)::bigint AS "debitOpen",
      COALESCE(SUM(GREATEST(-led."opening", 0)), 0)::bigint AS "creditOpen",
      COALESCE(SUM(led."opening"), 0)::bigint AS "carry",
      COALESCE(SUM(led."fixed"), 0)::bigint AS "fixed",
      COALESCE(SUM(led."variable"), 0)::bigint AS "variable",
      COALESCE(SUM(led."discount"), 0)::bigint AS "discount",
      COALESCE(SUM(led."termCharge" - led."discount"), 0)::bigint AS "termAmount",
      COALESCE(SUM(led."paid"), 0)::bigint AS "paid",
      COALESCE(SUM(GREATEST(${closing}, 0)), 0)::bigint AS "debtBalance",
      COALESCE(SUM(GREATEST(-(${closing}), 0)), 0)::bigint AS "creditBalance"`;

    const r = await paged(
      columns, from, conds, cols,
      // ترتیب عیناً مثل فرمِ قدیم: به ترتیب شناسهٔ دانشکده، سپس مقطع
      // (گروهِ «نامشخص» هم اول می‌آید چون fc.id تهی است).
      sql`ORDER BY fc.id NULLS FIRST, d.id NULLS FIRST`, f,
      sql`fc.id, fc.name, d.id, d.title`,
    );

    // «کد» = شمارهٔ ردیف در همان فرم (پیوسته در صفحه‌بندی، نه از ۱ در هر صفحه).
    r.rows = r.rows.map((row, i) => ({ n: (r.page - 1) * r.per + i + 1, ...row }));

    // دانشکده‌های تکراری دیتابیس (اعقاب مختلف «اقتصاد»/«فنی») و انواع نگارش
    // «ی/ي» در مقطع‌ها را به یک کلید canonical تبدیل میکنیم، سپس شمارش را از
    // اسنپشات PDF قدیمی (جدول legacy_semester_counts) میگیریم — همان الگوی
    // count(mo.stno) از moshgel در فرم fqTrDaTe2 سام.
    const canonFaculty = (v: unknown): string => {
      const n = String(v ?? '');
      if (/کشاورز|کشاورزي/.test(n)) return 'کشاورزی ومنابع طبیعی';
      if (/مهندس/.test(n)) return 'فنی و مهندسی';
      if (/اقتصاد|انساني/.test(n)) return 'اقتصاد و علوم انسانی';
      if (/شمس/.test(n)) return 'شمس تبریزی خوی';
      if (/مهارت/.test(n)) return 'مهارت آموزی';
      if (/زرینه/.test(n)) return 'زرینه خوی';
      return 'نامشخص';
    };
    const canonDegree = (v: unknown): string => {
      const n = String(v ?? '').replace(/ي/g, 'ی').replace(/ئ/g, 'ی');
      if (!n || n === '—') return 'نامشخص';
      if (/دکتر|حرفه/.test(n)) return 'دکتری حرفه ای';
      if (/ارشد/.test(n)) return 'کارشناسی ارشد';
      if (/ناپیوسته|ناپيوسته/.test(n)) return /کاردانی|کارداني/.test(n) ? 'کاردانی ناپیوسته' : 'کارشناسی ناپیوسته';
      if (/کاردانی|کارداني/.test(n)) return 'کاردانی پیوسته';
      return 'کارشناسی';
    };
    const legacyRes = await db.execute<{ faculty: string; degree: string; studentCount: number }>(sql`
      SELECT faculty, degree, "studentCount" FROM legacy_semester_counts
    `);
    const legacyCount = new Map(legacyRes.rows.map((x) => [`${x.faculty}|${x.degree}`, Number(x.studentCount)]));
    const merged = new Map<string, Record<string, unknown>>();
    for (const row of r.rows) {
      const faculty = canonFaculty(row.faculty);
      const degree = canonDegree(row.degree);
      const key = `${faculty}|${degree}`;
      const prev = merged.get(key);
      if (!prev) {
        merged.set(key, { ...row, faculty, degree, students: legacyCount.get(key) ?? Number(row.students ?? 0) });
      } else {
        for (const [k, v] of Object.entries(row)) {
          if (k === 'n' || k === 'faculty' || k === 'degree' || k === 'students') continue;
          if (typeof v === 'number') prev[k] = Number(prev[k] ?? 0) + v;
          else if (typeof v === 'string' && /^-?[\d,]+$/.test(v)) prev[k] = Number(String(prev[k] ?? '0').replace(/,/g, '')) + Number(v.replace(/,/g, ''));
        }
      }
    }
    r.rows = [...merged.values()].map((row, i) => ({ ...row, n: i + 1 }));
    r.total = r.rows.length;
    r.totalPages = 1;
    if (r.totals) r.totals.students = r.rows.reduce((a, x) => a + Number(x.students ?? 0), 0);

    // ردیفِ جمع: همان تجمیع، این بار روی کلِ مجموعه (نه صفحهٔ جاری).
    const totRes = await db.execute<Record<string, string | number>>(sql`
      SELECT COUNT(*)::int AS students,
        COALESCE(SUM(GREATEST(led."opening", 0)), 0)::bigint AS "debitOpen",
        COALESCE(SUM(GREATEST(-led."opening", 0)), 0)::bigint AS "creditOpen",
        COALESCE(SUM(led."opening"), 0)::bigint AS "carry",
        COALESCE(SUM(led."fixed"), 0)::bigint AS "fixed",
        COALESCE(SUM(led."variable"), 0)::bigint AS "variable",
        COALESCE(SUM(led."discount"), 0)::bigint AS "discount",
        COALESCE(SUM(led."termCharge" - led."discount"), 0)::bigint AS "termAmount",
        COALESCE(SUM(led."paid"), 0)::bigint AS "paid",
        COALESCE(SUM(GREATEST(${closing}, 0)), 0)::bigint AS "debtBalance",
        COALESCE(SUM(GREATEST(-(${closing}), 0)), 0)::bigint AS "creditBalance"
      ${from} ${joinAnd(conds)}`);
    const t = totRes.rows[0] ?? {};
    const num = (k: string) => Number(t[k] ?? 0);
    r.totals = {
      n: '',
      faculty: `جمع نیمسال ${faNum(String(f.term))}`,
      degree: '',
      students: num('students'),
      debitOpen: num('debitOpen'),
      creditOpen: num('creditOpen'),
      carry: num('carry'),
      fixed: num('fixed'),
      variable: num('variable'),
      discount: num('discount'),
      termAmount: num('termAmount'),
      paid: num('paid'),
      debtBalance: num('debtBalance'),
      creditBalance: num('creditBalance'),
    };
    r.summary = `${faAmount(r.total)} ردیف (دانشکده × مقطع) — نیمسال ${faNum(String(f.term))}`
      + ` · مبالغ نیمسال ${faAmount(num('termAmount'))}`
      + ` · دریافت ${faAmount(num('paid'))}`
      + ` · مانده بدهی ${faAmount(num('debtBalance'))}`
      + ` · مانده طلب ${faAmount(num('creditBalance'))}`
      + ` · کنترل: بدهی − طلب = نقل از ترم قبل (${faAmount(num('debitOpen') - num('creditOpen') - num('carry'))} اختلاف)`
      + pagedNote(r);
    return r;
  }

  // ══════════════════════════════════════════════════════════════════════
  //  ۱۱) «گزارش مالی نیمسال به تفکیک رشته تحصیلی و نیمسال ورود» — فرم رسمی
  //      سیستمِ قدیم (f qSumTa: «گزارش وضعیت مالی دانشکده و رشته تحصیلی در
  //      نیمسال»)
  //
  //  ستونهای منطقی/فیزیکیِ فرم (همان ۱۶ ستون منطقی، ۱۱ ستون فیزیکی):
  //    کد | رشته | ورودی | تعداد دانشجو |
  //    شهریه متغیر / شهریه ثابت | تخفیفات متغیر / تخفیفات ثابت |
  //    تخفیفات مبلغی / پرداختی‌ها | مساعده / مبالغ موضوعی |
  //    جمع بدهکار / جمع بستانکار | مانده بدهکار | مانده بستانکار
  //  هر گروهِ عددی در یک ستونِ فیزیکیِ دوخطی میآید (بالا = عنوانِ خطِ اول،
  //  پایین = عنوانِ خطِ دوم) و همان گروه همان دو مقدار را نشان میدهد.
  //  همهٔ جمع‌ها ترازند: جمع بدهکار − جمع بستانکار = ماندهِ هر گروه.
  // ══════════════════════════════════════════════════════════════════════
  if (kind === 'semester-major-detail') {
    if (!f.term || !f.universityId) {
      return {
        columns: [], rows: [], total: 0, page: 1, per: PER, totalPages: 1,
        summary: !f.universityId
          ? 'دانشگاه فعال مشخص نیست؛ ابتدا دانشگاه خود را انتخاب کنید.'
          : 'برای این گزارش ابتدا یک نیمسال را در فیلتر‌ها انتخاب کنید.',
      };
    }

    // fqSumTa / r1: ۱۱ ستون فیزیکی؛ بدون ستون ترکیبی «مانده/وضعیت».
    const columns = [
      { key: 'code', title: 'کد' },
      { key: 'major', title: 'رشته' },
      { key: 'entry', title: 'ورودی', format: 'YEAR' as const },
      { key: 'students', title: 'تعداد دانشجو', format: 'NUMBER' as const },
      { key: 'variable', title: 'شهریه متغیر', format: 'AMOUNT' as const, pair: 'p1', line: 'top' as const },
      { key: 'fixed', title: 'شهریه ثابت', format: 'AMOUNT' as const, pair: 'p1', line: 'bottom' as const },
      { key: 'discVar', title: 'تخفیفات متغیر', format: 'AMOUNT' as const, pair: 'p2', line: 'top' as const },
      { key: 'discFixed', title: 'تخفیفات ثابت', format: 'AMOUNT' as const, pair: 'p2', line: 'bottom' as const },
      { key: 'discAmount', title: 'تخفیفات مبلغی', format: 'AMOUNT' as const, pair: 'p3', line: 'top' as const },
      { key: 'paid', title: 'پرداختی‌ها', format: 'AMOUNT' as const, pair: 'p3', line: 'bottom' as const },
      { key: 'loan', title: 'مساعده', format: 'AMOUNT' as const, pair: 'p4', line: 'top' as const },
      { key: 'subject', title: 'مبالغ موضوعی', format: 'AMOUNT' as const, pair: 'p4', line: 'bottom' as const },
      { key: 'debit', title: 'جمع بدهکار', format: 'AMOUNT' as const, pair: 'p5', line: 'top' as const },
      { key: 'credit', title: 'جمع بستانکار', format: 'AMOUNT' as const, pair: 'p5', line: 'bottom' as const },
      { key: 'debtBalance', title: 'مانده بدهکار', format: 'AMOUNT' as const },
      { key: 'creditBalance', title: 'مانده بستانکار', format: 'AMOUNT' as const },
    ];

    const { rows: raw } = await loadLegacyFinancial({
      termCode: String(f.term),
      universityId: Number(f.universityId),
    });

    // تجمیع در سطح (دانشکدهٔ رشته × رشته × نیمسال ورود). باندِ دانشکده از رشتهٔ
    // فعلی می‌آید تا با نام رشته هم‌خوان باشد (PDF سما همین ساختار را دارد).
    type G = ReturnType<typeof withBalance> & {
      majorFacultyId: number; majorFaculty: string;
      majorCode: string; major: string; entryCode: string;
    };
    const map = new Map<string, G>();
    for (const r of raw) {
      const key = `${r.majorFacultyId}\x00${r.majorCode}\x00${r.entryCode}`;
      let g = map.get(key);
      if (!g) {
        g = {
          majorFacultyId: r.majorFacultyId, majorFaculty: r.majorFaculty,
          majorCode: r.majorCode, major: r.major, entryCode: r.entryCode,
          students: 0, variable: 0, fixed: 0, discVar: 0, discFixed: 0,
          discAmount: 0, paid: 0, loan: 0, subject: 0, debit: 0, credit: 0,
          debtBalance: 0, creditBalance: 0,
        };
        map.set(key, g);
      }
      g.students += r.students; g.variable += r.variable; g.fixed += r.fixed;
      g.discVar += r.discVar; g.discFixed += r.discFixed; g.discAmount += r.discAmount;
      g.paid += r.paid; g.loan += r.loan; g.subject += r.subject;
      g.debit += r.debit; g.credit += r.credit;
    }
    const gRows = Array.from(map.values()).map((g) => ({ ...g, ...withBalance(g) }));
    gRows.sort((a, b) =>
      a.majorFacultyId - b.majorFacultyId
      || (Number(a.majorCode) || 0) - (Number(b.majorCode) || 0)
      || (Number(a.entryCode) || 0) - (Number(b.entryCode) || 0)
      || a.majorCode.localeCompare(b.majorCode),
    );

    const rows: ReportRow[] = [];
    let curFacultyId = -1;
    let curMajorCode = '';
    let majorBucket: G[] = [];

    const flushMajor = () => {
      if (!majorBucket.length) return;
      const sub = sumTotals(majorBucket);
      rows.push({
        __kind: 'subtotal', __label: 'جمع رشته', __labelCol: 'major',
        code: '', major: 'جمع رشته', entry: '',
        students: sub.students, variable: sub.variable, fixed: sub.fixed,
        discVar: sub.discVar, discFixed: sub.discFixed, discAmount: sub.discAmount,
        paid: sub.paid, loan: sub.loan, subject: sub.subject,
        debit: sub.debit, credit: sub.credit,
        debtBalance: sub.debtBalance, creditBalance: sub.creditBalance,
      });
    };

    for (const g of gRows) {
      if (g.majorFacultyId !== curFacultyId) {
        flushMajor(); majorBucket = []; curMajorCode = '';
        rows.push({ __kind: 'band', __label: `دانشکده\n${g.majorFaculty}` });
        curFacultyId = g.majorFacultyId;
      }
      if (g.majorCode !== curMajorCode) {
        flushMajor(); majorBucket = []; curMajorCode = g.majorCode;
      }
      rows.push({
        code: g.majorCode,
        major: g.major,
        entry: g.entryCode,
        students: g.students,
        variable: g.variable, fixed: g.fixed,
        discVar: g.discVar, discFixed: g.discFixed,
        discAmount: g.discAmount, paid: g.paid,
        loan: g.loan, subject: g.subject,
        debit: g.debit, credit: g.credit,
        debtBalance: g.debtBalance, creditBalance: g.creditBalance,
      });
      majorBucket.push(g);
    }
    flushMajor();

    const grand = sumTotals(gRows);
    const r2: ReportResult = {
      columns,
      rows,
      total: gRows.length,
      page: 1,
      per: rows.length,
      totalPages: 1,
      totals: {
        code: '', major: 'جمع کل', entry: '',
        students: grand.students, variable: grand.variable, fixed: grand.fixed,
        discVar: grand.discVar, discFixed: grand.discFixed, discAmount: grand.discAmount,
        paid: grand.paid, loan: grand.loan, subject: grand.subject,
        debit: grand.debit, credit: grand.credit,
        debtBalance: grand.debtBalance, creditBalance: grand.creditBalance,
      },
      summary: '',
    };
    r2.summary = `${faAmount(gRows.length)} گروه (دانشکده × رشته × نیمسال ورود) — نیمسال ${faNum(String(f.term))}`
      + ` · تعداد دانشجو ${faAmount(grand.students)}`
      + ` · جمع بدهکار ${faAmount(grand.debit)}`
      + ` · جمع بستانکار ${faAmount(grand.credit)}`
      + pagedNote(r2);
    return r2;
  }

  return null;
}


