import { createRequire } from 'module';
import fs from 'fs';
import { fileURLToPath } from 'url';

// همان الگوی tests/debt-threshold-setting.test.ts: خنثی کردن گارد server-only بیرون از Next
const requireCjs = createRequire(import.meta.url);
const serverOnlyId = requireCjs.resolve('server-only');
(requireCjs as any).cache[serverOnlyId] = {
  id: serverOnlyId, filename: serverOnlyId, loaded: true, exports: {}, children: [], paths: [],
};

const p = (rel: string) => fileURLToPath(new URL(rel, import.meta.url));

let pass = 0, fail = 0;
function ok(cond: boolean, label: string) {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label); }
}

const staff = require('../src/lib/evaluation-staff-server') as typeof import('../src/lib/evaluation-staff-server');
const tri = require('../src/lib/evaluation-triangulation-core') as typeof import('../src/lib/evaluation-triangulation-core');
const formCore = require('../src/lib/evaluation-response-core') as typeof import('../src/lib/evaluation-response-core');

console.log('evaluation-staff — هستهٔ ورودی معاون آموزش/مدیر گروه');

// ── ۱) گارد نقش ──────────────────────────────────────────────
console.log('گارد نقش');
ok(
  JSON.stringify([...staff.STAFF_EVAL_ROLES]) === JSON.stringify(['ADMIN', 'VICE_EDU', 'DEP_HEAD', 'EDU_EXPERT']),
  'نقش‌های مجاز دقیقاً ADMIN/VICE_EDU/DEP_HEAD/EDU_EXPERT هستند',
);
ok(!staff.STAFF_EVAL_ROLES.includes('STUDENT' as never), 'دانشجو (STUDENT) در گارد نقش نیست');
ok(
  typeof staff.requireStaffEvalRole === 'function' && String(staff.requireStaffEvalRole).includes('requireRole'),
  'requireStaffEvalRole از requireRole با همان نقش‌ها استفاده می‌کند',
);

// ── ۲) منبع پاسخ ─────────────────────────────────────────────
console.log('منبع پاسخ');
ok(JSON.stringify([...staff.STAFF_EVAL_SOURCES]) === JSON.stringify(['VICE_EDU', 'DEP_HEAD']), 'منابع ستادی فقط VICE_EDU و DEP_HEAD هستند');
ok(staff.isStaffEvalSource('VICE_EDU') && staff.isStaffEvalSource('DEP_HEAD'), 'پذیرش منابع معاون آموزش و مدیر گروه');
ok(!staff.isStaffEvalSource('STUDENT'), 'منبع دانشجو برای ورودی ستادی پذیرفته نمی‌شود');
ok(!staff.isStaffEvalSource('') && !staff.isStaffEvalSource(null) && !staff.isStaffEvalSource(42), 'ورودی خالی/ناشناخته رد می‌شود');
ok(!staff.isStaffEvalSource('STUDENT_TOP20'), 'منبع مجازی STUDENT_TOP20 برای ورودی ستادی پذیرفته نمی‌شود');
ok(staff.sourceLabelFa('STUDENT') === 'دانشجو', 'برچسب فارسی دانشجو');
ok(staff.sourceLabelFa('VICE_EDU') === 'معاون آموزش', 'برچسب فارسی معاون آموزش');
ok(staff.sourceLabelFa('DEP_HEAD') === 'مدیر گروه', 'برچسب فارسی مدیر گروه');
ok(staff.sourceLabelAnyFa('STUDENT_TOP20') === 'دانشجو (۲۰٪ بالا)', 'برچسب فارسی منبع مجازی ۲۰٪ بالا');
ok(staff.sourceLabelAnyFa('VICE_EDU') === 'معاون آموزش' && staff.sourceLabelAnyFa('DEP_HEAD') === 'مدیر گروه', 'برچسب فارسی منابع ستادی در گزارش چندمنبعی');

// ── ۳) ممنوعیت نمایش respondentUserId ────────────────────────
console.log('ممنوعیت نمایش respondentUserId');
const row = { id: 1, source: 'DEP_HEAD', respondentUserId: 77, score: 4 };
const clean = staff.sanitizeStaffEvalRowForUi(row as unknown as Record<string, unknown>);
ok(!('respondentUserId' in clean), 'sanitizeStaffEvalRowForUi شناسهٔ پاسخ‌دهنده را حذف می‌کند');
ok((clean as Record<string, unknown>).score === 4 && (clean as Record<string, unknown>).source === 'DEP_HEAD', 'بقیهٔ فیلدهای سالم می‌مانند');
ok(staff.payloadHasRespondentIdentity({ respondentUserId: 3 }), 'شناسایی respondentUserId در payload');
ok(staff.payloadHasRespondentIdentity({ respondent_user_id: 3 }), 'شناسایی respondent_user_id (snake_case) در payload');
ok(staff.payloadHasRespondentIdentity({ userId: 3 }) && staff.payloadHasRespondentIdentity({ nationalId: '001' }), 'شناسایی userId/nationalId در payload');
ok(!staff.payloadHasRespondentIdentity({ profMastery: 4, comment: 'خوب' }) && !staff.payloadHasRespondentIdentity(null), 'payload معمولی ارزشیابی هویت ندارد');

const uiFiles = [
  p('../src/app/admin/evaluation-staff/page.tsx'),
  p('../src/app/admin/evaluation-staff/StaffEvalForm.tsx'),
];
for (const f of uiFiles) {
  const src = fs.readFileSync(f, 'utf8');
  ok(!src.includes('respondentUserId'), `UI نمایش‌دهنده نیست: ${f.split(/[\\/]/).pop()}`);
}
const serverSrc = fs.readFileSync(p('../src/lib/evaluation-staff-server.ts'), 'utf8');
const breakdownType = serverSrc.slice(serverSrc.indexOf('export type SourceBreakdownRow'), serverSrc.indexOf('export type StaffTriangulationStatus'));
ok(breakdownType.length > 0 && !breakdownType.includes('respondentUserId'), 'نوع ردیف‌های گزارش (SourceBreakdownRow) شناسهٔ پاسخ‌دهنده ندارد');

// ── ۴) گارد نقش در صفحه و اکشن (اسکن استاتیک) ───────────────
console.log('گارد نقش در UI');
const pageSrc = fs.readFileSync(p('../src/app/admin/evaluation-staff/page.tsx'), 'utf8');
const actionsSrc = fs.readFileSync(p('../src/app/admin/evaluation-staff/actions.ts'), 'utf8');
ok(pageSrc.includes('requireStaffEvalRole()'), 'صفحهٔ ادمین با requireStaffEvalRole محافظت می‌شود');
ok(actionsSrc.includes('requireRole([...STAFF_EVAL_ROLES])'), 'اکشن ثبت با requireRole محافظت می‌شود');
ok(actionsSrc.includes("'respondentUserId' in rec"), 'اکشن ثبت، payload حاوی هویت پاسخ‌دهنده را رد می‌کند');
ok(actionsSrc.includes("isStaffEvalSource(sourceRaw)"), 'اکشن ثبت، منبع نامعتبر را رد می‌کند');
const formSrc = fs.readFileSync(p('../src/app/admin/evaluation-staff/StaffEvalForm.tsx'), 'utf8');
ok(!/STUDENT/.test(formSrc.replace(/EVALUATION_[A-Z_]+/g, '')), 'فرم فقط منابع ستادی را نشان می‌دهد (گزینهٔ دانشجو ندارد)');
ok(formSrc.includes('EVALUATION_FORM_DEFS'), 'فرم از EVALUATION_FORM_DEFS ساخته می‌شود');

// ── ۵) فرم سؤالات ────────────────────────────────────────────
console.log('فرم سؤالات ارزشیابی');
ok(formCore.EVALUATION_FORM_DEFS.length >= 2, 'حداقل فرم استاد و فرم کلاس تعریف شده است');
ok(formCore.EVALUATION_FORM_DEFS.every(f => f.questions.length > 0), 'هر فرم دست‌کم یک سؤال دارد');
ok(
  formCore.EVALUATION_FORM_DEFS.every(f => f.questions.every(q => q.questionText.length > 0 && q.axisLabel.length > 0)),
  'همهٔ سؤال‌ها متن و محور فارسی/معتبر دارند',
);
ok(formCore.EVALUATION_SCORE_MIN === 1 && formCore.EVALUATION_SCORE_MAX === 5, 'مقیاس نمره‌دهی ۱ تا ۵ است');
ok(formCore.clampEvaluationScore('۹') === 3, 'clamp نمرهٔ نامعتبر → میانه (۳)');

// ── ۶) هستهٔ مثلث‌سازی (A2 — فقط import) ─────────────────────
console.log('مثلث‌سازی چندمنبعی');
const weights: import('../src/lib/evaluation-triangulation-core').WeightRow[] = [
  { periodId: null, source: 'VICE_EDU', weight: 2, isActive: true },
  { periodId: 9, source: 'DEP_HEAD', weight: 3, isActive: false },
];
const resolved = tri.resolveWeights(weights, 9);
ok(resolved.get('VICE_EDU')?.weight === 2 && resolved.get('VICE_EDU')?.isDefault === false, 'وزن فعالِ سراسری اعمال می‌شود');
ok(resolved.get('DEP_HEAD')?.weight === 1 && resolved.get('DEP_HEAD')?.isDefault === true, 'وزن غیرفعال به پیش‌فرض ۱ سقوط می‌کند');
ok(resolved.get('STUDENT')?.weight === 1, 'منبع بدون وزن، پیش‌فرض ۱ می‌گیرد');

const responses: import('../src/lib/evaluation-triangulation-core').ResponseRow[] = [
  { respondentKey: 's1', source: 'STUDENT', questionKey: 'profMastery', score: 4 },
  { respondentKey: 's2', source: 'STUDENT', questionKey: 'profMastery', score: 2 },
  { respondentKey: 'v1', source: 'VICE_EDU', questionKey: 'profMastery', score: 5 },
  { respondentKey: 'd1', source: 'DEP_HEAD', questionKey: 'profMastery', score: 3 },
];
const grades: import('../src/lib/evaluation-triangulation-core').GradeRow[] = [
  { respondentKey: 's1', gradeValue: 18 },
  { respondentKey: 's2', gradeValue: 12 },
];
const result = tri.computeTriangulatedScore({ responses, grades, weights: [], periodId: 9 });
const srcs = result.breakdown.map(b => b.source);
ok(result.finalScore != null, 'نمرهٔ ترکیبی محاسبه می‌شود');
ok(srcs.includes('STUDENT') && srcs.includes('VICE_EDU') && srcs.includes('DEP_HEAD'), 'breakdown هر سه منبع را دارد');
ok(srcs.includes('STUDENT_TOP20'), 'تفکیک ۲۰٪ بالای کلاس اعمال شده است');
ok(result.top20Applied && result.totalResponses === responses.length, 'پاسخ‌های واردشده به محاسبه کامل است');
ok(
  result.breakdown.every(b => typeof b.score === 'number' && b.responseCount > 0),
  'هر ردیف breakdown میانگین و شمارش دارد',
);
ok(tri.computeTriangulatedScore({ responses: [], grades: [], weights: [], periodId: null }).finalScore == null, 'بدون داده، نمرهٔ نهایی null است');

// ── ۷) گزارش چندمنبعی در evaluation-staff-server ─────────────
console.log('گزارش چندمنبعی');
ok(serverSrc.includes('computeTriangulatedScore'), 'گزارش از هستهٔ مثلث‌سازی (A2) استفاده می‌کند');
ok(serverSrc.includes("available: true"), 'وضعیت triangulation در گزارش فعال گزارش می‌شود');
ok(serverSrc.includes('available: false'), 'مسیر blocked (غیرفعال) برای نبود هسته حفظ شده است');
ok(
  ['STUDENT', 'VICE_EDU', 'DEP_HEAD'].every(s => serverSrc.includes(`'${s}'`)),
  'هر سه منبع در گزارش لحاظ شده‌اند',
);
ok(serverSrc.includes("targetType, 'PROFESSOR'"), 'گزارش فقط فرم استاد را می‌خواند');
ok(serverSrc.includes('getEvaluationWindow'), 'پنجرهٔ زمانی از evaluation-window اعمال می‌شود');
ok(serverSrc.includes('uq_eval_staff_response') || serverSrc.includes('ALREADY_SUBMITTED'), 'ثبت تکراری همان پاسخ‌دهنده/منبع/دوره/ارائه مسدود است');

// ── ۸) bi-engine: لحاظ منابع غیردانشجویی + حفظ دادهٔ قدیمی ──
console.log('bi-engine');
const biSrc = fs.readFileSync(p('../src/lib/bi-engine.ts'), 'utf8');
const sites = biSrc.split('from evaluation_responses').length - 1;
const filters = biSrc.split(`r."source" is null or r."source" in ('STUDENT','VICE_EDU','DEP_HEAD')`).length - 1;
ok(sites > 0, `تعداد کوئری‌های evaluation_responses: ${sites}`);
ok(filters >= sites, 'هر کوئری evaluation_responses فیلتر منبع دارد (شامل منابع غیردانشجویی)');
ok(filters >= 6, 'دست‌کم ۶ کوئری گسترش یافته است');
ok(biSrc.includes(`r."source" is null`), 'رفتار دادهٔ قدیمی (source خالی) حفظ شده است');

console.log(`نتیجه: ${pass} موفق، ${fail} ناموفق`);
// خروج صریح: واردشدن به ماژول‌های سمت سرور (db/auth) ممکن است handle باز نگه دارد.
process.exit(fail > 0 ? 1 : 0);
