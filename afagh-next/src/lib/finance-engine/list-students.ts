import 'server-only';
import { and, asc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { db } from '@/db';
import { decryptPii, usersNcSearchBlind } from '@/lib/pii';
import {
  degree_level_configs, majors, payment_cheques, student_discounts, student_ledger,
  student_loans, student_sponsorships, students, users,
} from '@/db/schema';
import { computeTermAdjustments, toNum, type TermCharge } from '../finance-rules';
import { CREDIT_LEDGER_TYPES, DEBT_LEDGER_TYPES, ledgerTypesCsv } from '../ledger-balance';
import { escapeLikeChars, fullNameCond, toEnDigits } from '@/lib/persian-search';
import { groupMajorRows, type MajorOption } from './major-groups';

/**
 * ══════════════════════════════════════════════════════════════════════
 *  موتور کارتابل کارشناس مالی
 * ══════════════════════════════════════════════════════════════════════
 *
 *  نکتهٔ کلیدی (درسِ یک باگِ واقعی): ترتیبِ کارها اهمیت دارد.
 *  پیش‌تر ترتیب این بود:  «۵۰ ردیف از دیتابیس ← محاسبهٔ مانده ← فیلترِ
 *  بدهکاران ← صفحه‌بندی». نتیجه: فیلترِ بدهکاران **بعد** از صفحه‌بندی
 *  اعمال می‌شد، پس صفحه‌ها ناقص بودند و شمارنده‌ها با جمعیتِ واقعی
 *  نمی‌خواندند (مثلاً «۳۱ از ۴٬۴۸۰» با صفحه‌های ۹۰تایی).
 *
 *  حالا ترتیب درست است: «جمعیتِ کامل ← ماندهٔ همه ← فیلترِ بدهکاران ←
 *  مرتب‌سازی ← برشِ صفحه». مانده در SQL محاسبه می‌شود (روی کل جمعیتِ
 *  فیلتر‌شده) تا هم شمارش دقیق باشد و هم KPIها روی همان جمعیت خوانده شود.
 *
 *  ماندهٔ SQL دقیقاً معادلِ `computeTermAdjustments` است برای اجزای دفتر
 *  مالی (شهریه/اعتبار/پرداخت) — و تخفیف و بنیاد که درصدی‌اند همچنان با
 *  همان موتورِ JS صیقل می‌خورند (مسیرِ نادرِ refinement).
 */

export interface FinanceStudentRow {
  studentId: number;
  userId: number;
  studentCode: string | null;
  firstName: string | null;
  lastName: string | null;
  nationalCode: string | null;
  majorTitle: string | null;
  degreeTitle: string | null;
  entryYear: number | null;
  status: string | null;
  charges: number;
  discounts: number;
  sponsorships: number;
  payments: number;
  chequesCleared: number;
  loans: number;
  balance: number;
  pendingCheques: number;
}

export interface FinanceListFilters {
  /** وضعیت تحصیلی؛ پیش‌فرض ACTIVE و 'ALL' برای همهٔ وضعیت‌ها */
  status?: string | null;
  majorId?: number | null;
  /** گروهِ رشته (نمایندهٔ یک نامِ تکراری) — به همهٔ شناسه‌های گروه باز می‌شود */
  majorIds?: number[] | null;
  degreeLevelId?: number | null;
  entryYear?: number | null;
  search?: string | null;
  /** فقط دانشجویان بدهکار */
  onlyDebtors?: boolean;
  /** محدودکردن به فهرستِ مشخصی از دانشجویان (داخلی) */
  studentIds?: number[] | null;
  /** تعداد ردیف در هر صفحه */
  limit?: number;
  /** جابه‌جایی صفحه */
  offset?: number;
  universityId?: number | null;
  /**
   * دامنهٔ نیمسال: با تعویض سوییچر نیمسال، همهٔ اعداد فقط از همین نیمسال
   * خوانده می‌شوند. `null` یعنی «همهٔ نیمسال‌ها».
   */
  termId?: number | null;
}

/** خلاصهٔ اعداد کارتابل برای نوار KPI (جمع کل، نه فقط صفحهٔ جاری). */
export interface FinanceSummary {
  charges: number;
  discounts: number;
  sponsorships: number;
  payments: number;
  chequesCleared: number;
  loans: number;
  balance: number;
  pendingCheques: number;
  debtorCount: number;
  studentCount: number;
}

const ZERO_SUMMARY: FinanceSummary = {
  charges: 0, discounts: 0, sponsorships: 0, payments: 0,
  chequesCleared: 0, loans: 0, balance: 0, pendingCheques: 0,
  debtorCount: 0, studentCount: 0,
};

/** انواعِ تراکنش به‌صورت آرایهٔ متنیِ SQL. */
const DEBT_ARR = `ARRAY[${ledgerTypesCsv(DEBT_LEDGER_TYPES)}]::text[]`;
/**
 * «اعتبار» بدونِ پرداخت: در موتورِ JS، `PAYMENT`/`POS_PAYMENT` پیش از
 * بررسیِ اعتبار به کیف «پرداخت» می‌روند و دیگر جزوِ اعتبار شمرده نمی‌شوند.
 * همین تفکیک باید در SQL هم رعایت شود وگرنه پرداخت دوبار کسر می‌شود.
 */
const CREDIT_EX_PAY_TYPES = CREDIT_LEDGER_TYPES.filter(t => t !== 'PAYMENT' && t !== 'POS_PAYMENT');
const CREDIT_ARR = `ARRAY[${ledgerTypesCsv(CREDIT_EX_PAY_TYPES)}]::text[]`;
const PAY_ARR = `ARRAY['PAYMENT','POS_PAYMENT']::text[]`;

/**
 * شرط‌های فیلتر مشترک برای لیست / خلاصه / شمارنده — یک منبع واحد.
 * 🔒 دامنهٔ دانشگاه همیشه اعمال می‌شود (fail-closed روی id=0).
 */
function buildWhere(filters: FinanceListFilters, universityId?: number): SQL[] {
  const where: SQL[] = [];
  // پیش‌فرض: فقط دانشجویان با وضعیت ACTIVE — فهرست ۴۰هزارنفری همهٔ وضعیت‌ها
  // هم کند بود و هم بدهی/پرداختی دانش‌آموختگانِ قدیمی را با ترم جاری قاطی می‌کرد.
  const scopeStatus = filters.status ?? 'ACTIVE';
  if (scopeStatus !== 'ALL') where.push(eq(students.status, scopeStatus));
  const majorIds = filters.majorIds?.length ? filters.majorIds : filters.majorId ? [filters.majorId] : null;
  if (majorIds?.length) where.push(inArray(students.majorId, majorIds));
  if (filters.degreeLevelId) where.push(eq(students.degreeLevelId, filters.degreeLevelId));
  if (filters.entryYear) where.push(eq(students.entryYear, filters.entryYear));
  if (filters.studentIds?.length) where.push(inArray(students.id, filters.studentIds));
  const effectiveUniversityId = universityId ?? filters.universityId;
  if (effectiveUniversityId === 0) return []; // DENY_UNI → هیچ
  if (effectiveUniversityId !== null && effectiveUniversityId !== undefined) {
    where.push(eq(students.universityId, effectiveUniversityId));
  }
  if (filters.search && filters.search.trim()) {
    const q = filters.search.trim();
    /**
     * نرمال‌سازی فارسی — هم‌راستا با «دانشجویان» و «کارت دانشجویی» (`normCol`).
     * پیش‌تر نام‌ها با `ILIKE` خام سنجیده می‌شدند و «ي/ك/ة» یکسان نمی‌شدند؛
     * یعنی کاربری که با کیبورد فارسی «ذکریا» می‌زند، دانشجوی «ذكريا» را
     * پیدا نمی‌کرد (دادهٔ کهن با حروف عربی ذخیره شده است).
     *  • نام‌ها: `fullNameCond` روی «نام + نام خانوادگی» — تا «علی رضایی» یک‌جا،
     *    «رضایی علی» برعکس، و پسوندِ نام خانوادگی هر سه کار کنند.
     *  • شناسه‌ها (کد ملی/دانشجویی): فقط ارقام (`toEnDigits`)؛ حروف دست‌نخورده.
     */
    const codeLike = `%${escapeLikeChars(toEnDigits(q))}%`;
    const ncBlind = usersNcSearchBlind(q);
    const searchCond = or(
      fullNameCond(users.firstName, users.lastName, q)!,
      ncBlind
        ? eq(users.nationalCodeBlindIndex, ncBlind)
        : sql`1 = 0`,
      sql`${students.studentCode} ILIKE ${codeLike} ESCAPE '\\'`,
    );
    if (searchCond) where.push(searchCond);
  }
  return where;
}

/** شرط‌های دامنهٔ نیمسال برای هر پنج کوئری تجمیعی. */
function termConds(termId?: number | null) {
  const scopeTermId = typeof termId === 'number' && termId > 0 ? termId : null;
  return {
    scopeTermId,
    ledgerTermCond: scopeTermId ? eq(student_ledger.termId, scopeTermId) : undefined,
    discountTermCond: scopeTermId ? eq(student_discounts.termId, scopeTermId) : undefined,
    sponsorTermCond: scopeTermId ? eq(student_sponsorships.termId, scopeTermId) : undefined,
    chequeTermCond: scopeTermId ? eq(payment_cheques.termId, scopeTermId) : undefined,
    loanTermCond: scopeTermId ? eq(student_loans.termId, scopeTermId) : undefined,
  };
}

/**
 * رشته‌های یکسان در جدول `majors` چند رکوردِ تکراری دارند (ورودِ کهنهٔ سما).
 * کاربر در فهرستِ کشویی «الکتروتکنيک» را سه بار می‌دید و با انتخابِ یکی،
 * بقیهٔ دانشجویانِ همان رشته گم می‌شدند. اینجا هر نامِ یکسان در یک مقطع
 * به یک گروه تبدیل می‌شود و «نماینده» (بیشترین دانشجو) شناسهٔ گروه است.
 */

/**
 * بازکردنِ «نمایندهٔ رشته» به همهٔ شناسه‌های هم‌نامِ همان مقطع.
 * بدون این کار، انتخابِ یکی از رکورد‌های تکراری، بقیهٔ دانشجویان را حذف می‌کرد.
 */
async function expandMajorIds(majorId: number | null | undefined, universityId: number | null | undefined): Promise<number[] | null> {
  if (!majorId) return null;
  const rows = await db
    .select({ id: majors.id, name: majors.name, degreeLevelId: majors.degreeLevelId })
    .from(majors)
    .where(
      and(
        eq(majors.id, majorId),
        universityId && universityId > 0 ? eq(majors.universityId, universityId) : undefined,
      ),
    )
    .limit(1);
  const rep = rows[0];
  if (!rep) return [majorId];
  const sibs = await db
    .select({ id: majors.id })
    .from(majors)
    .where(
      and(
        eq(majors.name, rep.name),
        rep.degreeLevelId ? eq(majors.degreeLevelId, rep.degreeLevelId) : undefined,
        universityId && universityId > 0 ? eq(majors.universityId, universityId) : undefined,
      ),
    );
  return sibs.length ? sibs.map((s) => s.id) : [majorId];
}

/** ردیف خامِ محاسبهٔ مانده (از SQL). */
type RawBalance = {
  sid: number;
  code: string | null;
  charges: number;
  credits: number;
  pays: number;
  cheque_cleared: number;
  cheque_pending: number;
  loans: number;
  balance: number;
};

/**
 * درایور `pg` مقادیرِ numeric را به‌صورت رشته برمی‌گرداند و `db.execute`
 * بسته به نسخه، خروجی را یا به‌صورت `QueryResult.rows` می‌دهد یا خودِ آرایه.
 * این کمکی هر دو شکل را به یک آرایهٔ ساده تبدیل می‌کند.
 */
function extractRows(res: unknown): Record<string, unknown>[] {
  const raw = (res as { rows?: unknown } | null)?.rows ?? res;
  return Array.isArray(raw) ? (raw as Record<string, unknown>[]) : [];
}

/**
 * کوئریِ اصلیِ کارتابل: جمعیتِ کاملِ منطبق + ماندهٔ همه + شمارنده‌ها.
 *
 *  - `cand`  : دانشجویانِ منطبق با فیلتر (join کاربر فقط اگر جست‌وجو باشد)
 *  - `g`     : گروه‌بندیِ دفتر مالی به (دانشجو، ترم، نوع)
 *  - `bal`   : جمعِ شهریه/اعتبار/پرداخت در سطحِ دانشجو
 *  - `f0`    : ماندهٔ پایه (= شهریه − اعتبار − پرداخت − وام)
 *  - `f`     : همان با فیلترِ «فقط بدهکاران»
 *  - پنجره‌ها (OVER) جمع‌های KPI و شمارنده‌ها را روی *کل* جمعیت می‌دهند.
 */
async function fetchBalances(
  filters: FinanceListFilters,
  universityId: number | undefined,
  tc: ReturnType<typeof termConds>,
  opts: { onlyDebtors: boolean; limit: number | null; offset: number },
): Promise<{ rows: RawBalance[]; total: number; debtorTotal: number; sums: Record<string, number> }> {
  const where = buildWhere(filters, universityId);
  const hasSearch = !!(filters.search && filters.search.trim());
  // شرطِ فیلتر + joinِ کاربر (فقط وقتی جست‌وجو هست) — در همهٔ CTEها تکرار می‌شود
  // چون شرط‌ها به نامِ کاملِ جدول ارجاع می‌دهند (و alias‌کردن، آن‌ها را خراب می‌کند).
  const whereSql = where.length ? and(...where) : sql`TRUE`;
  const usersJoin = hasSearch ? sql`INNER JOIN users ON users.id = students."userId"` : sql``;

  const res = await db.execute(sql`
    WITH cand AS (
      SELECT students.id AS sid, students."studentCode" AS code
      FROM students
      ${usersJoin}
      WHERE ${whereSql}
    ),
    lg AS (
      -- جمعِ تک‌سطحی در سطحِ دانشجو (به‌جای گروه‌بندیِ سه‌تاییِ دانشجو/ترم/نوع
      -- که با ۴۲هزار دانشجو به ۶ ثانیه می‌رسید).
      SELECT l."studentId" AS sid,
        SUM(CASE WHEN l."transactionType" = ANY(${sql.raw(DEBT_ARR)}) THEN l.amount ELSE 0 END) AS debt_sum,
        SUM(CASE WHEN l."transactionType" = ANY(${sql.raw(CREDIT_ARR)}) THEN l.amount ELSE 0 END) AS credits,
        SUM(CASE WHEN l."transactionType" = ANY(${sql.raw(PAY_ARR)}) THEN l.amount ELSE 0 END) AS pays
      FROM student_ledger l
      JOIN students ON students.id = l."studentId"
      ${usersJoin}
      WHERE ${whereSql}
      ${tc.scopeTermId ? sql`AND l."termId" = ${tc.scopeTermId}` : sql``}
      GROUP BY 1
    ),
    negg AS (
      -- اصلاحِ «گروه‌های منفی»: موتورِ JS مجموعِ هر گروهِ (دانشجو، ترم، نوع) را
      -- در شهریه، به صفر کلیم می‌کند. اینجا فقط گروه‌های منفیِ نوعِ بدهی را
      -- می‌گیریم و برمی‌گردانیم (در عمل تقریباً همیشه هیچ‌کدام نیستند).
      SELECT l."studentId" AS sid, l."termId" AS tid, l."transactionType" AS tt, SUM(l.amount) AS amt
      FROM student_ledger l
      JOIN students ON students.id = l."studentId"
      ${usersJoin}
      WHERE ${whereSql}
        AND l."transactionType" = ANY(${sql.raw(DEBT_ARR)})
        AND l.amount < 0
      ${tc.scopeTermId ? sql`AND l."termId" = ${tc.scopeTermId}` : sql``}
      GROUP BY 1, 2, 3
      HAVING SUM(l.amount) < 0
    ),
    negs AS (SELECT sid, SUM(amt) AS neg_sum FROM negg GROUP BY 1),
    ln AS (
      SELECT l."studentId" AS sid, SUM(l.amount) AS amt
      FROM student_loans l
      JOIN students ON students.id = l."studentId"
      ${usersJoin}
      WHERE ${whereSql}
        AND l.status IN ('ACTIVE', 'SETTLED')
      ${tc.scopeTermId ? sql`AND l."termId" = ${tc.scopeTermId}` : sql``}
      GROUP BY 1
    ),
    ch AS (
      SELECT c."studentId" AS sid,
        SUM(CASE WHEN c.status = 'CLEARED' THEN c.amount ELSE 0 END) AS cleared,
        SUM(CASE WHEN c.status = 'PENDING' THEN c.amount ELSE 0 END) AS pending
      FROM payment_cheques c
      JOIN students ON students.id = c."studentId"
      ${usersJoin}
      WHERE ${whereSql}
      ${tc.scopeTermId ? sql`AND c."termId" = ${tc.scopeTermId}` : sql``}
      GROUP BY 1
    ),
    bal AS (
      SELECT c.sid, c.code,
        COALESCE(lg.debt_sum, 0) - COALESCE(negs.neg_sum, 0) AS charges,
        COALESCE(lg.credits, 0) AS credits,
        COALESCE(lg.pays, 0) AS pays
      FROM cand c
      LEFT JOIN lg ON lg.sid = c.sid
      LEFT JOIN negs ON negs.sid = c.sid
    ),
    f0 AS (
      SELECT b.sid, b.code, b.charges, b.credits, b.pays,
        COALESCE(c.cleared, 0) AS cheque_cleared,
        COALESCE(c.pending, 0) AS cheque_pending,
        COALESCE(l.amt, 0) AS loans,
        (b.charges - b.credits - b.pays - COALESCE(l.amt, 0)) AS balance
      FROM bal b
      LEFT JOIN ln l ON l.sid = b.sid
      LEFT JOIN ch c ON c.sid = b.sid
    ),
    tot AS (
      SELECT COUNT(*) AS n_all, COUNT(*) FILTER (WHERE balance > 0) AS n_debt FROM f0
    ),
    f AS (
      SELECT * FROM f0 ${opts.onlyDebtors ? sql`WHERE balance > 0` : sql``}
    )
    SELECT f.sid, f.code, f.charges, f.credits, f.pays,
      f.cheque_cleared, f.cheque_pending, f.loans, f.balance,
      (SELECT n_all FROM tot) AS total_all,
      (SELECT n_debt FROM tot) AS total_debtors,
      COALESCE(SUM(f.charges) OVER (), 0) AS sum_charges,
      COALESCE(SUM(f.credits) OVER (), 0) AS sum_credits,
      COALESCE(SUM(f.pays) OVER (), 0) AS sum_pays,
      COALESCE(SUM(f.cheque_cleared) OVER (), 0) AS sum_cheque_cleared,
      COALESCE(SUM(f.cheque_pending) OVER (), 0) AS sum_cheque_pending,
      COALESCE(SUM(f.loans) OVER (), 0) AS sum_loans,
      COALESCE(SUM(f.balance) OVER (), 0) AS sum_balance
    FROM f
    ORDER BY f.balance DESC, f.code ASC NULLS LAST
    ${opts.limit !== null
      // اگر کاربر صفحه‌ای بیرون از بازه را باز کند (مثلاً بعد از عوض‌کردن
      // فیلتر)، به‌جای جدولِ خالی، آخرین ردیفِ موجود نمایش داده می‌شود.
      ? sql`LIMIT ${opts.limit} OFFSET LEAST(${opts.offset}::bigint, GREATEST((SELECT COUNT(*) FROM f) - 1, 0))`
      : sql``}
  `);

  const list = extractRows(res);
  const rows: RawBalance[] = list.map((r) => ({
    sid: Number(r.sid),
    code: (r.code ?? null) as string | null,
    charges: Number(r.charges ?? 0),
    credits: Number(r.credits ?? 0),
    pays: Number(r.pays ?? 0),
    cheque_cleared: Number(r.cheque_cleared ?? 0),
    cheque_pending: Number(r.cheque_pending ?? 0),
    loans: Number(r.loans ?? 0),
    balance: Number(r.balance ?? 0),
  }));
  const meta = (Array.isArray(list) && list[0] ? list[0] : {}) as Record<string, unknown>;
  const sum = (k: string) => Number(meta[k] ?? 0);
  return {
    rows,
    total: Number(meta.total_all ?? 0),
    debtorTotal: Number(meta.total_debtors ?? 0),
    sums: {
      charges: sum('sum_charges'),
      credits: sum('sum_credits'),
      pays: sum('sum_pays'),
      chequesCleared: sum('sum_cheque_cleared'),
      pendingCheques: sum('sum_cheque_pending'),
      loans: sum('sum_loans'),
      balance: sum('sum_balance'),
    },
  };
}

/**
 * صیقلِ دقیق: تخفیف و بنیاد درصدی‌اند و باید با همان موتورِ JS
 * (`computeTermAdjustments`) حساب شوند. اگر در دامنهٔ فیلتر هیچ
 * تخفیف/بنیادی نباشد — که در عمل همیشه همین‌طور است — این مسیر خالی
 * می‌ماند و صفر هزینه دارد.
 */
async function refineWithAdjustments(
  filters: FinanceListFilters,
  universityId: number | undefined,
  tc: ReturnType<typeof termConds>,
): Promise<Map<number, { discountAdj: number; sponsorAdj: number }>> {
  const out = new Map<number, { discountAdj: number; sponsorAdj: number }>();
  const where = buildWhere(filters, universityId);
  const hasSearch = !!(filters.search && filters.search.trim());
  const whereSql = where.length ? and(...where) : sql`TRUE`;
  const usersJoin = hasSearch ? sql`INNER JOIN users ON users.id = students."userId"` : sql``;
  const affected = await db.execute(sql`
    SELECT DISTINCT d."studentId" AS sid
    FROM student_discounts d
    JOIN students ON students.id = d."studentId"
    ${usersJoin}
    WHERE d.status = 'APPROVED' AND ${whereSql}
    ${tc.scopeTermId ? sql`AND d."termId" = ${tc.scopeTermId}` : sql``}
    UNION
    SELECT DISTINCT sp."studentId" AS sid
    FROM student_sponsorships sp
    JOIN students ON students.id = sp."studentId"
    ${usersJoin}
    WHERE sp.status IN ('CONFIRMED', 'PAID') AND ${whereSql}
    ${tc.scopeTermId ? sql`AND sp."termId" = ${tc.scopeTermId}` : sql``}
  `);
  const affectedIds = extractRows(affected)
    .map((r) => Number(r.sid))
    .filter((n: number) => Number.isFinite(n));
  if (!affectedIds.length) return out;

  const [ledgerAgg, discountRows, sponsorRows] = await Promise.all([
    db.select({
      studentId: student_ledger.studentId,
      termId: student_ledger.termId,
      transactionType: student_ledger.transactionType,
      total: sql<number>`SUM(${student_ledger.amount})`,
    }).from(student_ledger)
      .where(and(inArray(student_ledger.studentId, affectedIds), tc.ledgerTermCond))
      .groupBy(student_ledger.studentId, student_ledger.termId, student_ledger.transactionType),

    db.select({
      id: student_discounts.id,
      studentId: student_discounts.studentId,
      termId: student_discounts.termId,
      kind: student_discounts.kind,
      percent: student_discounts.percent,
      amount: student_discounts.amount,
    }).from(student_discounts)
      .where(and(inArray(student_discounts.studentId, affectedIds), eq(student_discounts.status, 'APPROVED'), tc.discountTermCond)),

    db.select({
      id: student_sponsorships.id,
      studentId: student_sponsorships.studentId,
      termId: student_sponsorships.termId,
      coverageKind: student_sponsorships.coverageKind,
      percent: sql<string>`GREATEST(${student_sponsorships.fixedPercent}, ${student_sponsorships.variablePercent})`,
      amount: student_sponsorships.amount,
    }).from(student_sponsorships)
      .where(and(
        inArray(student_sponsorships.studentId, affectedIds),
        inArray(student_sponsorships.status, ['CONFIRMED', 'PAID']),
        tc.sponsorTermCond,
      )),
  ]);

  const termChargesByStudent = new Map<number, TermCharge[]>();
  for (const r of ledgerAgg) {
    const type = String(r.transactionType).toUpperCase();
    if (!DEBT_LEDGER_TYPES.includes(type as (typeof DEBT_LEDGER_TYPES)[number])) continue;
    const arr = termChargesByStudent.get(r.studentId) || [];
    arr.push({ termId: r.termId ?? 0, charges: toNum(r.total) });
    termChargesByStudent.set(r.studentId, arr);
  }
  const discountsByStudent = new Map<number, typeof discountRows>();
  for (const d of discountRows) {
    const arr = discountsByStudent.get(d.studentId) || [];
    arr.push(d);
    discountsByStudent.set(d.studentId, arr);
  }
  const sponsorsByStudent = new Map<number, typeof sponsorRows>();
  for (const sp of sponsorRows) {
    const arr = sponsorsByStudent.get(sp.studentId) || [];
    arr.push(sp);
    sponsorsByStudent.set(sp.studentId, arr);
  }

  for (const [studentId, termCharges] of termChargesByStudent) {
    const adjustments = computeTermAdjustments({
      termCharges,
      discounts: discountsByStudent.get(studentId) || [],
      sponsorships: sponsorsByStudent.get(studentId) || [],
    });
    const discountAdj = adjustments.reduce((a, t) => a + t.discounts, 0);
    const sponsorAdj = adjustments.reduce((a, t) => a + t.sponsorships, 0);
    if (discountAdj || sponsorAdj) out.set(studentId, { discountAdj, sponsorAdj });
  }
  return out;
}

/** جزئیاتِ نمایشیِ صفحه (نام، رشته، مقطع، کد) — فقط برای ردیف‌های همان صفحه. */
async function fetchStudentDetails(ids: number[]): Promise<Map<number, {
  userId: number; studentCode: string | null; firstName: string | null; lastName: string | null;
  nationalCode: string | null; majorTitle: string | null; degreeTitle: string | null;
  entryYear: number | null; status: string | null;
}>> {
  const map = new Map<number, Awaited<ReturnType<typeof fetchStudentDetails>> extends Map<number, infer V> ? V : never>();
  if (!ids.length) return map;
  const rows = await db
    .select({
      studentId: students.id,
      userId: students.userId,
      studentCode: students.studentCode,
      firstName: users.firstName,
      lastName: users.lastName,
      nationalCodeEnc: users.nationalCodeEnc,
      majorTitle: majors.name,
      degreeTitle: degree_level_configs.title,
      entryYear: students.entryYear,
      status: students.status,
    })
    .from(students)
    .innerJoin(users, eq(users.id, students.userId))
    .leftJoin(majors, eq(majors.id, students.majorId))
    .leftJoin(degree_level_configs, eq(degree_level_configs.id, students.degreeLevelId))
    .where(inArray(students.id, ids));
  for (const r of rows) map.set(r.studentId, { ...r, nationalCode: decryptPii(r.nationalCodeEnc) });
  return map;
}

export interface FinanceWorklistResult {
  rows: FinanceStudentRow[];
  summary: FinanceSummary;
  /** تعدادِ کلِ جمعیتِ فیلتر‌شده (بدون فیلترِ بدهکاران). */
  total: number;
  /** تعدادِ بدهکاران در جمعیتِ فیلتر‌شده. */
  debtorTotal: number;
  /** آیا فیلترِ «فقط بدهکاران» روشن است. */
  onlyDebtors: boolean;
}

/**
 * موتورِ یکپارچهٔ کارتابل: هم ردیف‌های صفحه و هم خلاصهٔ KPI از *یک* محاسبه.
 * (پیش‌تر این دو جدا بودند و گاهی با هم نمی‌خواندند.)
 */
export async function getFinanceWorklist(
  filters: FinanceListFilters = {},
  universityId?: number,
  opts: { limit?: number; offset?: number } = {},
): Promise<FinanceWorklistResult> {
  const eff = universityId ?? filters.universityId;
  if (eff === 0) {
    return { rows: [], summary: { ...ZERO_SUMMARY }, total: 0, debtorTotal: 0, onlyDebtors: !!filters.onlyDebtors };
  }
  const limit = Math.min(Math.max(opts.limit ?? filters.limit ?? 50, 1), 2000);
  const offset = Math.max(opts.offset ?? filters.offset ?? 0, 0);
  const onlyDebtors = !!filters.onlyDebtors;
  const tc = termConds(filters.termId);

  // رشتهٔ انتخابی به همهٔ رکورد‌های هم‌نام باز می‌شود.
  const majorIds = filters.majorIds?.length ? filters.majorIds : await expandMajorIds(filters.majorId, eff ?? null);
  const effectiveFilters: FinanceListFilters = { ...filters, majorIds: majorIds ?? undefined };

  const core = await fetchBalances(effectiveFilters, universityId, tc, { onlyDebtors, limit, offset });

  // صیقلِ تخفیف/بنیاد — فقط وقتی واقعاً ردیفی در دامنه هست.
  const adjustments = await refineWithAdjustments(effectiveFilters, universityId, tc);
  const applyAdj = (r: RawBalance) => {
    const adj = adjustments.get(r.sid);
    if (!adj) return r;
    return {
      ...r,
      credits: r.credits + adj.discountAdj,
      balance: r.balance - adj.discountAdj - adj.sponsorAdj,
    };
  };

  let rows: RawBalance[] = core.rows.map(applyAdj);
  let sums = { ...core.sums };
  let total = core.total;
  let debtorTotal = core.debtorTotal;
  if (adjustments.size) {
    /**
     * صیقلِ دقیق روی *کل* جمعیت (نه فقط صفحهٔ جاری): جمع‌های KPI باید با
     * مانده‌های نمایش‌داده‌شده بخوانند.
     */
    const affectedIds = [...adjustments.keys()];
    const affectedBal = await fetchBalances(
      { ...effectiveFilters, studentIds: affectedIds, onlyDebtors: false },
      universityId, tc, { onlyDebtors: false, limit: null, offset: 0 },
    );
    const affMap = new Map(affectedBal.rows.map((r) => [r.sid, r]));
    const dropped: RawBalance[] = [];
    for (const [sid, adj] of adjustments) {
      const base = affMap.get(sid);
      if (!base) continue;
      const adjCredits = base.credits + adj.discountAdj;
      const adjBalance = base.balance - adj.discountAdj - adj.sponsorAdj;
      // در حالتِ «فقط بدهکاران»، مجموعه = {ماندهٔ پایه > 0}؛ پس اثرِ صیقل
      // فقط برای کسانی اعمال می‌شود که در همان مجموعه‌اند.
      const inSet = !onlyDebtors || base.balance > 0;
      if (inSet) {
        sums.credits += adj.discountAdj;
        sums.balance -= adj.discountAdj + adj.sponsorAdj;
      }
      if (onlyDebtors && base.balance > 0 && adjBalance <= 0) {
        dropped.push({ ...base, credits: adjCredits, balance: adjBalance });
      }
    }
    if (dropped.length) {
      total = Math.max(0, total - dropped.length);
      debtorTotal = Math.max(0, debtorTotal - dropped.length);
      for (const d of dropped) {
        sums.charges -= d.charges;
        sums.credits -= d.credits;
        sums.pays -= d.pays;
        sums.chequesCleared -= d.cheque_cleared;
        sums.pendingCheques -= d.cheque_pending;
        sums.loans -= d.loans;
        sums.balance -= d.balance;
      }
    }
    // مرتب‌سازیِ دوبارهٔ صفحه پس از صیقل (ماندهٔ نهایی)
    rows.sort((a, b) => b.balance - a.balance || String(a.code ?? '').localeCompare(String(b.code ?? '')));
  }

  const details = await fetchStudentDetails(rows.map((r) => r.sid));
  const out: FinanceStudentRow[] = rows.map((r) => {
    const d = details.get(r.sid);
    return {
      studentId: r.sid,
      userId: d?.userId ?? 0,
      studentCode: d?.studentCode ?? r.code,
      firstName: d?.firstName ?? null,
      lastName: d?.lastName ?? null,
      nationalCode: d?.nationalCode ?? null,
      majorTitle: d?.majorTitle ?? null,
      degreeTitle: d?.degreeTitle ?? null,
      entryYear: d?.entryYear ?? null,
      status: d?.status ?? null,
      charges: r.charges,
      discounts: r.credits,
      sponsorships: 0,
      payments: r.pays,
      chequesCleared: r.cheque_cleared,
      loans: r.loans,
      balance: r.balance,
      pendingCheques: r.cheque_pending,
    };
  });

  const summary: FinanceSummary = {
    charges: sums.charges,
    discounts: sums.credits,
    sponsorships: 0,
    payments: sums.pays,
    chequesCleared: sums.chequesCleared,
    loans: sums.loans,
    balance: sums.balance,
    pendingCheques: sums.pendingCheques,
    debtorCount: debtorTotal,
    studentCount: onlyDebtors ? debtorTotal : total,
  };

  return { rows: out, summary, total: onlyDebtors ? debtorTotal : total, debtorTotal, onlyDebtors };
}

/** لیست صفحه‌بندی‌شده برای جدول کارتابل. */
export async function listFinanceStudents(
  filters: FinanceListFilters = {}, universityId?: number
): Promise<FinanceStudentRow[]> {
  const res = await getFinanceWorklist(filters, universityId, {
    limit: filters.limit ?? 50,
    offset: filters.offset ?? 0,
  });
  return res.rows;
}

/** خلاصهٔ اعداد کارتابل روی کل دانشجویانِ فیلتر‌شده (نوار KPI). */
const SUMMARY_TTL_MS = 60_000;
const summaryCache = new Map<string, { at: number; value: FinanceSummary }>();
export async function summarizeFinanceStudents(
  filters: FinanceListFilters = {}, universityId?: number
): Promise<FinanceSummary> {
  const key = JSON.stringify({ filters, universityId: universityId ?? null });
  const hit = summaryCache.get(key);
  if (hit && Date.now() - hit.at < SUMMARY_TTL_MS) return hit.value;
  const res = await getFinanceWorklist({ ...filters, onlyDebtors: false }, universityId, { limit: 1, offset: 0 });
  const value = res.summary;
  if (summaryCache.size >= 50) {
    const oldest = summaryCache.keys().next().value;
    if (oldest !== undefined) summaryCache.delete(oldest);
  }
  summaryCache.set(key, { at: Date.now(), value });
  return value;
}

/** تعداد کل دانشجویانِ مطابق فیلتر — برای نوار صفحه‌بندی. */
export async function countFinanceStudents(
  filters: FinanceListFilters = {}, universityId?: number
): Promise<number> {
  const eff = universityId ?? filters.universityId;
  if (eff === 0) return 0;
  const where = buildWhere(filters, universityId);
  const hasSearch = !!(filters.search && filters.search.trim());
  let baseQuery: any = db
    .select({ c: sql<number>`count(*)::bigint` })
    .from(students);
  if (hasSearch) {
    baseQuery = baseQuery.innerJoin(users, eq(users.id, students.userId));
  }
  const [row] = await baseQuery.where(where.length ? and(...where) : undefined);
  return Number(row?.c ?? 0);
}

/**
 * گزینه‌های فیلتر کارتابل — رشته، مقطع و ورودی‌های موجود در دیتابیس.
 * رشته‌ها به دانشگاهِ جاری محدود و رکورد‌های تکراریِ هم‌نام ادغام می‌شوند.
 */
export async function listFinanceFilterOptions({ universityId }: { universityId?: number } = {}): Promise<{
  majors: MajorOption[];
  degrees: { id: number; title: string }[];
  entryYears: number[];
}> {
  const scoped = universityId && universityId > 0;
  const [majorRows, degreeRows, yearRows] = await Promise.all([
    db
      .select({
        id: majors.id,
        name: majors.name,
        degreeLevelId: majors.degreeLevelId,
        degreeTitle: degree_level_configs.title,
        cnt: sql<number>`(
          select count(*)::int from students s
          where s."majorId" = ${majors.id}
            ${scoped ? sql`and s."universityId" = ${universityId}` : sql``}
        )`,
      })
      .from(majors)
      .leftJoin(degree_level_configs, eq(degree_level_configs.id, majors.degreeLevelId))
      .where(scoped ? eq(majors.universityId, universityId!) : undefined)
      .orderBy(asc(majors.name)),
    db.select({ id: degree_level_configs.id, title: degree_level_configs.title })
      .from(degree_level_configs).orderBy(asc(degree_level_configs.title)),
    db.selectDistinct({ entryYear: students.entryYear }).from(students)
      // 🔒 دانشگاهِ ۰/نامشخص ⇒ هیچ ورودی‌ای
      .where(scoped ? eq(students.universityId, universityId!) : sql`1 = 0`),
  ]);

  const entryYears = yearRows
    .map((r) => r.entryYear)
    .filter((y): y is number => y !== null && y !== undefined)
    .sort((a, b) => b - a);

  // فقط رشته‌هایی که در این دانشگاه دانشجو دارند — بقیه انتخاب‌پذیر نیستند.
  const grouped = groupMajorRows(
    majorRows
      .filter((m) => m.cnt > 0)
      .map((m) => ({
        id: m.id,
        name: m.name,
        degreeLevelId: m.degreeLevelId,
        degreeTitle: m.degreeTitle,
        cnt: Number(m.cnt ?? 0),
      })),
  );

  return {
    majors: grouped,
    degrees: degreeRows.map((d) => ({ id: d.id, title: d.title })),
    entryYears,
  };
}
