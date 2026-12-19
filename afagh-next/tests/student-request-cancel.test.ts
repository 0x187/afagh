/**
 * ════════════════════════════════════════════════════════════════════════
 *  گیت «لغو درخواست دانشجو فقط تا پیش از مختومه و فقط روی پروندهٔ خودش»
 *
 *  چرا این تست وجود دارد:
 *    لغو، وضعیت پرونده را به `CANCELLED` می‌برد؛ اگر گاردش فقط در UI باشد
 *    فراخوانی مستقیم اکشن (یا دکمهٔ قدیمی) می‌تواند پروندهٔ مختومه
 *    (`APPROVED`/`REJECTED`/…) را هم لغو کند یا پروندهٔ دیگری را.
 *
 *    قراردادها (همان‌ها که در خودِ اکشن پیاده شده‌اند) اینجا قفل می‌شوند:
 *      ۱) گارد وضعیت: فقط `SUBMITTED`/`IN_REVIEW`/`RETURNED` لغو‌پذیرند؛
 *      ۲) قفل مالکیت: کوئری با `studentId` دانشجوی جاری فیلتر شود؛
 *      ۳) ثبت لاگ مراحل با اقدام `CANCEL` (شرط NOT NULL بودن `stepId`)؛
 *      ۴) ثبت audit با اکشن `STUDENT_REQUEST_CANCELLED` داخل همان تراکنش؛
 *      ۵) برچسب فارسیِ `CANCEL` در ماژول مشترک برچسب‌ها.
 *    در کنار آن، اتصال UI به اکشن و تطابق فهرست وضعیت‌های مجاز با گارد
 *    سرور هم بررسی می‌شود تا دکمه روی پروندهٔ مختومه ظاهر نشود.
 * ════════════════════════════════════════════════════════════════════════
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STEP_ACTION_LABEL, stepActionLabel } from '../src/lib/workflow-labels.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (p: string[]) => readFileSync(path.join(HERE, '..', ...p), 'utf8');

const actionsSrc = read(['src', 'app', 'student', 'requests', 'actions.ts']);
const uiSrc = read(['src', 'app', 'student', 'requests', 'StudentRequestsClient.tsx']);

let pass = 0;
let fail = 0;
const ok = (c: boolean, m: string): void => {
  if (c) { pass++; console.log(`  ✓ ${m}`); }
  else { fail++; console.error(`  ✗ ${m}`); }
};

/** بدنهٔ تابع `cancelStudentRequestAction` در فایل اکشن */
function cancelActionBody(src: string): string {
  const start = src.indexOf('export async function cancelStudentRequestAction');
  if (start < 0) return '';
  const end = src.indexOf('\nexport async function', start + 10);
  return end < 0 ? src.slice(start) : src.slice(start, end);
}

const body = cancelActionBody(actionsSrc);
ok(body.length > 0, 'اکشن cancelStudentRequestAction وجود دارد');

console.log('\n▶ گارد وضعیت: فقط پروندهٔ در جریان لغو می‌شود');
{
  const m = body.match(/OPEN_STATUSES\s*=\s*\[([^\]]*)\]/);
  const list = (m?.[1] ?? '').split(',').map(s => s.replace(/['"\s]/g, '')).filter(Boolean);
  ok(m !== null, 'فهرست وضعیت‌های مجاز تعریف شده است');
  ok(list.includes('SUBMITTED') && list.includes('IN_REVIEW') && list.includes('RETURNED'),
    `وضعیت‌های در جریان پوشش داده می‌شوند (${list.join(', ') || '—'})`);
  ok(!list.includes('APPROVED') && !list.includes('REJECTED') && !list.includes('CANCELLED'),
    'وضعیت‌های مختومه در فهرست نیستند');
  ok(body.includes('req.status'), 'وضعیت پروندهٔ واکشی‌شده بررسی می‌شود');
  ok(body.includes('قابل لغو نیست'), 'پیام خطای فارسی برای پروندهٔ مختومه وجود دارد');
}

console.log('\n▶ قفل مالکیت: پروندهٔ دانشجوی دیگر قابل لغو نیست');
{
  const filters = body.match(/eq\(student_requests\.studentId,\s*me\.id\)/g) ?? [];
  ok(filters.length >= 2, `هم در SELECT و هم در UPDATE فیلتر مالکیت هست (${filters.length} مورد)`);
  ok(/requireRole\(\['STUDENT'\]\)/.test(body), 'اکشن با requireRole([' + "'STUDENT'" + ']) محافظت شده است');
  ok(!/where\(eq\(student_requests\.id,\s*requestId\)\)/.test(body.replace(/and\([^)]*\)/g, '')),
    'فیلتر فقط با شناسه نیست؛ با مالکیت هم همراه است');
}

console.log('\n▶ ثبت لاگ و audit');
ok(body.includes("action: 'CANCEL'"), "لاگ مراحل با اقدام 'CANCEL' ثبت می‌شود");
ok(STEP_ACTION_LABEL.CANCEL === 'لغو توسط دانشجو', 'برچسب فارسی CANCEL در workflow-labels هست');
ok(stepActionLabel('CANCEL') === 'لغو توسط دانشجو', 'stepActionLabel برای CANCEL فارسی برمی‌گرداند');
ok(body.includes('STUDENT_REQUEST_CANCELLED'), "audit با اکشن 'STUDENT_REQUEST_CANCELLED' ثبت می‌شود");
ok(body.includes('writeAuditEntry(tx,'), 'audit داخل همان تراکنش نوشته می‌شود');
ok(body.includes('await db.transaction'), 'تغییر وضعیت، لاگ و audit در یک تراکنش‌اند');

console.log('\n▶ شرط NOT NULL بودن stepId');
ok(body.includes('currentStepId'), 'از مرحلهٔ جاری پرونده استفاده می‌شود');
ok(body.includes('fallbackStep'), 'برای پروندهٔ بدون مرحلهٔ جاری، مرحلهٔ جایگزین محاسبه می‌شود');

console.log('\n▶ اتصال UI: دکمه فقط برای پروندهٔ در جریان');
{
  const m = uiSrc.match(/CANCELABLE_STATUSES\s*=\s*\[([^\]]*)\]/);
  const list = (m?.[1] ?? '').split(',').map(s => s.replace(/['"\s]/g, '')).filter(Boolean);
  ok(m !== null, 'فهرست CANCELABLE_STATUSES در UI هست');
  ok(list.includes('SUBMITTED') && list.includes('IN_REVIEW') && list.includes('RETURNED'),
    'فهرست UI با گارد سرور یکی است (سه وضعیت در جریان)');
  ok(!list.includes('APPROVED') && !list.includes('REJECTED'),
    'دکمه روی پروندهٔ تأیید/ردشده نمایش داده نمی‌شود');
  ok(uiSrc.includes('cancelStudentRequestAction('), 'UI به اکشن لغو وصل است');
  ok(uiSrc.includes('window.confirm('), 'پیش از لغو تأیید کاربر گرفته می‌شود');
  ok(uiSrc.includes('cancelError'), 'خطای لغو به کاربر نمایش داده می‌شود');
  ok(/statusFa\[req\.status\] \?\? req\.status/.test(uiSrc), 'وضعیت لغوشده برچسب فارسی دارد');
}

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
process.exit(fail === 0 ? 0 : 1);
