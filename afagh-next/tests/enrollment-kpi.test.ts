/**
 * ══════════════════════════════════════════════════════════════════════
 *  تستِ «KPI آمار ثبت‌نام ترم» — بدون DB (اجرا: `npx tsx tests/enrollment-kpi.test.ts`)
 * ══════════════════════════════════════════════════════════════════════
 *  چه چیزی را قفل می‌کند:
 *   ۱) پارس فیلترهای URL (ترم/دانشکده/رشته/مقطع/وضعیت) + رد مقادیر نامعتبر.
 *   ۲) فیلتر ردیف‌ها (هر فیلتر جدا و ترکیبی) و نرمال‌سازی وضعیت.
 *   ۳) خلاصهٔ شاخص‌ها: شمارش وضعیت‌ها، ثبت‌نام قطعی، دانشجوی/ارائهٔ یکتا،
 *      مجموع واحد غیرحذف‌شده.
 *   ۴) جدول تفکیکی دانشکده × رشته × مقطع: جمع ستون‌ها، fallback برچسب‌ها،
 *      مرتب‌سازی و جمع کل.
 *   ۵) نگهبان سورس صفحه: اسکوپ سخت دانشگاه (getCurrentUniversity +
 *      isRealUniversityId + WHERE universityId) و وجود هر پنج فیلتر و
 *      اتصال صفحه به هستهٔ خالص.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  computeEnrollmentKpi,
  EMPTY_ENROLLMENT_KPI_FILTERS,
  enrollmentStatusBreakdown,
  enrollmentStatusFa,
  ENROLLMENT_STATUS_OPTIONS,
  filterEnrollmentKpiRows,
  groupEnrollmentKpiRows,
  parseEnrollmentKpiFilters,
  summarizeEnrollmentKpi,
  type EnrollmentKpiRow,
} from '../src/lib/enrollment-kpi-core';

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); }
};
const eq = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  ok(name, g === w, `got:  ${g}\n      want: ${w}`);
};

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

// ─────────────────────────────────────────────────────────────────────
//  دادهٔ نمونه: ۱۱ ثبت‌نام در دو ترم (۱۰ و ۱۱)
// ─────────────────────────────────────────────────────────────────────
const row = (
  enrollmentId: number,
  termId: number,
  facultyId: number | null,
  facultyName: string | null,
  majorId: number | null,
  majorName: string | null,
  degreeLevelId: number | null,
  degreeTitle: string | null,
  status: string,
  units: number | null,
  studentId: number,
  offeringId: number,
): EnrollmentKpiRow => ({
  enrollmentId,
  studentId,
  offeringId,
  termId,
  termCode: termId === 10 ? '14051' : '14052',
  facultyId,
  facultyName,
  majorId,
  majorName,
  degreeLevelId,
  degreeTitle,
  status,
  units,
});

const ROWS: EnrollmentKpiRow[] = [
  row(1, 10, 1, 'فنی و مهندسی', 1, 'کامپیوتر', 1, 'کارشناسی', 'REGISTERED', 3, 1, 101),
  row(2, 10, 1, 'فنی و مهندسی', 1, 'کامپیوتر', 1, 'کارشناسی', 'REGISTERED', 3, 2, 101),
  row(3, 10, 1, 'فنی و مهندسی', 1, 'کامپیوتر', 1, 'کارشناسی', 'WAITLISTED', 3, 3, 102),
  row(4, 10, 1, 'فنی و مهندسی', 2, 'عمران', 1, 'کارشناسی', 'PENDING_COUNCIL', 2, 4, 103),
  row(5, 10, 1, 'فنی و مهندسی', 2, 'عمران', 1, 'کارشناسی', 'DROPPED', 2, 4, 104),
  row(6, 10, 2, 'علوم پایه', 3, 'ریاضی', 1, 'کارشناسی', 'FINALIZED', 4, 1, 105),
  row(7, 10, 2, 'علوم پایه', 3, 'ریاضی', 1, 'کارشناسی', 'REGISTERED', 4, 5, 105),
  row(8, 10, 2, 'علوم پایه', 4, 'شیمی', 2, 'کارشناسی ارشد', 'REGISTERED', 2, 6, 106),
  row(9, 11, 1, 'فنی و مهندسی', 1, 'کامپیوتر', 1, 'کارشناسی', 'REGISTERED', 3, 7, 201),
  row(10, 10, null, null, null, null, 1, 'کارشناسی', 'REGISTERED', 1, 8, 107),
  row(11, 10, 1, 'فنی و مهندسی', 1, 'کامپیوتر', 1, 'کارشناسی', 'UNKNOWN_X', 3, 9, 108),
];

// ─────────────────────────────────────────────────────────────────────
console.log('\n۱) پارس فیلترهای URL');
// ─────────────────────────────────────────────────────────────────────
eq('پارس کامل با مقادیر رشته‌ای/آرایه‌ای و نرمال‌سازی وضعیت',
  parseEnrollmentKpiFilters({ term: '10', faculty: '2', major: 'x', degree: ['3', '4'], status: 'registered' }),
  { termId: 10, facultyId: 2, majorId: null, degreeLevelId: 3, status: 'REGISTERED' });
eq('term=all ⇒ همهٔ ترم‌ها (termId=null)',
  parseEnrollmentKpiFilters({ term: 'all', faculty: '', major: '', degree: '', status: '' }),
  { termId: null, facultyId: null, majorId: null, degreeLevelId: null, status: null });
eq('مقادیر نامعتبر (صفر/منفی/بزرگ/فاصله) ⇒ بدون فیلتر',
  parseEnrollmentKpiFilters({ term: '0', faculty: '-3', major: '9999999999999', degree: '1.5', status: 'DROP TABLE' }),
  EMPTY_ENROLLMENT_KPI_FILTERS);
eq('ورودی null/undefined ⇒ فیلتر خالی',
  parseEnrollmentKpiFilters(null), EMPTY_ENROLLMENT_KPI_FILTERS);
eq('parse(undefined) هم فیلتر خالی می‌دهد',
  parseEnrollmentKpiFilters(undefined), EMPTY_ENROLLMENT_KPI_FILTERS);
ok('وضعیت با فاصلهٔ اضافه trim و uppercase می‌شود',
  parseEnrollmentKpiFilters({ status: ' pending_council ' }).status === 'PENDING_COUNCIL');

// ─────────────────────────────────────────────────────────────────────
console.log('\n۲) فیلتر ردیف‌ها');
// ─────────────────────────────────────────────────────────────────────
eq('فیلتر ترم ۱۰ ⇒ ۱۰ ردیف', filterEnrollmentKpiRows(ROWS, { ...EMPTY_ENROLLMENT_KPI_FILTERS, termId: 10 }).length, 10);
eq('فیلتر ترم ۱۱ ⇒ ۱ ردیف', filterEnrollmentKpiRows(ROWS, { ...EMPTY_ENROLLMENT_KPI_FILTERS, termId: 11 }).length, 1);
eq('ترم ناموجود ⇒ صفر ردیف', filterEnrollmentKpiRows(ROWS, { ...EMPTY_ENROLLMENT_KPI_FILTERS, termId: 99 }).length, 0);
eq('بدون فیلتر ترم (همه ترم‌ها) ⇒ همهٔ ۱۱ ردیف', filterEnrollmentKpiRows(ROWS, EMPTY_ENROLLMENT_KPI_FILTERS).length, 11);
eq('فیلتر دانشکده ۱ (با ترم ۱۰) ⇒ ۶ ردیف',
  filterEnrollmentKpiRows(ROWS, { ...EMPTY_ENROLLMENT_KPI_FILTERS, termId: 10, facultyId: 1 }).length, 6);
eq('فیلتر رشته ۱ (با ترم ۱۰) ⇒ ۴ ردیف',
  filterEnrollmentKpiRows(ROWS, { ...EMPTY_ENROLLMENT_KPI_FILTERS, termId: 10, majorId: 1 }).length, 4);
eq('فیلتر مقطع ۲ (ارشد) ⇒ فقط ردیف ۸',
  filterEnrollmentKpiRows(ROWS, { ...EMPTY_ENROLLMENT_KPI_FILTERS, degreeLevelId: 2 }).map(r => r.enrollmentId), [8]);
eq('فیلتر وضعیت REGISTERED (همه ترم‌ها) ⇒ ۶ ردیف',
  filterEnrollmentKpiRows(ROWS, { ...EMPTY_ENROLLMENT_KPI_FILTERS, status: 'REGISTERED' }).length, 6);
eq('فیلتر ترکیبی: ترم ۱۰ + دانشکده ۱ + رشته ۲ + وضعیت DROPPED ⇒ فقط ردیف ۵',
  filterEnrollmentKpiRows(ROWS, { termId: 10, facultyId: 1, majorId: 2, degreeLevelId: 1, status: 'DROPPED' }).map(r => r.enrollmentId),
  [5]);
ok('وضعیت ردیف بدون حساسیت به بزرگی/کوچکی حروف مقایسه می‌شود',
  filterEnrollmentKpiRows([{ ...ROWS[0], status: 'registered' }], { ...EMPTY_ENROLLMENT_KPI_FILTERS, status: 'REGISTERED' }).length === 1);
eq('آرایهٔ خالی ⇒ خروجی خالی', filterEnrollmentKpiRows([], EMPTY_ENROLLMENT_KPI_FILTERS), []);

// ─────────────────────────────────────────────────────────────────────
console.log('\n۳) خلاصهٔ شاخص‌ها');
// ─────────────────────────────────────────────────────────────────────
const term10Rows = filterEnrollmentKpiRows(ROWS, { ...EMPTY_ENROLLMENT_KPI_FILTERS, termId: 10 });
const s10 = summarizeEnrollmentKpi(term10Rows);
eq('کل ردیف‌های ترم ۱۰', s10.total, 10);
eq('شمارش ثبت‌شده', s10.registered, 5);
eq('شمارش نهایی‌شده', s10.finalized, 1);
eq('شمارش در انتظار شورا', s10.pendingCouncil, 1);
eq('شمارش لیست انتظار', s10.waitlisted, 1);
eq('شمارش حذف‌شده', s10.dropped, 1);
eq('شمارش وضعیت‌های ناشناخته (other)', s10.other, 1);
eq('ثبت‌نام قطعی = REGISTERED + FINALIZED', s10.activeSeats, 6);
eq('دانشجویان یکتا', s10.uniqueStudents, 8);
eq('ارائه‌های یکتا', s10.uniqueOfferings, 8);
eq('مجموع واحد بدون ردیف DROPPED (۲ واحد حذف‌شده کنار گذاشته می‌شود)', s10.totalUnits, 25);
eq('جمع وضعیت‌ها = کل', s10.registered + s10.finalized + s10.pendingCouncil + s10.waitlisted + s10.dropped + s10.other, s10.total);

const emptySummary = summarizeEnrollmentKpi([]);
ok('خلاصهٔ خالی همه‌جا صفر است',
  Object.values(emptySummary).every(v => v === 0), JSON.stringify(emptySummary));

// ─────────────────────────────────────────────────────────────────────
console.log('\n۴) جدول تفکیکی دانشکده × رشته × مقطع');
// ─────────────────────────────────────────────────────────────────────
const table10 = groupEnrollmentKpiRows(term10Rows);
eq('تعداد گروه‌های ترم ۱۰', table10.length, 5);
ok('مرتب‌سازی نزولی بر اساس تعداد کل',
  table10.every((r, i) => i === 0 || table10[i - 1].total >= r.total),
  table10.map(r => r.total).join(','));
const compGroup = table10.find(r => r.facultyId === 1 && r.majorId === 1 && r.degreeLevelId === 1)!;
ok('گروه کامپیوتر/کارشناسی پیدا شد', !!compGroup);
eq('گروه کامپیوتر: کل', compGroup.total, 4);
eq('گروه کامپیوتر: ثبت‌شده', compGroup.registered, 2);
eq('گروه کامپیوتر: لیست انتظار', compGroup.waitlisted, 1);
eq('گروه کامپیوتر: سایر', compGroup.other, 1);
eq('گروه کامپیوتر: دانشجوی یکتا', compGroup.students, 4);
eq('گروه کامپیوتر: ارائه یکتا', compGroup.offerings, 3);
eq('گروه کامپیوتر: واحد', compGroup.units, 12);

const civilGroup = table10.find(r => r.majorId === 2)!;
eq('گروه عمران: کل / در انتظار شورا / حذف‌شده', [civilGroup.total, civilGroup.pendingCouncil, civilGroup.dropped], [2, 1, 1]);
eq('گروه عمران: ثبت‌نام قطعی', civilGroup.activeSeats, 0);
eq('گروه عمران: واحد (حذف‌شده شمرده نمی‌شود)', civilGroup.units, 2);

const mathGroup = table10.find(r => r.majorId === 3)!;
eq('گروه ریاضی: نهایی‌شده + ثبت‌شده = قطعی', [mathGroup.finalized, mathGroup.registered, mathGroup.activeSeats], [1, 1, 2]);
eq('گروه ریاضی: ارائهٔ یکتا با دو ثبت‌نام هم‌ارائه', [mathGroup.total, mathGroup.offerings, mathGroup.students], [2, 1, 2]);

const sciGroup = table10.find(r => r.majorId === 4)!;
eq('گروه شیمی/ارشد: مقطع', sciGroup.degreeTitle, 'کارشناسی ارشد');
eq('گروه شیمی/ارشد: واحد', sciGroup.units, 2);

const noMajorGroup = table10.find(r => r.majorId === null)!;
ok('گروه بدون رشته/دانشکده با برچسب جایگزین می‌آید',
  noMajorGroup.facultyName === 'بدون دانشکده' && noMajorGroup.majorName === 'بدون رشته' && noMajorGroup.degreeTitle === 'کارشناسی');
eq('گروه بدون رشته: کل', noMajorGroup.total, 1);

eq('جمع ستون «کل» جدول = خلاصه.total', table10.reduce((a, r) => a + r.total, 0), s10.total);
eq('جمع ستون «واحد» جدول = خلاصه.totalUnits', table10.reduce((a, r) => a + r.units, 0), s10.totalUnits);
eq('جمع ستون «ثبت‌شده» جدول = خلاصه.registered', table10.reduce((a, r) => a + r.registered, 0), s10.registered);
ok('هر ردیف جدول کلید یکتا دارد', new Set(table10.map(r => r.key)).size === table10.length);
eq('جدول ردیف‌های خالی ⇒ خروجی خالی', groupEnrollmentKpiRows([]), []);

// ─────────────────────────────────────────────────────────────────────
console.log('\n۵) تفکیک وضعیت، برچسب‌ها و computeEnrollmentKpi');
// ─────────────────────────────────────────────────────────────────────
eq('تفکیک وضعیت ترم ۱۰ با ترتیب ثابت و وضعیت ناشناخته در پایان',
  enrollmentStatusBreakdown(term10Rows).map(x => [x.status, x.count]),
  [['REGISTERED', 5], ['FINALIZED', 1], ['PENDING_COUNCIL', 1], ['WAITLISTED', 1], ['DROPPED', 1], ['UNKNOWN_X', 1]]);
ok('گزینه‌های فیلتر وضعیت برچسب فارسی دارند',
  ENROLLMENT_STATUS_OPTIONS.length === 5 && ENROLLMENT_STATUS_OPTIONS.every(o => o.value && o.label));
eq('برچسب وضعیت‌های شناخته‌شده', ENROLLMENT_STATUS_OPTIONS.map(o => o.label), ['ثبت‌شده', 'نهایی‌شده', 'در انتظار شورا', 'لیست انتظار', 'حذف‌شده']);
eq('برچسب وضعیت ناشناخته', enrollmentStatusFa('weird'), 'WEIRD');
eq('برچسب وضعیت خالی', enrollmentStatusFa(null), 'نامشخص');

const report = computeEnrollmentKpi(ROWS, { ...EMPTY_ENROLLMENT_KPI_FILTERS, termId: 10, status: 'REGISTERED' });
eq('گزارش فیلترشده: کل', report.summary.total, 5);
eq('گزارش فیلترشده: ثبت‌نام قطعی', report.summary.activeSeats, 5);
eq('گزارش فیلترشده: دانشجوی یکتا', report.summary.uniqueStudents, 5);
eq('گزارش فیلترشده: ارائه یکتا (دو ثبت‌نام روی ارائهٔ ۱۰۱)', report.summary.uniqueOfferings, 4);
eq('گزارش فیلترشده: واحد', report.summary.totalUnits, 13);
eq('گزارش فیلترشده: تعداد گروه‌های جدول', report.table.length, 4);
eq('گزارش فیلترشده: تفکیک وضعیت فقط REGISTERED', report.statusBreakdown, [{ status: 'REGISTERED', label: 'ثبت‌شده', count: 5 }]);

const none = computeEnrollmentKpi(ROWS, { ...EMPTY_ENROLLMENT_KPI_FILTERS, termId: 999 });
eq('فیلتر بدون نتیجه: خلاصه/جدول/تفکیک خالی', [none.summary.total, none.table.length, none.statusBreakdown.length], [0, 0, 0]);

// ─────────────────────────────────────────────────────────────────────
console.log('\n۶) نگهبان سورس صفحه و اسکوپ سخت دانشگاه');
// ─────────────────────────────────────────────────────────────────────
const coreSrc = read('src/lib/enrollment-kpi-core.ts');
const pageSrc = read('src/app/admin/reports/enrollment-kpi/page.tsx');
const reportsPageSrc = read('src/app/admin/reports/page.tsx');

ok('هستهٔ خالص هیچ وابستگی به DB/Next ندارد',
  !/from\s+['"](@\/db|server-only|next\/)/.test(coreSrc) && !/\bdb\./.test(coreSrc));
ok('صفحه از هستهٔ خالص استفاده می‌کند', /computeEnrollmentKpi/.test(pageSrc) && /from\s*'@\/lib\/enrollment-kpi-core'/.test(pageSrc));
ok('صفحه getCurrentUniversity و isRealUniversityId را ایمپورت می‌کند',
  /import\s*\{[^}]*getCurrentUniversity[^}]*isRealUniversityId[^}]*\}\s*from\s*'@\/lib\/university-scope'/.test(pageSrc));
ok('صفحه نقش‌های مجاز را گارد می‌کند (requireRole ADMIN/EDU_EXPERT)',
  /requireRole\(\[\s*'ADMIN'\s*,\s*'EDU_EXPERT'\s*\]\)/.test(pageSrc));
ok('گارد fail-closed پیش از هر کوئری است',
  /if\s*\(!university \|\| !isRealUniversityId\(university\.id\)\)/.test(pageSrc)
  && pageSrc.indexOf('isRealUniversityId(university.id)') < pageSrc.indexOf('db.execute'));
ok('همهٔ کوئری‌های گزینه‌ها به دانشگاه فعال مقیدند',
  (pageSrc.match(/"universityId" = \$\{universityId\}/g) ?? []).length >= 8,
  `count=${(pageSrc.match(/"universityId" = \$\{universityId\}/g) ?? []).length}`);
ok('کوئری ردیف‌ها اسکوپ سخت ترم/ارائه/ثبت‌نام به دانشگاه فعال دارد',
  /FROM enrollments e[\s\S]*?WHERE t\."universityId" = \$\{universityId\}[\s\S]*?AND \(co\."universityId" = \$\{universityId\} OR co\."universityId" IS NULL\)[\s\S]*?AND \(e\."universityId" = \$\{universityId\} OR e\."universityId" IS NULL\)/.test(pageSrc));
ok('هر پنج فیلتر در فرم وجود دارند (term/faculty/major/degree/status)',
  ['term', 'faculty', 'major', 'degree', 'status'].every(n => new RegExp(`name="${n}"`).test(pageSrc)));
ok('فرم به همین صفحه GET می‌زند و دکمهٔ اعمال فیلتر دارد',
  /method="get"/.test(pageSrc) && /action="\/admin\/reports\/enrollment-kpi"/.test(pageSrc) && /اعمال فیلتر/.test(pageSrc));
ok('خروجی خلاصه (کارت شاخص) و جدول دارد',
  /grid-cols-2 sm:grid-cols-4 gap-3/.test(pageSrc) && /<table/.test(pageSrc) && /<tfoot>/.test(pageSrc));
ok('صفحه dynamic است (بدون کش گزارش)', /export const dynamic = 'force-dynamic'/.test(pageSrc));
ok('لینک صفحه در مرکز گزارش‌ها درج شده', /href="\/admin\/reports\/enrollment-kpi"/.test(reportsPageSrc));

console.log(`\nنتیجه: ${pass} ✓ / ${fail} ✗`);
if (fail > 0) process.exit(1);
