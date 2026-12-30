import { toJalaliDisplay } from '@/lib/shamsi';
import { formatJalaliDateTime } from '@/lib/calendar';
import Link from 'next/link';
import { and, desc, eq, isNull, or, sql } from 'drizzle-orm';
import { requireRole } from '@/lib/auth';
import { computeFormulaTuition } from '@/lib/finance-engine';
import { getStudentFinanceForActor } from '../actions/shared';
import { computeTermTuition } from '@/lib/tuition-engine';
import { getCurrentUniversity } from '@/lib/university-scope';
import { escapeLikeChars, fullNameCond, toEnDigits } from '@/lib/persian-search';
import { decryptPii, usersNcSearchBlind } from '@/lib/pii';
import { faDigits } from '@/lib/calendar';
import { db } from '@/db';
import { degree_level_configs, financial_clearances, majors, student_ledger, students, users } from '@/db/schema';
import { welfare_funds } from '@/db/schema-welfare';
import SubHeader from '@/components/SubHeader';
import FishPaymentForm from './FishPaymentForm';
import ClearanceForm from './ClearanceForm';
import LedgerRecent from './LedgerRecent';
import FinanceStudentClient from '../student/[id]/FinanceStudentClient';

export const dynamic = 'force-dynamic';

const FINANCE = ['ADMIN', 'FINANCE_EXPERT', 'FINANCE'];

const fa = (n: number) => Number(n || 0).toLocaleString('fa-IR');

/** تاریخ شمسی خوانا؛ تهی → خط تیره */
function jdate(d: string | Date | null | undefined): string {
  // گارد شمسی: برچسب ذخیرهشده («1405-10-22») را سالِ میلادی تفسیر نکن.
  return toJalaliDisplay(d);
}

/** برچسب فارسی انواع تراکنش دفتر مالی (همراستا با ledger-balance.ts) */
const TXN_FA: Record<string, string> = {
  TUITION_FIXED: 'شهریهٔ ثابت',
  TUITION_VARIABLE: 'شهریهٔ متغیر',
  TUITION_CHARGE: 'شارژ فرمولی',
  CHARGE: 'بدهی',
  PAYMENT: 'پرداخت',
  POS_PAYMENT: 'کارتخوان',
  POS_REFUND: 'برگشت POS',
  DISCOUNT_FIXED: 'تخفیف ثابت',
  DISCOUNT_VARIABLE: 'تخفیف متغیر',
  SUBJECT_ADDITIVE: 'مبلغ موضوعی (+)',
  SUBJECT_DEDUCTIVE: 'مبلغ موضوعی (−)',
  SPONSORSHIP: 'پوشش بنیاد',
  LOAN: 'وام',
  CREDIT: 'اعتبار',
  TUITION_BATES: 'قسط شهریه',
  TUITION_BATES_FIXED: 'قسط ثابت',
  TUITION_BATES_VARIABLE: 'قسط متغیر',
  TUITION_BATES_AMOUNT: 'قسط مبلغی',
  TUITION_ADJUST_DEC: 'تعدیل (−)',
  TUITION_ADJUST_INC: 'تعدیل (+)',
};
const DEPOSIT_FA: Record<string, string> = {
  CASH: 'نقدی', BANK: 'بانکی', ONLINE: 'آنلاین', POS: 'کارتخوان', CHEQUE: 'چک',
  SPONSOR: 'طرح/مبدأ', LOAN: 'وام',
};

/** کاشی‌های تنظیمات — همان منو‌های سیستم قدیمی، هرکدام ماژول خودش را دارد */
const SETTINGS_TILES: { href: string; icon: string; title: string }[] = [
  { href: '/admin/finance/rules', icon: '🧮', title: 'فرمول‌های شهریه (تخصیص)' },
  { href: '/admin/finance/student-formula', icon: '🎯', title: 'فرمول ویژهٔ دانشجو' },
  { href: '/admin/finance/course-tuition', icon: '📚', title: 'شهریهٔ ویژهٔ درس و دانشجو' },
  { href: '/admin/finance/coefficients', icon: '⚙️', title: 'ضرایب شهریه' },
  { href: '/admin/finance/subject-fees', icon: '🏷️', title: 'مبالغ موضوعی (گروهی/فردی)' },
  { href: '/admin/finance/time-control', icon: '⏱️', title: 'کنترل زمانی و وضعیت مالی نیمسال' },
  { href: '/admin/finance/reconciliation', icon: '✅', title: 'تطبیق بانکی' },
  { href: '/admin/finance/base-data', icon: '🏛️', title: 'کد‌های مبنا و انواع تخفیف/بنیاد‌ها' },
  { href: '/admin/finance/base-data?entity=course-modes', icon: '🎓', title: 'کد‌های دوره و شهریه‌پردازی (معافیت)' },
  { href: '/admin/finance/pos', icon: '💳', title: 'کارتخوان (POS)' },
  { href: '/admin/finance/reports', icon: '📊', title: 'گزارش‌های مالی' },
];

type SearchParams = { q?: string; student?: string; pay?: string };

type Candidate = {
  id: number;
  studentCode: string | null;
  fullName: string;
  nationalCode: string | null;
  majorTitle: string | null;
  degreeTitle: string | null;
  entryYear: number | null;
  status: string | null;
};

export default async function FinanceDeskPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireRole(FINANCE);
  const sp = await searchParams;
  const currentUniversity = await getCurrentUniversity();
  const uniId = currentUniversity?.id;

  // ════════════════ مسیریابی ════════════════
  const q = (sp.q ?? '').trim();
  const studentParam = Number(sp.student);
  const payParam = Number(sp.pay);

  // نمای کامل پرونده
  if (Number.isFinite(studentParam) && studentParam > 0) {
    return <StudentDesk studentId={studentParam} uniId={uniId} />;
  }
  // ثبت پرداخت سریع بدون بازکردن پروندهٔ تحصیلی (فرم «ثبت پرداختی شهریه بدون تحصیل» قدیمی)
  if (Number.isFinite(payParam) && payParam > 0) {
    return <PayOnlyDesk studentId={payParam} uniId={uniId} />;
  }

  let candidates: Candidate[] | null = null;
  let searchError: string | null = null;

  if (!studentParam && q.length >= 2) {
    // نام‌ها با «ي/ك/ة» یکسان می‌شوند و «نام + نام خانوادگی» یک‌جا جست‌وجو می‌شود.
    const needle = `%${escapeLikeChars(toEnDigits(q))}%`;
    try {
      const rows = await db.select({
        id: students.id,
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
        .where(and(
          or(
            fullNameCond(users.firstName, users.lastName, q)!,
            (() => { const b = usersNcSearchBlind(q); return b ? eq(users.nationalCodeBlindIndex, b) : sql`1 = 0`; })(),
            sql`${students.studentCode} ILIKE ${needle} ESCAPE '\\'`,
          ),
          uniId ? or(eq(students.universityId, uniId), isNull(students.universityId)) : undefined,
        ))
        .orderBy(desc(students.id))
        .limit(10);
      candidates = rows.map((r) => ({
        id: r.id,
        studentCode: r.studentCode,
        fullName: `${r.firstName || ''} ${r.lastName || ''}`.trim(),
        nationalCode: decryptPii(r.nationalCodeEnc),
        majorTitle: r.majorTitle,
        degreeTitle: r.degreeTitle,
        entryYear: r.entryYear,
        status: r.status,
      }));
    } catch (e) {
      searchError = e instanceof Error ? e.message : 'خطا در جستجو';
    }
    if (candidates && candidates.length === 1) {
      // دقیقاً یک نتیجه → مستقیم روی پرونده برو
      return <StudentDesk studentId={candidates[0].id} uniId={uniId} />;
    }
  }

  return (
    <div className="space-y-4" dir="rtl">
      {/* سربرگ */}
      <SubHeader
        titleLevel={1}
        printHidden={false}
        title={<><span aria-hidden="true">🎯</span> میز کار مالی کارشناس</>}
        subtitle="با شمارهٔ دانشجویی، کد ملی یا نام جستجو کنید تا کل پروندهٔ مالی دانشجو یکجا باز شود."
        controls={(
          <form action="/admin/finance/desk" method="get" className="flex w-full max-w-xl gap-2">
            <input
              name="q"
              defaultValue={q}
              placeholder="شمارهٔ دانشجویی / کد ملی / نام و نام خانوادگی…"
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              autoFocus
            />
            <button type="submit" className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-black text-white hover:bg-emerald-800">
              <span aria-hidden="true">🔍</span> جستجو
            </button>
          </form>
        )}
      />

      {searchError && (
        <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">خطا در جستجو: {searchError}</p>
      )}

      {candidates && candidates.length === 0 && (
        <p className="card px-3 py-3 text-xs text-slate-600">
          نتیجه‌ای برای «{q}» یافت نشد. شمارهٔ دانشجویی کامل یا کد ملی را امتحان کنید.
        </p>
      )}

      {candidates && candidates.length > 1 && (
        <div className="card space-y-2 p-4">
          <h3 className="text-sm font-black text-slate-800">{candidates.length} دانشجو یافت شد — یکی را انتخاب کنید:</h3>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {candidates.map((c) => (
              <div key={c.id} className="rounded-lg border border-slate-200 bg-white p-3 text-xs transition-colors hover:border-emerald-400">
                <Link prefetch={false} href={`/admin/finance/desk?student=${c.id}`} className="block">
                  <p className="font-bold text-slate-900 hover:text-emerald-700">{c.fullName}</p>
                  <p className="mt-1 text-3xs text-slate-500">
                    {c.studentCode ? `کد: ${c.studentCode}` : 'بدون شمارهٔ دانشجویی'}
                    {c.nationalCode ? ` — ملی: ${c.nationalCode}` : ''}
                  </p>
                  <p className="text-3xs text-slate-500">
                    {[c.degreeTitle, c.majorTitle].filter(Boolean).join(' / ') || '—'}{c.entryYear ? ` — ورودی ${faDigits(String(c.entryYear))}` : ''}
                  </p>
                </Link>
                <div className="mt-2 flex gap-1.5">
                  <Link prefetch={false} href={`/admin/finance/desk?student=${c.id}`} className="rounded border border-slate-200 px-2 py-0.5 text-3xs font-bold text-slate-600 hover:bg-slate-50"><span aria-hidden="true">📂</span> پروندهٔ کامل</Link>
                  <Link prefetch={false} href={`/admin/finance/desk?pay=${c.id}`} className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-3xs font-bold text-emerald-700 hover:bg-emerald-100"><span aria-hidden="true">💵</span> پرداخت سریع</Link>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <SettingsTiles />
    </div>
  );
}

function SettingsTiles() {
  return (
    <div className="card p-4 print:hidden">
      <h3 className="mb-3 text-sm font-black text-slate-800"><span aria-hidden="true">⚙️</span> تنظیمات و ماژول‌های مالی</h3>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {SETTINGS_TILES.map((t) => (
          <Link
            key={t.href}
            href={t.href}
            prefetch={false}
            className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs font-bold text-slate-700 transition-colors hover:border-emerald-400 hover:bg-emerald-50"
          >
            <span aria-hidden className="text-base">{t.icon}</span>
            <span>{t.title}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════
//  نمای پرداخت سریع — فقط هویت + فرم فیش، بدون پروندهٔ تحصیلی کامل
//  (معادل فرم «ثبت پرداختی شهریه بدون تحصیل دانشجو» سیستم قدیمی:
//   پرداخت به هر دانشجو — حتی بدون ثبت‌نام نیمسال — در همان مسیر یکتای
//   دفتر مالی ثبت میشود.)
// ══════════════════════════════════════════════════════════════════════

async function PayOnlyDesk({ studentId, uniId }: { studentId: number; uniId?: number }) {
  const finRes = await getStudentFinanceForActor(studentId);
  const fin = finRes.ok ? finRes.finance : null;

  if (!fin) {
    return (
      <div className="card p-4 text-sm text-rose-700" dir="rtl">
        دانشجو یافت نشد یا متعلق به دانشگاه دیگری است.{' '}
        <Link prefetch={false} href="/admin/finance/desk" className="font-bold underline">بازگشت به جستجو</Link>
      </div>
    );
  }

  const { student, terms, totals } = fin;
  const currentTerm = terms.find((t) => t.isCurrent === 1) || terms[0] || null;
  const balanceTone = totals.balance > 0 ? 'text-rose-700' : totals.balance < 0 ? 'text-emerald-700' : 'text-slate-800';

  return (
    <div className="mx-auto max-w-3xl space-y-4" dir="rtl">
      <SubHeader
        titleLevel={1}
        printHidden={false}
        title={<><span aria-hidden="true">💵</span> ثبت پرداخت سریع — {student.fullName}</>}
        subtitle={<>
          {student.studentCode ? `کد دانشجویی ${student.studentCode}` : 'بدون شمارهٔ دانشجویی'}
          {student.majorTitle ? ` — ${student.majorTitle}` : ''}
          {student.status ? ` — وضعیت: ${student.status}` : ''}
        </>}
        controls={(
          <>
            <Link prefetch={false} href="/admin/finance/desk" className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"><span aria-hidden="true">🔍</span> جستجوی جدید</Link>
            <Link prefetch={false} href={`/admin/finance/desk?student=${studentId}`} className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"><span aria-hidden="true">📂</span> پروندهٔ کامل</Link>
          </>
        )}
      />
      <div className="grid grid-cols-3 gap-2 text-xs">
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-800/60"><span className="text-3xs text-slate-500 dark:text-slate-400">ماندهٔ بدهی: </span><span className="font-bold tabular-nums text-slate-800 dark:text-slate-100">{fa(Math.abs(totals.balance))} ریال</span></div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-800/60"><span className="text-3xs text-slate-500 dark:text-slate-400">ناخالص شهریه: </span><span className="font-bold tabular-nums text-slate-800 dark:text-slate-100">{fa(totals.charges)} ریال</span></div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-800/60"><span className="text-3xs text-slate-500 dark:text-slate-400">وصولی: </span><span className={`font-bold tabular-nums ${balanceTone}`}>{fa(totals.payments)} ریال</span></div>
      </div>

      <div id="desk-payment" className="scroll-mt-4">
        <FishPaymentForm
          studentId={studentId}
          terms={terms}
          defaultTermId={currentTerm?.id ?? null}
          studentName={student.fullName}
          studentCode={student.studentCode}
        />
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════
//  نمای پروندهٔ دانشجو — کل پروندهٔ مالی یکجا
// ══════════════════════════════════════════════════════════════════════

async function StudentDesk({ studentId, uniId }: { studentId: number; uniId?: number }) {
  const finRes = await getStudentFinanceForActor(studentId);
  const fin = finRes.ok ? finRes.finance : null;

  if (!fin) {
    return (
      <div className="card p-4 text-sm text-rose-700" dir="rtl">
        دانشجو یافت نشد یا متعلق به دانشگاه دیگری است.{' '}
        <Link prefetch={false} href="/admin/finance/desk" className="font-bold underline">بازگشت به جستجو</Link>
      </div>
    );
  }

  const { student, terms, transcript, totals } = fin;
  const currentTerm = terms.find((t) => t.isCurrent === 1) || terms[0] || null;

  // فرمول تخصیص و شهریهٔ افزایشی ترم جاری — همان مبنای صفحهٔ پرونده
  const formulaCalc = currentTerm ? await computeFormulaTuition(studentId, currentTerm.id) : null;
  const enhancedTuition = currentTerm ? await computeTermTuition(studentId, currentTerm.id) : null;

  // صندوق‌های رفاه فعال برای فرم وام
  const activeFunds = await db
    .select({ id: welfare_funds.id, title: welfare_funds.title })
    .from(welfare_funds)
    .where(and(
      eq(welfare_funds.isActive, 1),
      uniId ? or(eq(welfare_funds.universityId, uniId), isNull(welfare_funds.universityId)) : undefined,
    ));

  // وضعیت تسویهٔ هر نیمسال
  const clearances = await db
    .select({ termId: financial_clearances.termId, isCleared: financial_clearances.isCleared })
    .from(financial_clearances)
    .where(eq(financial_clearances.studentId, studentId));
  const clearedTermIds: Record<number, boolean> = {};
  for (const c of clearances) clearedTermIds[c.termId] = c.isCleared === 1;

  // ۳۰ ردیف آخر دفتر مالی (جدیدترین اول)
  const recentLedger = await db
    .select()
    .from(student_ledger)
    .where(eq(student_ledger.studentId, studentId))
    .orderBy(desc(student_ledger.id))
    .limit(30);

  const balanceTone = totals.balance > 0 ? 'text-rose-700' : totals.balance < 0 ? 'text-emerald-700' : 'text-slate-800';

  return (
    <div className="space-y-4" dir="rtl">
      {/* سربرگ + جستجوی جدید */}
      <SubHeader
        titleLevel={1}
        printHidden={false}
        title={(
          <span className="flex items-center gap-3">
            {student.photoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={student.photoUrl} alt={student.fullName} className="h-12 w-12 rounded-xl border border-slate-200 object-cover dark:border-slate-700 sm:h-14 sm:w-14" />
            ) : (
              <span aria-hidden className="flex h-12 w-12 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-2xl dark:border-slate-700 dark:bg-slate-800 sm:h-14 sm:w-14">👤</span>
            )}
            <span className="min-w-0">{student.fullName}</span>
          </span>
        )}
        subtitle={<>
          {student.studentCode ? `کد دانشجویی ${student.studentCode}` : 'بدون شمارهٔ دانشجویی'}
          {student.nationalCode ? ` — کد ملی ${student.nationalCode}` : ''}
        </>}
        controls={(
          <>
            <Link prefetch={false} href="/admin/finance/desk" className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
              <span aria-hidden="true">🔍</span> جستجوی جدید
            </Link>
            <Link prefetch={false} href={`/admin/finance/student/${studentId}`} className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
              <span aria-hidden="true">📄</span> کارنامهٔ مالی چاپی
            </Link>
          </>
        )}
      />

      {/* پرش سریع */}
      <nav className="card flex flex-wrap items-center gap-2 p-3 text-2xs print:hidden" aria-label="پرش به بخش">
        <span className="font-bold text-slate-500">پرش به:</span>
        <a href="#desk-identity" className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-bold text-slate-700 hover:bg-slate-50">شناسنامه</a>
        <a href="#desk-balance" className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-bold text-slate-700 hover:bg-slate-50">خلاصهٔ کل</a>
        <a href="#desk-terms" className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-bold text-slate-700 hover:bg-slate-50">نیمسال‌ها</a>
        <a href="#desk-payment" className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-bold text-slate-700 hover:bg-slate-50">ثبت پرداخت</a>
        <a href="#desk-clearance" className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-bold text-slate-700 hover:bg-slate-50">تسویه</a>
        <a href="#desk-ledger" className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-bold text-slate-700 hover:bg-slate-50">دفتر مالی</a>
        <a href="#desk-actions" className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-bold text-slate-700 hover:bg-slate-50">تخفیف/چک/وام</a>
      </nav>

      {/* شناسنامه */}
      <div id="desk-identity" className="scroll-mt-4 card grid grid-cols-2 gap-3 p-4 text-xs sm:grid-cols-4 lg:grid-cols-6">
        <Info label="مقطع" value={student.degreeTitle} />
        <Info label="رشتهٔ تحصیلی" value={student.majorTitle} />
        <Info label="دانشکده" value={student.facultyTitle} />
        <Info label="نیمسال ورود" value={student.entryTerm ? faDigits(String(student.entryTerm)) : null} />
        <Info label="سال ورود" value={student.entryYear ? faDigits(String(student.entryYear)) : null} />
        <Info label="وضعیت" value={student.status} />
        <Info label="نوع دوره" value={student.courseType} />
        <Info label="سهمیه" value={student.quotaType} />
        <Info label="شمارهٔ پروندهٔ سما" value={student.parvandehNo} />
        <Info label="روش پذیرش" value={student.admissionMethod} />
        <Info label="تاریخ تسویهٔ آخرین نیمسال" value={jdate(student.settlementDate)} />
        <Info label="شمارهٔ پرونده" value={`#${studentId}`} />
      </div>

      {/* تراز کلی */}
      <div className="card p-4">
        <h3 className="mb-3 text-sm font-black text-slate-800"><span aria-hidden="true">💰</span> تراز کل دوره</h3>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          <Kpi label="ناخالص شهریه" value={fa(totals.charges)} />
          <Kpi label="تخفیف" value={fa(totals.discounts)} tone="text-violet-700" />
          <Kpi label="پوشش بنیاد" value={fa(totals.sponsorships)} tone="text-sky-700" />
          <Kpi label="وصولی نقد/POS" value={fa(totals.payments)} tone="text-emerald-700" />
          <Kpi label="چک وصول/در جریان" value={`${fa(totals.chequesCleared)} / ${fa(totals.chequesPending)}`} tone="text-amber-700" />
          <Kpi label="وام" value={fa(totals.loans)} tone="text-indigo-700" />
          <Kpi label={totals.balance > 0 ? 'مانده بدهی' : 'مانده بستانکاری'} value={fa(Math.abs(totals.balance))} tone={balanceTone} bold />
        </div>
      </div>

      {/* تراز نیمسال به نیمسال */}
      <div className="card overflow-x-auto p-4">
        <h3 className="mb-3 text-sm font-black text-slate-800"><span aria-hidden="true">📅</span> تراز کل نیمسال‌ها</h3>
        <table className="w-full min-w-[820px] text-right text-2xs">
          <caption className="sr-only">تراز نیمسال به نیمسال</caption>
          <thead>
            <tr className="border-b border-slate-200 text-slate-500">
              <th scope="col" className="px-2 py-1.5 font-bold">نیمسال</th>
              <th scope="col" className="px-2 py-1.5 font-bold">وضعیت</th>
              <th scope="col" className="px-2 py-1.5 font-bold">شارژ</th>
              <th scope="col" className="px-2 py-1.5 font-bold">تخفیف</th>
              <th scope="col" className="px-2 py-1.5 font-bold">پوشش</th>
              <th scope="col" className="px-2 py-1.5 font-bold">وصولی</th>
              <th scope="col" className="px-2 py-1.5 font-bold">چک (وصول/جاری)</th>
              <th scope="col" className="px-2 py-1.5 font-bold">وام</th>
              <th scope="col" className="px-2 py-1.5 font-bold">مانده</th>
              <th scope="col" className="px-2 py-1.5 font-bold">تسویه</th>
            </tr>
          </thead>
          <tbody>
            {[...transcript].reverse().map((t) => (
              <tr key={t.termId} className="border-b border-slate-100 hover:bg-slate-50">
                <th scope="row" className="px-2 py-1.5 font-bold text-slate-800 text-right">{t.termTitle}</th>
                <td className="px-2 py-1.5 text-slate-500">{t.statusTitle || '—'}</td>
                <td className="px-2 py-1.5 tabular-nums">{fa(t.charges)}</td>
                <td className="px-2 py-1.5 tabular-nums text-violet-700">{fa(t.discounts)}</td>
                <td className="px-2 py-1.5 tabular-nums text-sky-700">{fa(t.sponsorships)}</td>
                <td className="px-2 py-1.5 tabular-nums text-emerald-700">{fa(t.payments)}</td>
                <td className="px-2 py-1.5 tabular-nums text-amber-700">{fa(t.chequesCleared)} / {fa(t.chequesPending)}</td>
                <td className="px-2 py-1.5 tabular-nums text-indigo-700">{fa(t.loans)}</td>
                <td className={`px-2 py-1.5 font-bold tabular-nums ${t.balance > 0 ? 'text-rose-700' : t.balance < 0 ? 'text-emerald-700' : 'text-slate-600'}`}>
                  {fa(t.balance)}
                </td>
                <td className="px-2 py-1.5">{clearedTermIds[t.termId] ? <><span aria-hidden="true">{"✅"}</span></> : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-3xs text-slate-500">ماندهٔ مثبت = بدهی دانشجو · منفی = بستانکاری (پیشپرداخت اضافه)</p>
      </div>

      {/* عملیات */}
      <div id="desk-clearance" className="scroll-mt-4">
        <ClearanceForm studentId={studentId} terms={terms} clearedTermIds={clearedTermIds} />
      </div>
      <FishPaymentForm
        studentId={studentId}
        terms={terms}
        defaultTermId={currentTerm?.id ?? null}
        studentName={student.fullName}
        studentCode={student.studentCode}
      />

      {/* دفتر مالی — ۳۰ ردیف آخر، با قابلیت برگشتی */}
      <div id="desk-ledger" className="scroll-mt-4">
      <LedgerRecent
        rows={recentLedger.map((r) => ({
          id: r.id,
          studentId: r.studentId,
          termId: r.termId,
          transactionType: String(r.transactionType),
          createdAt: formatJalaliDateTime(r.createdAt),
          depositDate: jdate(r.depositDate),
          typeFa: TXN_FA[String(r.transactionType)] || String(r.transactionType),
          depositFa: r.depositType ? (DEPOSIT_FA[r.depositType] || r.depositType) : null,
          amount: Number(r.amount),
          description: r.description,
          receiptFa: [r.receiptNo ? `فیش ${r.receiptNo}` : null, r.bankName].filter(Boolean).join(' — ') || null,
        }))}
      />

      {/* پنل عملیاتی کامل — همان کامپوننت پروندهٔ دانشجو (تخفیف/بنیاد/چک/وام/فرمول) */}
      <FinanceStudentClient
        studentId={studentId}
        terms={terms}
        discountTypes={fin.discountTypes.map((d) => ({
          id: d.id, title: d.title, kind: d.kind,
          defaultPercent: Number(d.defaultPercent), defaultAmount: Number(d.defaultAmount),
          maxPercent: d.maxPercent === null ? null : Number(d.maxPercent),
        }))}
        sponsors={fin.sponsors.map((s) => ({ id: s.id, title: s.title }))}
        discounts={fin.discounts.map((d) => ({
          id: d.id, typeTitle: d.typeTitle, kind: d.kind,
          percent: Number(d.percent), amount: Number(d.amount),
          status: d.status, termId: d.termId, reason: d.reason,
        }))}
        sponsorships={fin.sponsorships.map((s) => ({
          id: s.id, sponsorTitle: s.sponsorTitle, coverageKind: s.coverageKind,
          percent: Math.max(Number(s.fixedPercent), Number(s.variablePercent)), amount: Number(s.amount),
          status: s.status, termId: s.termId, referenceNo: s.referenceNo,
        }))}
        cheques={fin.cheques.map((c) => ({
          id: c.id, chequeNo: c.chequeNo, bankName: c.bankName,
          amount: Number(c.amount), status: c.status,
          dueDate: c.dueDate ? new Date(c.dueDate).toISOString().slice(0, 10) : null,
          remindedAt: c.remindedAt ? new Date(c.remindedAt).toISOString().slice(0, 10) : null,
        }))}
        loans={fin.loans.map((l) => ({
          id: l.id, lender: l.lender, loanCode: l.loanCode,
          amount: Number(l.amount), installments: l.installments, status: l.status,
          productTitle: l.productTitle,
        }))}
        loanProducts={fin.loanProducts.map((l) => ({
          id: l.id, code: l.code, title: l.title, lender: l.lender,
          maxAmount: l.maxAmount === null ? null : Number(l.maxAmount),
          defaultAmount: Number(l.defaultAmount),
          defaultInstallments: l.defaultInstallments,
        }))}
        welfareFunds={activeFunds}
        formula={formulaCalc ? {
          termTitle: currentTerm?.termTitle || '',
          formulaTitle: formulaCalc.formula?.title || null,
          buckets: formulaCalc.buckets,
          fixed: formulaCalc.fixed,
          variable: formulaCalc.variable,
          total: formulaCalc.total,
          termId: currentTerm?.id ?? null,
        } : null}
        enhancedTuition={enhancedTuition ? {
          fixedTuition: enhancedTuition.fixedTuition,
          variableTuition: enhancedTuition.variableTuition,
          fixedCoefficient: enhancedTuition.fixedCoefficient,
          variableCoefficient: enhancedTuition.variableCoefficient,
          fixedTuitionAfterCoeff: enhancedTuition.fixedTuitionAfterCoeff,
          variableTuitionAfterCoeff: enhancedTuition.variableTuitionAfterCoeff,
          subjectFees: enhancedTuition.subjectFees,
          subjectFeesTotal: enhancedTuition.subjectFeesTotal,
          totalTuition: enhancedTuition.totalTuition,
          overrideId: enhancedTuition.overrideId,
          overrideReason: enhancedTuition.overrideReason,
        } : null}
      />
      </div>

      <SettingsTiles />
    </div>
  );
}

function Info({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-3xs font-bold text-slate-400">{label}</span>
      <span className="font-bold text-slate-800">{value || '—'}</span>
    </div>
  );
}

function Kpi({ label, value, tone = 'text-slate-800', bold = false }: { label: string; value: string; tone?: string; bold?: boolean }) {
  return (
    <div className={`rounded-xl border border-slate-200 bg-white px-3 py-2 ${bold ? 'ring-1 ring-emerald-300' : ''}`}>
      <p className="text-3xs font-bold text-slate-500">{label}</p>
      <p className={`mt-0.5 text-sm font-black tabular-nums ${tone}`}>{value}</p>
      <p className="text-3xs text-slate-400">ریال</p>
    </div>
  );
}
