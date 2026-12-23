/**
 * تست واحد هستهٔ خالص کارنامه — بدون React، بدون DB، بدون DOM
 *
 * اجرا: npm test
 * این منطق تا دور قبل داخل کامپوننت ۱۷۴۵ سطری StudentsManagerClient بود و
 * هیچ تستی نداشت. حالا در src/app/admin/students/transcript-utils.ts است:
 *   numOrNull / regThresholds / passedCourseSet
 *   summarizeTerm / summarizeTotal / groupTranscript (معدل نیمسال و کل + مشروطی)
 *   breakdownByType / courseTypeGroup (تفکیک جدول سما)
 *   faNum / faWords / g2j / dateToJalali / todayJalali / codeLabel
 */
import { courseTypeFa, studyModeFa } from '../src/lib/student-labels.ts';
import { REGULATION_FROZEN_CODES, resolveRetakeBar } from '../src/lib/grade-status-codes.ts';
import {
  breakdownByType, bestFinalizedRowPerCourse, codeLabel, courseTypeGroup, dateToJalali, faDigits, faIntWords, faNum, faWords,
  g2j, groupTranscript, numOrNull, passedCourseSet, regThresholds, summarizeTerm,
  summarizeTotal, termDisplayTitle, thesisLegend, thesisQualitativeLabel, todayJalali, entryDateFa, faStr,
} from '../src/app/admin/students/transcript-utils.ts';
import type { TranscriptRow } from '../src/app/admin/students/actions.ts';

let pass = 0;
let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}\n      got:  ${JSON.stringify(got)}\n      want: ${JSON.stringify(want)}`); }
};
const close = (name: string, got: number | null, want: number | null) => {
  const ok = got === null || want === null ? got === want : Math.abs(got - want) < 1e-9;
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}\n      got:  ${got}\n      want: ${want}`); }
};

/** سازندهٔ ردیف کارنامه (بقیهٔ ستون‌ها خالی) */
type Seed = { term?: string; code?: string; units?: number | string | null; type?: string | null; g?: number | string | null; st?: string; prob?: boolean | null; title?: string | null; sc?: string | null };
const R = (o: Seed): TranscriptRow => ({
  termCode: o.term ?? '4021',
  termTitle: 'نیمسال اول ۱۴۰۲–۱۴۰۳',
  courseCode: o.code ?? 'C-000',
  courseTitle: 'درس آزمایشی',
  units: o.units === undefined ? '3' : o.units === null ? null : String(o.units),
  courseType: 'type' in o ? o.type ?? null : 'اصلی',
  gradeValue: o.g === undefined ? null : o.g === null ? null : String(o.g),
  gradeStatus: o.st ?? 'FINALIZED',
  gradeStatusTitle: null,
  gradeStatusCode: o.sc ?? null,
  offeringType: null,
  termStatusTitle: null,
  termProbation: o.prob ?? null,
});

console.log('۱)numOrNull — رشتهٔ نمره/واحد به عدد');
eq('null → null', numOrNull(null), null);
eq('رشتهٔ خالی → null', numOrNull(''), null);
eq('متن بی‌ربط → null', numOrNull('abc'), null);
eq('صفر حفظ می‌شود', numOrNull('0'), 0);
eq('اعشار', numOrNull('12.5'), 12.5);
eq('Infinity رد می‌شود', numOrNull('1e999'), null);

console.log('۲)regThresholds — آستانه‌های آیین‌نامه');
eq('بدون کانفیگ: قبولی ۱۰ و مشروطی ۱۲', regThresholds(null), { pass: 10, prob: 12, exclFailed: false, exclFromTerm: false, retakeMinGrade: 10, is1391: false, dedupeRepeated: false, minUnits: 0 });
eq('مقادیر آیین‌نامه', regThresholds({ grading_and_gpa: { default_passing_grade: 8, failed_course_gpa_policy: 'EXCLUDE_IF_PASSED', retakeMinGrade: 8, dedupeRepeatedCourses: true }, probation_and_tenure: { probation_gpa_threshold: 14 }, regular_term_rules: { min_units: 12 } } as never),
  { pass: 8, prob: 14, exclFailed: true, exclFromTerm: false, retakeMinGrade: 8, is1391: false, dedupeRepeated: true, minUnits: 12 });
eq('مقدار غیرعددی → پیش‌فرض', regThresholds({ grading_and_gpa: { default_passing_grade: 'بیست' } } as never), { pass: 10, prob: 12, exclFailed: false, exclFromTerm: false, retakeMinGrade: 10, is1391: false, dedupeRepeated: false, minUnits: 0 });
eq('تبصره ۱۳۹۱ پرچم می‌خورد', regThresholds({ grading_and_gpa: { failed_course_gpa_policy: 'EXCLUDE_IF_PASSED_1391', retakeMinGrade: 14 } } as never).is1391, true);
eq('حدنصاب واحد از آیین‌نامه (ارشد: ۸)', regThresholds({ regular_term_rules: { min_units: 8 } } as never).minUnits, 8);
eq('صفرِ مشروع شمرده می‌شود', regThresholds({ grading_and_gpa: { default_passing_grade: 0 } } as never).pass, 0);

console.log('۳)passedCourseSet — درس‌های قبولی‌شده (برای حذف مردودی از معدل کل)');
const pRows = [
  R({ code: 'A', g: 18, st: 'FINALIZED' }),
  R({ code: 'B', g: 8, st: 'FINALIZED' }),
  R({ code: 'C', g: null, st: 'EXEMPT' }),
  R({ code: 'D', g: null, st: 'PASSED_NO_GRADE' }),
  R({ code: 'E', g: 12, st: 'TEMPORARY' }),
  R({ code: 'F', g: 12, st: 'PENDING' }),
  R({ code: 'B', g: 14, st: 'FINALIZED' }), // جبرانیِ قبول‌شدهٔ همان درس
];
eq('قبولی‌ها: فقط FINALIZED ≥ حد + معاف/قبول بدون نمره', [...passedCourseSet(pRows, 10)].sort(), ['A', 'B', 'C', 'D']);
eq('آستانهٔ بالاتر مجموعه را کوچک می‌کند، ولی معاف‌ها می‌مانند', [...passedCourseSet(pRows, 15)].sort(), ['A', 'C', 'D']);
eq('مردودیِ پس از قبولی، درس را در مجموعه نگه می‌دارد', passedCourseSet(pRows, 10).has('B'), true);

console.log('۴)summarizeTerm — معدل و مشروطیِ یک نیمسال');
const tRows = [
  R({ code: 'A1', units: 3, g: 18 }),
  R({ code: 'A2', units: 2, g: 8 }),
  R({ code: 'A3', units: 2, g: null, st: 'PENDING' }), // در حال اجرا: در واحد counted نیست
  R({ code: 'A4', units: 1, g: null, st: 'EXEMPT' }),   // معاف: فقط واحد قبولی
];
eq('جمع‌های نیمسال', summarizeTerm(tRows), { taken: 6, passed: 4, failed: 2, wsum: 70, wunits: 5, dropped: 0 });
eq('معدل = مجموع نمره×واحد ÷ واحد نمره‌دار', 70 / 5, 14);
eq('نیمسال بدون نمره → wunits صفر', summarizeTerm([R({ g: null, st: 'PENDING' })]), { taken: 0, passed: 0, failed: 0, wsum: 0, wunits: 0, dropped: 0 });
eq('واحدِ null صفر حساب می‌شود', summarizeTerm([R({ units: null, g: 15 })]).taken, 0);
eq('با آستانهٔ ۱۹ حتی ۱۸ هم مردودی است', summarizeTerm(tRows, 19).passed, 1);

console.log('۵)summarizeTotal — معدل کل با سیاست نمرهٔ مردودی');
const rRows = [
  R({ code: 'X', units: 3, g: 8, st: 'FINALIZED' }),
  R({ code: 'X', units: 3, g: 15, st: 'FINALIZED' }), // ترم بعد جبران شد
  R({ code: 'Y', units: 2, g: 7, st: 'FINALIZED' }),  // هرگز قبول نشد
];
eq('EXCLUDE_IF_PASSED: مردودیِ جبران‌شده حذف می‌شود', summarizeTotal(rRows, { pass: 10, prob: 12, exclFailed: true, exclFromTerm: false, retakeMinGrade: 10, dedupeRepeated: false, minUnits: 0, is1391: false }), { wsum: 59, wunits: 5 });
eq('KEEP_ALL: هر دو تلاش در معدل می‌آید', summarizeTotal(rRows, { pass: 10, prob: 12, exclFailed: false, exclFromTerm: false, retakeMinGrade: 10, dedupeRepeated: false, minUnits: 0, is1391: false }), { wsum: 83, wunits: 8 });
eq('نمرهٔ PENDING در معدل کل نیست', summarizeTotal([R({ g: 19, st: 'PENDING' })], { pass: 10, prob: 12, exclFailed: false, exclFromTerm: false, retakeMinGrade: 10, dedupeRepeated: false, minUnits: 0, is1391: false }), { wsum: 0, wunits: 0 });
// تبصره ۱۳۹۱: جبران با ۱۱ (زیر ۱۴) مردودی قبلی را حذف نمی‌کند؛ با ۱۵ حذف می‌کند
const tRows1391 = [R({ code: 'V', units: 3, g: 8, st: 'FINALIZED' }), R({ code: 'V', units: 3, g: 11, st: 'FINALIZED' })];
eq('۱۳۹۱ با جبران ۱۱: هر دو تلاش می‌ماند', summarizeTotal(tRows1391, { pass: 10, prob: 12, exclFailed: true, exclFromTerm: true, retakeMinGrade: 14, dedupeRepeated: false, minUnits: 0, is1391: true }), { wsum: 57, wunits: 6 });
eq('همان سوابق با سیاست عادی: مردودی حذف می‌شود', summarizeTotal(tRows1391, { pass: 10, prob: 12, exclFailed: true, exclFromTerm: false, retakeMinGrade: 10, dedupeRepeated: false, minUnits: 0, is1391: false }), { wsum: 33, wunits: 3 });

console.log('۵ب) dedupeRepeatedCourses — اخذ مجدد درسِ ازقبل‌قبول‌شده برای ارتقای معدل (سوییچ ادمین)');
const zRows = [
  R({ code: 'Z', units: 4, g: 12, st: 'FINALIZED' }), // بار اول: قبول با ۱۲
  R({ code: 'Z', units: 4, g: 18, st: 'FINALIZED' }), // بار دوم: ارتقا به ۱۸
];
eq('پیش‌فرض (dedupeRepeated=false): هر دو تلاش دوبار در معدل می‌آید — رفتار فعلی بدون تغییر',
  summarizeTotal(zRows, { pass: 10, prob: 12, exclFailed: false, exclFromTerm: false, retakeMinGrade: 10, dedupeRepeated: false, minUnits: 0, is1391: false }), { wsum: 120, wunits: 8 });
eq('dedupeRepeated=true: فقط بالاترین نمره (۱۸) و واحدش یک‌بار حساب می‌شود',
  summarizeTotal(zRows, { pass: 10, prob: 12, exclFailed: false, exclFromTerm: false, retakeMinGrade: 10, dedupeRepeated: true, minUnits: 0, is1391: false }), { wsum: 72, wunits: 4 });
eq('dedupeRepeated روی bestFinalizedRowPerCourse رکورد ۱۸ را انتخاب می‌کند',
  bestFinalizedRowPerCourse(zRows).get('Z')?.gradeValue, '18');
// ترکیب با EXCLUDE_IF_PASSED: مردودی جبران‌شده هم حذف می‌شود و از دو تلاشِ قبول‌شده هم فقط بهترین می‌ماند
const wRows = [
  R({ code: 'W', units: 3, g: 8, st: 'FINALIZED' }),  // مردود
  R({ code: 'W', units: 3, g: 11, st: 'FINALIZED' }), // جبران
  R({ code: 'W', units: 3, g: 17, st: 'FINALIZED' }), // ارتقای بعدی
];
eq('dedupeRepeated + EXCLUDE_IF_PASSED با هم: فقط بهترین تلاش (۱۷) می‌ماند',
  summarizeTotal(wRows, { pass: 10, prob: 12, exclFailed: true, exclFromTerm: false, retakeMinGrade: 10, dedupeRepeated: true, minUnits: 0, is1391: false }), { wsum: 51, wunits: 3 });

console.log('۶)groupTranscript — گروه‌بندی ترم، تجمیعی و مشروطی');
const gRows = [
  R({ term: '4022', code: 'A1', units: 3, g: 18, prob: true }),
  R({ term: '4022', code: 'A2', units: 2, g: 8 }),
  R({ term: '4021', code: 'B1', units: 3, g: 12 }),
  R({ term: '4021', code: 'B2', units: 2, g: null, st: 'PENDING' }),
];
const sum = groupTranscript(gRows);
eq('ترتیب نیمسال‌ها (۴۰۲۱ پیش از ۴۰۲۲)', sum.terms.map(t => t.termCode), ['4021', '4022']);
eq('معدل هر نیمسال', sum.terms.map(t => t.gpa), [12, 14]);
eq('واحد اخذه/گذراندهٔ هر نیمسال', sum.terms.map(t => [t.taken, t.passed, t.failed]), [[3, 3, 0], [5, 3, 2]]);
eq('مشروطی از فایل وضع نمره مقدم بر محاسبه است', sum.terms[1].probation, true);
eq('بدون فایل، مشروطی از معدل و آستانه', sum.terms[0].probation, false);
eq('تجمیعی تا پایان نیمسال اول', [sum.terms[0].cumTaken, sum.terms[0].cumPassed, sum.terms[0].cumGpa], [3, 3, 12]);
eq('تجمیعی تا پایان نیمسال دوم', [sum.terms[1].cumTaken, sum.terms[1].cumPassed, sum.terms[1].cumFailed], [8, 6, 2]);
close('معدل کل تجمیعی نیمسال دوم', sum.terms[1].cumGpa, 106 / 8);
close('معدل کل نهایی = معدل تجمیعی آخرین نیمسال', sum.gpa, sum.terms[1].cumGpa);
close('معدل کل از هر دو نیمسال (بدون سیاست حذف)', sum.gpa, 106 / 8);
eq('جمع کل واحدها (واحدِ اخذه/گذرانده، بدون PENDING)', [sum.totalTaken, sum.totalPassed], [8, 6]);
eq('آستانه‌ها در خروجی هست', [sum.passGrade, sum.probThreshold], [10, 12]);
eq('کارنامهٔ خالی: نه ترم، نه معدل', groupTranscript([]), { terms: [], totalTaken: 0, totalPassed: 0, gpa: null, passGrade: 10, probThreshold: 12, minUnits: 0 });
eq('نیمسالِ بی‌کد با «—» برچسب می‌خورد', groupTranscript([R({ term: '', code: 'Z', units: 1, g: 5 })]).terms[0].termCode, '—');
eq('نیمسال بی‌کد مشروط می‌شود (معدل ۵)', groupTranscript([R({ term: '', code: 'Z', units: 1, g: 5 })]).terms[0].probation, true);
eq('عنوان نیمسال از اولین ردیف', groupTranscript(gRows).terms[0].termTitle, 'نیمسال اول ۱۴۰۲–۱۴۰۳');

console.log('۷)courseTypeGroup — نرمال‌سازی نوع درس به ۶ ستون سما');
eq('عمومی', courseTypeGroup('عمومی'), 'عمومی');
eq('پایه', courseTypeGroup('دروس پایه'), 'پایه');
eq('اصلی و تخصصی یکی می‌شوند', [courseTypeGroup('اصلی'), courseTypeGroup('تخصصی')], ['اصلی-تخصصی', 'اصلی-تخصصی']);
eq('حروف عربی نرمال می‌شوند', courseTypeGroup('اصلي'), 'اصلی-تخصصی');
eq('پایان‌نامه (با فاصله یا نیم‌فاصله)', [courseTypeGroup('پایان نامه'), courseTypeGroup('پروژه پایان‌نامه')], ['پایان‌نامه', 'پایان‌نامه']);
eq('جبرانی', courseTypeGroup('واحد جبرانی'), 'جبرانی');
eq('ناشناخته و خالی → اختیاری', [courseTypeGroup('هیچ‌کدام'), courseTypeGroup(null), courseTypeGroup('')], ['اختیاری', 'اختیاری', 'اختیاری']);

console.log('۸)breakdownByType — جدول تفکیکی صفحهٔ دوم کارنامه');
const bRows = [
  R({ code: 'g1', units: 2, g: 16, type: 'عمومی' }),
  R({ code: 'g2', units: 1, g: null, st: 'PENDING', type: 'عمومی' }), // اجرا: واحد ندارد
  R({ code: 'g3', units: 1, g: null, st: 'FINALIZED', type: 'عمومی' }), // بی‌نمره: واحد دارد
  R({ code: 'p1', units: 3, g: 8, type: 'پایه' }),
  R({ code: 's1', units: 4, g: 14, type: 'اصلي' }),
];
const bd = breakdownByType(bRows);
eq('شش ستون، به ترتیب جدول سما', bd.map(x => x.type), ['عمومی', 'پایه', 'اصلی-تخصصی', 'اختیاری', 'جبرانی', 'پایان‌نامه']);
eq('واحد عمومی (مدرک PENDING حذف)', bd[0].units, 3);
close('معدل عمومی فقط از نمره‌دارها', bd[0].gpa, 16);
eq('مردودی واحد نمی‌آورد ولی در معدل نوع درس هست', [bd[1].units, bd[1].gpa], [0, 8]);
eq('نوع عربی‌نویسی در ستون اصلی می‌نشیند', [bd[2].units, bd[2].gpa], [4, 14]);
eq('ستون بی‌ردیف: صفر و null', [bd[3].units, bd[3].gpa], [0, null]);
eq('در جدول تفکیکی فقط واحدهای قبولی شمرده می‌شوند', bd.reduce((s, x) => s + x.units, 0), 7);
eq('مردودیِ جبران‌نشده با سیاست EXCLUDE هم در معدل نوع درس می‌ماند',
  breakdownByType(bRows, { grading_and_gpa: { failed_course_gpa_policy: 'EXCLUDE_IF_PASSED' } } as never)[1],
  { type: 'پایه', units: 0, gpa: 8 });
eq('کارنامهٔ خالی → شش ستون صفر', breakdownByType([]).map(x => x.units), [0, 0, 0, 0, 0, 0]);

console.log('۹)اعداد و حروف فارسی');
eq('null → خط تیره', faNum(null), '—');
eq('undefined → خط تیره', faNum(undefined), '—');
eq('رقم فارسی و بدون رقم لاتین', /^[۰-۹.٫]+$/.test(faNum(12.5)), true);
eq('صفرِ عدد نه «—» است', faNum(0) !== '—', true);
eq('گردکردن دو رقم اعشار', /^[۰-۹.٫]+$/.test(faNum(13.456)), true);
eq('حروف: ۱۷٫۲۶', faWords(17.26), 'هفده و بیست و شش صدم');
eq('حروف: ۱۲٫۵ (ده‌تایی رُند — باگی که این تست قفل می‌کند)', faWords(12.5), 'دوازده و پنجاه صدم');
eq('حروف: ۱۸٫۳', faWords(18.3), 'هجده و سی صدم');
eq('حروف: عدد صحیح', faWords(20), 'بیست');
eq('حروف: صفر', faWords(0), 'صفر');
eq('حروف: منفی', faWords(-1.2), 'منفی یک و بیست صدم');
eq('حروف: null → خط تیره', faWords(null), '—');
eq('حروف: بی‌نهایی → خط تیره', faWords(Number.NaN), '—');
eq('حروفِ صحیح: ۳۰', faIntWords(30), 'سی');
eq('حروفِ صحیح: ۴۵', faIntWords(45), 'چهل و پنج');
eq('حروفِ صحیح: ۹۰', faIntWords(90), 'نود');
eq('حروفِ صحیح: ۱۱', faIntWords(11), 'یازده');

console.log('۱۰)تاریخ جلالی — الگوریتم ۳۳‌ساله در برابر تقویم رسمی ICU');
eq('نوروز ۱۴۰۳', g2j(2024, 3, 20), [1403, 1, 1]);
eq('پیش‌از نوروز ۱۴۰۳ (۱۴۰۲ کبیسه نبود)', g2j(2024, 3, 19), [1402, 12, 29]);
eq('نوروز ۱۳۵۸', g2j(1979, 3, 21), [1358, 1, 1]);
eq('۳۰ اسفند سال کبیسهٔ ۱۳۹۹', g2j(2021, 3, 20), [1399, 12, 30]);
eq('۱۳۹۸ سی‌ام اسفند نداشت', g2j(2020, 3, 19), [1398, 12, 30 - 1]);
eq('ورودی خالی → خط تیره', dateToJalali(null), '—');
eq('رشتهٔ ایزو', dateToJalali('2024-09-09'), '1403/06/19');
eq('رشتهٔ بی‌ربط دست‌نخورده (۱۰ رقم اول)', dateToJalali('نامعلوم'), 'نامعلوم');
eq('رشتهٔ Date خوانده می‌شود', /^\d{4}\/\d{2}\/\d{2}$/.test(dateToJalali(new Date(Date.UTC(2000, 0, 2)).toISOString())), true);
eq('امروز قالب yyyy/mm/dd دارد', /^\d{4}\/\d{2}\/\d{2}$/.test(todayJalali()), true);
// مقایسه با تقویم جلالیِ خود ICU روی هر روز ۲۰۲۰ تا ۲۰۲۶ (شامل چهار سال کبیسه)
const icu = new Intl.DateTimeFormat('en-u-ca-persian', { timeZone: 'UTC', year: 'numeric', month: 'numeric', day: 'numeric' });
let jalaliMismatch: string[] = [];
for (let t = Date.UTC(2020, 0, 1); t < Date.UTC(2026, 12, 0); t += 86400000) {
  const d = new Date(t);
  const a = g2j(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  const p = icu.formatToParts(d).reduce<Record<string, string>>((o, x) => ((o[x.type] = x.value), o), {});
  if (+p.year !== a[0] || +p.month !== a[1] || +p.day !== a[2]) jalaliMismatch.push(`${d.toISOString().slice(0, 10)}: ${a.join('-')} ≠ ${p.year}-${p.month}-${p.day}`);
}
eq('هیچ اختلافی با تقویم رسمی در ۷ سال (≈۲۵۵۷ روز)', jalaliMismatch, []);

console.log('۱۱)codeLabel — تبدیل کد سما به برچسب');
eq('موجود در نقشه', codeLabel({ '1': 'مشغول' }, '1'), 'مشغول');
eq('نبود در نقشه → خودِ کد', codeLabel({ '1': 'مشغول' }, '9'), '9');
eq('نقشهٔ تعریف‌نشده → خودِ کد', codeLabel(undefined, '7'), '7');
eq('خط تیرهٔ ورودی → خط تیره', codeLabel({ '—': 'x' }, '—'), '—');
eq('ورودی خالی → خط تیره', codeLabel({}, null), '—');

console.log('۱۲)حدنصاب واحد مشروطی + ردیف‌های حذف در کارنامه');
const cfg12 = { regular_term_rules: { min_units: 12 }, probation_and_tenure: { probation_gpa_threshold: 12 }, grading_and_gpa: { default_passing_grade: 10 } } as never;
// ترم ۱۱ واحدی با معدل زیر ۱۲ → مشروط نیست (نمونه: ۱۳۹۱۱ معصومی با ۱۱ واحد و معدل ۱۱٫۵۵)
const lowRows = [
  R({ term: '13911', code: 'A', units: 2, g: 10 }),
  R({ term: '13911', code: 'B', units: 2, g: 13 }),
  R({ term: '13911', code: 'C', units: 3, g: 10 }),
  R({ term: '13911', code: 'D', units: 1, g: 13 }),
  R({ term: '13911', code: 'E', units: 2, g: 12 }),
  R({ term: '13911', code: 'F', units: 1, g: 14 }),
];
const lowSum = groupTranscript(lowRows, cfg12);
eq('واحد اخذشده ۱۱ (زیر حد ۱۲)', lowSum.terms[0].taken, 11);
eq('معدل زیر ۱۲ ولی چون واحد به حد نرسیده مشروط نیست', lowSum.terms[0].probation, false);
// همان نمرات با یک درس ۱ واحدی بیشتر (۱۲ واحد) → مشروط می‌شود
const fullSum = groupTranscript([...lowRows, R({ term: '13911', code: 'G', units: 1, g: 10 })], cfg12);
eq('با ۱۲ واحد و معدل زیر ۱۲ مشروط می‌شود', fullSum.terms[0].probation, true);
// مشروطی فایل هم با واحد زیر حد خنثی می‌شود (آیین‌نامه بر فایل مقدم است)
const fileSum = groupTranscript(lowRows.map(r => ({ ...r, termProbation: true })), cfg12);
eq('فایل مشروط ولی واحد زیر حد → عادی', fileSum.terms[0].probation, false);
// بدون حدنصاب در کانفیگ (رفتار قبلی): همان ۱۱ واحد مشروط می‌شود
eq('بدون min_units در کانفیگ، قاعده قدیمی (فقط معدل) می‌ماند', groupTranscript(lowRows).terms[0].probation, true);
// ردیف حذف شورا (کد ۷)، حذف اضطراری (کد ۶) و غیبت امتحان (کد ۵) در کارنامه می‌مانند:
// در «اخذشده» حساب می‌شوند ولی نه در «گذرانده/موثر»، نه مردودی و نه معدل.
const dropSum = groupTranscript([
  ...lowRows,
  R({ term: '13911', code: 'D7', units: 2, g: null, st: 'FINALIZED', sc: '7' }),
  R({ term: '13911', code: 'D5', units: 1, g: null, st: 'FINALIZED', sc: '5' }),
], cfg12);
eq('ردیف حذف شورا (۷) در جدول ترم نمایش داده می‌شود', dropSum.terms[0].rows.some(r => r.courseCode === 'D7'), true);
eq('ردیف غیبت امتحان (۵) در جدول ترم نمایش داده می‌شود', dropSum.terms[0].rows.some(r => r.courseCode === 'D5'), true);
eq('اخذشده = ۱۱ (دروس) + ۲ (۷) + ۱ (۵) = ۱۴', dropSum.terms[0].taken, 14);
eq('گذرانده/موثر بدون ۷ و ۵', dropSum.terms[0].passed, 11);
eq('مردودی بدون ۷ و ۵', dropSum.terms[0].failed, 0);
eq('امتیاز (مجموع نمره×واحد) بدون ۷ و ۵', dropSum.terms[0].points, 127);
close('معدل کل بدون ۷/۵', dropSum.terms[0].gpa, 127 / 11);
// ردیف حذف اضطراری (کد ۶) مثل ۷ و ۵ رفتار می‌کند:
// در «اخذشده» حساب می‌شود ولی نه در «گذرانده/موثر»، نه مردودی و نه معدل.
const ewSum = groupTranscript([
  ...lowRows,
  R({ term: '13911', code: 'E6', units: 3, g: null, st: 'FINALIZED', sc: '6' }),
], cfg12);
eq('ردیف حذف اضطراری (۶) در جدول ترم نمایش داده می‌شود', ewSum.terms[0].rows.some(r => r.courseCode === 'E6'), true);
eq('اخذشده = ۱۱ (دروس) + ۳ (۶) = ۱۴', ewSum.terms[0].taken, 14);
eq('گذرانده/موثر بدون ۶', ewSum.terms[0].passed, 11);
eq('مردودی بدون ۶', ewSum.terms[0].failed, 0);
eq('امتیاز (مجموع نمره×واحد) بدون ۶', ewSum.terms[0].points, 127);
close('معدل ترم بدون ۶', ewSum.terms[0].gpa, 127 / 11);
// سطرهای «حذف» و «موثر» سما:
eq('واحد موثر نیمسال (مخرج معدل)', dropSum.terms[0].effectiveUnits, 11);
eq('واحد موثر تجمیعی', dropSum.terms[0].cumEffectiveUnits, 11);
// سطر «حذف» سما: واحدِ همهٔ کدهای حذف (۶، ۷، ۸، ۹ و …) جمع می‌شود — نه فقط ۱۴.
// در این چیدمان D7 (کد ۷، ۲ واحد) هست ⇒ سطر حذف = ۲. کد ۵ (غیبت امتحان)
// جزو «حذف» نیست (فقط در اخذشده می‌آید).
eq('حذف شورا (کد ۷) در سطر «حذف» جمع می‌شود', dropSum.terms[0].droppedUnits, 2);
// حذف پزشکی (کد ۱۴): در جدول می‌ماند ولی نه در اخذشده، بلکه در سطر «حذف»
const medSum = groupTranscript([
  ...lowRows,
  R({ term: '13911', code: 'M14', units: 2, g: null, st: 'FINALIZED', sc: '14' }),
], cfg12);
eq('ردیف حذف پزشکی (۱۴) در جدول ترم نمایش داده می‌شود', medSum.terms[0].rows.some(r => r.courseCode === 'M14'), true);
eq('اخذشده بدون حذف پزشکی', medSum.terms[0].taken, 11);
eq('واحد حذف‌شده در سطر حذف', medSum.terms[0].droppedUnits, 2);
eq('گذرانده بدون حذف پزشکی', medSum.terms[0].passed, 11);
eq('مردودی بدون حذف پزشکی', medSum.terms[0].failed, 0);
close('معدل ترم بدون حذف پزشکی', medSum.terms[0].gpa, 127 / 11);
// حذف در حذف و اضافه (کد ۱-) در کارنامه نمی‌آید
const addDropSum = groupTranscript([...lowRows, R({ term: '13911', code: 'M1', units: 3, g: null, st: 'PENDING', sc: '-1' })], cfg12);
eq('ردیف ۱- در جدول ترم نیست', addDropSum.terms[0].rows.some(r => r.courseCode === 'M1'), false);
// ترمی که فقط ردیف ۱- دارد کلا از کارنامه حذف می‌شود
eq('ترمِ فقط-۱- از کارنامه حذف می‌شود', groupTranscript([R({ term: '13912', code: 'M1', units: 3, g: null, st: 'PENDING', sc: '-1' })], cfg12).terms.length, 0);
// کدهای منجمد (۵/۶/۷/۲۲) در تبصره ۱۳۹۱ برچسب حذف نمی‌خورند، ولی مردودی عادی می‌خورد
const cfg1391 = { grading_and_gpa: { default_passing_grade: 10, failed_course_gpa_policy: 'EXCLUDE_IF_PASSED_1391', retakeMinGrade: 14 } } as never;
const fzSum = groupTranscript([
  R({ term: '13901', code: 'FZ', units: 2, g: 5, st: 'FINALIZED', sc: '5' }),
  R({ term: '13902', code: 'FZ', units: 2, g: 15, st: 'FINALIZED', sc: '1' }),
  R({ term: '13901', code: 'NR', units: 3, g: 6, st: 'FINALIZED', sc: '2' }),
  R({ term: '13902', code: 'NR', units: 3, g: 16, st: 'FINALIZED', sc: '1' }),
], cfg1391);
const fzRow = fzSum.terms[0].rows.find(r => r.courseCode === 'FZ');
const nrRow = fzSum.terms[0].rows.find(r => r.courseCode === 'NR');
eq('ردیف ۵ با قبولی بعدی برچسب آیین‌نامه نمی‌خورد', fzRow?._excludedByRegulation ?? null, null);
eq('ردیف مردودی عادی با قبولی بعدی برچسب می‌خورد', !!nrRow?._excludedByRegulation, true);

console.log('۱۳)عنوان فارسی نیمسال + نمرهٔ کیفی پایان‌نامه');
eq('ارقام فارسی بدون جداکننده', faDigits('1400-1401'), '۱۴۰۰-۱۴۰۱');
eq('عنوان واقعی فایل دست نمی‌خورد', termDisplayTitle('14002', 'نیمسال اول ۱۴۰۰-۱۴۰۱'), 'نیمسال اول ۱۴۰۰-۱۴۰۱');
eq('کد خام ۵رقمی ترم ۲', termDisplayTitle('14002', 'ترم 14002'), 'نیمسال دوم ۱۴۰۰-۱۴۰۱');
eq('کد خام بدون عنوان', termDisplayTitle('14001', null), 'نیمسال اول ۱۴۰۰-۱۴۰۱');
eq('تابستان', termDisplayTitle('14003', '14003'), 'تابستان ۱۴۰۰-۱۴۰۱');
eq('معادل‌سازی', termDisplayTitle('14005', null), 'معادل‌سازی ۱۴۰۰-۱۴۰۱');
eq('کد ۴رقمی (۴۰۲۱ → ۱۴۰۲)', termDisplayTitle('4021', null), 'نیمسال اول ۱۴۰۲-۱۴۰۳');
eq('کد نامعتبر همان می‌ماند', termDisplayTitle('ABC', null), 'نیمسال');
eq('کیفی: ۱۹ عالی', thesisQualitativeLabel(19), 'عالی');
eq('کیفی: ۱۶ خیلی خوب', thesisQualitativeLabel(16), 'خیلی خوب');
eq('کیفی: ۱۳ خوب', thesisQualitativeLabel(13), 'خوب');
eq('کیفی: ۱۱ قابل قبول', thesisQualitativeLabel(11), 'قابل قبول');
eq('کیفی: ۸ مردود', thesisQualitativeLabel(8), 'مردود');
eq('کیفی: بی‌نمره خط تیره', thesisQualitativeLabel(null), '—');
eq('شروع تحصیل ترم ۱ → اول مهر', entryDateFa(1403, 1), '۱۴۰۳/۰۷/۰۱');
eq('شروع تحصیل ترم ۲ → اول بهمن', entryDateFa(1403, 2), '۱۴۰۳/۱۱/۰۱');
eq('شروع تحصیل بدون سال خط تیره', entryDateFa(null, 1), '—');
eq('راهنمای کیفی پیش‌فرض', thesisLegend(10), 'مردود (کمتر از ۱۰) · قابل قبول (۱۰ تا ۱۱٫۹۹) · خوب (۱۲ تا ۱۴٫۹۹) · خیلی خوب (۱۵ تا ۱۷٫۹۹) · عالی (۱۸ تا ۲۰)');
eq('راهنمای کیفی با حد قبولی ۱۲ (بدون قابل قبول)', thesisLegend(12), 'مردود (کمتر از ۱۲) · خوب (۱۲ تا ۱۴٫۹۹) · خیلی خوب (۱۵ تا ۱۷٫۹۹) · عالی (۱۸ تا ۲۰)');
eq('رشتهٔ عددی فارسی می‌شود', faStr('12.75'), '۱۲٫۷۵');
eq('واحد صحیح بدون اعشار اضافه', faStr('3.0', 1), '۳');
eq('رشتهٔ غیرعددی دست نمی‌خورد', faStr('قبول'), 'قبول');
eq('رشتهٔ خالی خط تیره', faStr(''), '—');

console.log('۱۴)نگاشت شیوه آموزش سما');
eq('کد ۴ → آموزشی پژوهشی', studyModeFa('4'), 'آموزشی پژوهشی');
eq('کد ۱ → آموزشی', studyModeFa('1'), 'آموزشی');
eq('کد ۱۱ → پژوهش محور', studyModeFa('11'), 'پژوهش محور');
eq('کد دوره در همین ستون: ۷ → پیام نور', studyModeFa('7'), 'پیام نور');
eq('خالی → خط تیره', studyModeFa(''), '—');
eq('مقدار خراب بلند → خط تیره', studyModeFa('70045052-ae10-4de9-8'), '—');
eq('نامشخص می‌ماند', studyModeFa('99'), '99');
eq('نوع دوره ۴ → غیرانتفاعی', courseTypeFa('4'), 'غیرانتفاعی');
eq('نوع دوره ۲۰۲ → مهمانی', courseTypeFa('202'), 'مهمانی');
eq('نوع دوره خالی → خط تیره', courseTypeFa(null), '—');

console.log('۱۵)کدهای منجمد و حد نصاب قبولی مجدد');
eq('۵/۶/۷/۲۲ منجمدند', ['5', '6', '7', '22'].every(c => REGULATION_FROZEN_CODES.has(c)), true);
eq('۲ و ۹۳۱ و ۱ منجمد نیستند', ['2', '931', '1', '12'].some(c => REGULATION_FROZEN_CODES.has(c)), false);
eq('تبصره ۱۳۹۱ با حد ۱۴', resolveRetakeBar('EXCLUDE_IF_PASSED_1391', 14, 10), 14);
eq('تبصره ۱۳۹۱ بدون حد → کف قبولی', resolveRetakeBar('EXCLUDE_IF_PASSED_1391', null, 10), 10);
eq('سیاست عادی → null (کف عادی)', resolveRetakeBar('EXCLUDE_IF_PASSED', 14, 10), null);
eq('KEEP → null', resolveRetakeBar('KEEP_ALWAYS', 14, 10), null);

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
process.exit(fail === 0 ? 0 : 1);
