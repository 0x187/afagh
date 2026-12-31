/**
 * رگرسیون هم‌گام‌سازی نمرهٔ آزمون آنلاین با کارنامه (gradeSyncMode):
 * REPORT_ONLY / MANUAL_APPLY / AUTO + تبدیل مقیاس ۲۰ به سهم جزء کارنامه.
 *     npx tsx tests/online-exam-grade-sync.test.ts
 */
import { readFileSync } from 'node:fs';

import {
  COMPONENT_FIELD_MAP, GRADE_SYNC_LABELS, GRADE_SYNC_MODES,
  applyExamScoreToEnrollment, componentFieldFor, normalizeGradeSyncMode, syncStatusForPublish,
} from '../src/lib/online-exam-grade-sync.ts';

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); }
};
const eq = (name: string, got: unknown, want: unknown) =>
  ok(name, JSON.stringify(got) === JSON.stringify(want), `got: ${JSON.stringify(got)} · want: ${JSON.stringify(want)}`);

const read = (p: string) => readFileSync(`${process.cwd()}/${p}`, 'utf8');

const engine = read('src/lib/online-exam-grading-engine.ts');
const actions = read('src/app/admin/online-exams/actions.ts');
const builder = read('src/app/admin/online-exams/[id]/ExamBuilderClient.tsx');
const grading = read('src/app/admin/online-exams/[id]/grading/GradingClient.tsx');
const route = read('src/app/api/admin/online-exams/[id]/apply-grade-syncs/route.ts');
const settingsLib = read('src/lib/online-exam-builder.ts');

// ── حالت‌های هم‌گام‌سازی ──
eq('سه حالت هم‌گام‌سازی تعریف شده است', [...GRADE_SYNC_MODES], ['REPORT_ONLY', 'MANUAL_APPLY', 'AUTO']);
ok('برچسب فارسی هر سه حالت موجود است', GRADE_SYNC_MODES.every(m => Boolean(GRADE_SYNC_LABELS[m])));
eq('مقدار ناشناخته/خالی → REPORT_ONLY', normalizeGradeSyncMode(undefined), 'REPORT_ONLY');
eq('مقدار نامعتبر → REPORT_ONLY', normalizeGradeSyncMode('DROP TABLE'), 'REPORT_ONLY');
eq('حروف کوچک/فاصله → نرمال می‌شود', normalizeGradeSyncMode(' manual_apply '), 'MANUAL_APPLY');
eq('AUTO حفظ می‌شود', normalizeGradeSyncMode('auto'), 'AUTO');

// ── نگاشت جزء → ستون کارنامه ──
eq('MIDTERM → midtermScore', componentFieldFor('MIDTERM'), 'midtermScore');
eq('FINAL → finalExamScore', componentFieldFor('final'), 'finalExamScore');
eq('HOMEWORK → homeworkScore', componentFieldFor('HOMEWORK'), 'homeworkScore');
eq('PARTICIPATION → participationScore', componentFieldFor('PARTICIPATION'), 'participationScore');
eq('PRACTICAL → practicalScore', componentFieldFor('PRACTICAL'), 'practicalScore');
eq('NONE → null', componentFieldFor('NONE'), null);
eq('خالی → null', componentFieldFor(null), null);
eq('نام ستون دلخواه از ورودی پذیرفته نمی‌شود', componentFieldFor('gradeValue; DROP TABLE'), null);
ok('نگاشت فقط پنج جزء مجاز دارد', Object.keys(COMPONENT_FIELD_MAP).length === 5);

// ── وضعیت ردیف پس از انتشار ──
eq('REPORT_ONLY ⇒ REPORT_ONLY', syncStatusForPublish('REPORT_ONLY', 'FINAL'), 'REPORT_ONLY');
eq('MANUAL_APPLY با جزء معتبر ⇒ PENDING', syncStatusForPublish('MANUAL_APPLY', 'FINAL'), 'PENDING');
eq('AUTO با جزء معتبر ⇒ APPLIED', syncStatusForPublish('AUTO', 'MIDTERM'), 'APPLIED');
eq('AUTO با NONE ⇒ REPORT_ONLY (جزء نامعتبر)', syncStatusForPublish('AUTO', 'NONE'), 'REPORT_ONLY');
eq('MANUAL_APPLY با جزء ناشناخته ⇒ REPORT_ONLY', syncStatusForPublish('MANUAL_APPLY', 'XYZ'), 'REPORT_ONLY');

// ── اعمال نمره روی کارنامه (تابع خالص) ──
const base = {
  gradeValue: '12.5', gradeStatus: 'DRAFT',
  midtermScore: null as string | number | null, finalExamScore: '8',
  homeworkScore: null as string | number | null,
  participationScore: null as string | number | null,
  practicalScore: null as string | number | null,
};

{
  const r = applyExamScoreToEnrollment(base, 'MIDTERM', 18);
  ok('نمرهٔ ۱۸ از ۲۰ میان‌ترم پذیرفته می‌شود', r.ok);
  if (r.ok) {
    eq('جزء میان‌ترم ستون midtermScore است', r.field, 'midtermScore');
    // بارم پیش‌فرض میان‌ترم ۵ از ۲۰ ⇒ ۱۸/۲۰ × ۵ = ۴٫۵
    eq('تبدیل ۱۸/۲۰ به سهم بارم ۵ = ۴٫۵', r.fieldValue, '4.5');
    eq('نمرهٔ قبلی حفظ می‌شود', r.previousGrade, '12.5');
    // نهایی = ۴٫۵ + ۸ = ۱۲٫۵
    eq('نمرهٔ نهایی از اجزا بازمحاسبه می‌شود', r.newGradeValue, '12.5');
  }
}

{
  const r = applyExamScoreToEnrollment(base, 'FINAL', 20);
  ok('نمرهٔ کامل ۲۰ برای پایان‌ترم پذیرفته می‌شود', r.ok);
  if (r.ok) {
    eq('۲۰/۲۰ × بارم ۱۰ = ۱۰', r.fieldValue, '10');
    // میان‌ترم خالی (۰) + پایان‌ترم ۱۰ = ۱۰
    eq('جزء خالی صفر فرض می‌شود', r.newGradeValue, '10');
  }
}

{
  const r = applyExamScoreToEnrollment(base, 'MIDTERM', 0);
  ok('نمرهٔ صفر مجاز است', r.ok);
  if (r.ok) {
    eq('صفر ⇒ ۰ در جزء', r.fieldValue, '0');
    eq('نمرهٔ نهایی فقط از پایان‌ترم', r.newGradeValue, '8');
  }
}

{
  const r = applyExamScoreToEnrollment({ ...base, gradeStatus: 'FINALIZED' }, 'MIDTERM', 15);
  ok('نمرهٔ قطعی‌شده بازنویسی نمی‌شود', !r.ok);
  if (!r.ok) ok('پیام خطای قطعی‌بودن روشن است', /قطعی/.test(r.error));
}

{
  const r = applyExamScoreToEnrollment(base, 'NONE', 15);
  ok('جزء NONE رد می‌شود', !r.ok);
  if (!r.ok) ok('پیام خطای جزء نامشخص', /gradeComponent=NONE/.test(r.error));
}

{
  const r = applyExamScoreToEnrollment(base, 'MIDTERM', 20.5);
  ok('نمرهٔ بالاتر از ۲۰ رد می‌شود', !r.ok);
}
{
  const r = applyExamScoreToEnrollment(base, 'MIDTERM', -1);
  ok('نمرهٔ منفی رد می‌شود', !r.ok);
}
{
  const r = applyExamScoreToEnrollment(base, 'MIDTERM', null);
  ok('نمرهٔ خالی رد می‌شود', !r.ok);
}
{
  const r = applyExamScoreToEnrollment(base, 'HOMEWORK', 10);
  ok('جزء تکلیف (بارم ۳) پذیرفته می‌شود', r.ok);
  if (r.ok) eq('۱۰/۲۰ × بارم ۳ = ۱٫۵', r.fieldValue, '1.5');
}

// ── سیم‌کشی موتور: انتشار و اعمال دستی ──
ok('موتور در انتشار، حالت هم‌گام‌سازی را از رکورد آزمون می‌خواند',
  /normalizeGradeSyncMode\(exam\.gradeSyncMode\)/.test(engine)
  && /syncStatusForPublish\(syncMode, syncComponent\)/.test(engine));
ok('حالت AUTO ردیف را در همان تراکنش APPLIED می‌کند',
  /publishStatus === 'APPLIED'/.test(engine) && /applySyncRowToTranscript\(tx/.test(engine));
ok('حالت MANUAL_APPLY ردیف PENDING می‌سازد', /publishStatus === 'PENDING'/.test(engine) && /status: 'PENDING'/.test(engine));
ok('حالت REPORT_ONLY هیچ نوشتنی روی کارنامه ندارد',
  /publishStatus === 'APPLIED'/.test(engine) && /حالت گزارش/.test(engine));
ok('خطای اعمال خودکار ردیف را FAILED با یادداشت ثبت می‌کند',
  /status: 'FAILED'/.test(engine) && /اعمال خودکار ناموفق/.test(engine));
ok('درج هم‌گام‌سازی، previousValue/appliedByUserId/appliedAt را هم به‌روز می‌کند',
  /previousValue: sql`excluded\."previousValue"`/.test(engine)
  && /appliedByUserId: sql`excluded\."appliedByUserId"`/.test(engine)
  && /appliedAt: sql`excluded\."appliedAt"`/.test(engine));
ok('اعمال در کارنامه فقط برای نقش‌های مدیریتی و با قفل ردیف ثبت‌نام انجام می‌شود',
  /export async function applyPendingGradeSyncs/.test(engine)
  && /if \(!isPrivileged\(user\)\)/.test(engine)
  && /\.for\('update'\)/.test(engine));
ok('هر نوشتن در کارنامه در grade_change_log ثبت می‌شود',
  /grade_change_log/.test(engine) && /action: 'ADMIN_OVERRIDE'/.test(engine));
ok('حالت REPORT_ONLY در اعمال دستی صریحاً رد می‌شود',
  /mode === 'REPORT_ONLY'/.test(engine) && /حالت این آزمون «فقط گزارش» است/.test(engine));
ok('اعمال دستی فقط ردیف‌های PENDING/FAILED همان جزء را می‌گیرد',
  /inArray\(online_exam_grade_syncs\.status, \['PENDING', 'FAILED'\]\)/.test(engine));
ok('نتیجهٔ انتشار appliedSyncs و syncStatus را برمی‌گرداند',
  /appliedSyncs: out\.appliedSyncs/.test(engine) && /syncStatus: out\.syncStatus/.test(engine));
ok('حسابرسی انتشار حالت و جزء و تعداد اعمال‌شده را ثبت می‌کند',
  /ONLINE_EXAM_RESULTS_PUBLISH/.test(engine) && /appliedSyncs,/.test(engine));
ok('اعمال دستی در auditChain ثبت می‌شود', /ONLINE_EXAM_GRADE_SYNC_APPLY/.test(engine));

// ── مسیر API ──
ok('مسیر اعمال دستی: CSRF + نقش مجاز + محدودیت نرخ',
  /assertCsrf\(req\)/.test(route) && /isPrivileged\(user\)/.test(route) && /guardedRateLimit\(/.test(route));
ok('مسیر اعمال دستی فقط POST است و اعمال‌کننده را از نشست می‌گیرد',
  /export async function POST/.test(route) && /applyPendingGradeSyncs\(user, examId\)/.test(route));
ok('ورودی کاربر (examId) اعتبارسنجی می‌شود',
  /Number\.isFinite\(examId\) \|\| examId <= 0/.test(route));

// ── تنظیمات سازنده ──
ok('gradeSyncMode در قرارداد تنظیمات و اعتبارسنجی هست',
  /gradeSyncMode: GradeSyncMode/.test(settingsLib) && /حالت هم‌گام‌سازی کارنامه نامعتبر است/.test(settingsLib));
ok('تغییر حالت هم‌گام‌سازی فقط توسط نقش مجاز مدیریتی اعمال می‌شود',
  /gradeSyncMode: isPrivileged\(user\) \? normalized\.gradeSyncMode : exam\.gradeSyncMode/.test(actions));
ok('سازنده انتخاب حالت را فقط به مدیر نشان می‌دهد و برای NONE غیرفعال است',
  /GRADE_SYNC_LABELS/.test(builder) && /f\.gradeComponent === 'NONE'/.test(builder));
ok('برچسب قدیمی «فعلاً فقط گزارش» حذف شده است', !/فعلاً فقط گزارش/.test(builder));
ok('صف تصحیح متادیتای هم‌گام‌سازی را از پاسخ سرور می‌خواند',
  /if \(d\.exam\) setMeta\(d\.exam\)/.test(grading));
ok('دکمهٔ «اعمال در کارنامه» فقط در MANUAL_APPLY برای نقش مجاز و با ردیف باز نمایش داده می‌شود',
  /meta\.canApplySyncs && meta\.gradeSyncMode === 'MANUAL_APPLY'/.test(grading)
  && /apply-grade-syncs/.test(grading));
ok('اعمال دستی از کلاینت با تأیید کاربر و سپس تازه‌سازی صف است',
  /askConfirm\(/.test(grading) && /await loadList\(\)/.test(grading));

console.log(`\nنتیجه: ${pass} گذشت، ${fail} شکست`);
if (fail) process.exit(1);
