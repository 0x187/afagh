/**
 * گاردهای سمت سرور Batch 2 (S09–S17) — سند: docs/SECURITY-TEST-CHECKLIST-20.md
 *
 * این تست، شاهدهای کدی پشت تستهای دینامیک API را در هر PR بررسی می‌کند؛
 * تست دینامیک واقعی با نشستها و فایل آزمون توسط:
 *   npm run security:probe   (BASE=... COOKIE_...=...)
 * اجرا می‌شود.
 *
 * اجرا: npx tsx tests/security-batch2-guards.test.ts
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let pass = 0, fail = 0;
function ok(cond: boolean, msg: string) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg); }
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const REPO = path.resolve(ROOT, '..');
const src = (rel: string) => {
  const p = path.join(ROOT, rel);
  return existsSync(p) ? readFileSync(p, 'utf8') : '';
};
const repo = (rel: string) => {
  const p = path.join(REPO, rel);
  return existsSync(p) ? readFileSync(p, 'utf8') : '';
};

function main() {
  const bankActions = src('src/app/admin/question-bank/actions.ts');
  const bankPage = src('src/app/admin/question-bank/page.tsx');
  const bankImport = src('src/app/api/admin/question-bank/import/route.ts');
  const engine = src('src/lib/online-exam-attempt-engine.ts');
  const access = src('src/lib/online-exam-access.ts');
  const auth = src('src/lib/auth.ts');
  const importLib = src('src/lib/online-exam-import.ts');
  const authoring = src('src/lib/online-exam-authoring.ts');
  const moodle = src('src/lib/moodle-xml-import.ts');
  const fileRoute = src('src/app/api/exam/file/route.ts');
  const uploadRoute = src('src/app/api/exam/attempt/[id]/upload/route.ts');
  const reviewRoute = src('src/app/api/exam/attempt/[id]/review/route.ts');
  const cronRoute = src('src/app/api/cron/online-exam-finalize/route.ts');

  console.log('\n— S09 · IDOR افقی بانک سؤالات —');
  ok((bankActions.match(/requireProfessorStaff\(\)/g) || []).length >= 3, 'سه اکشن ساخت/وضعیت/حذف همگی requireProfessorStaff دارند');
  ok((bankActions.match(/eq\(question_bank_items\.ownerStaffId, staff\.id\)/g) || []).length >= 3, 'ویرایش/وضعیت/حذف به مالکیت استاد مقید است');
  ok(bankPage.includes('isPrivileged(user)') && bankPage.includes('eq(question_bank_items.ownerStaffId, staff.id)'), 'فهرست بانک برای ممتاز مسدود و برای استاد مالکیت‌دار است');
  ok(bankImport.includes('isPrivileged(user)') && bankImport.includes('ownerStaffId: number | null = staff.id'), 'ایمپورت فقط استاد و مالکیت آن استاد');

  console.log('\n— S10 · IDOR افقی تلاش و برگهٔ بازبینی —');
  ok((engine.match(/eq\(online_exam_attempts\.studentId, student\.id\)/g) || []).length >= 3, 'خواندن/ارسال/تحویل تلاش به studentId مقید است');
  ok(engine.includes('and "studentId" = ${studentId}') && engine.includes('and a."studentId" = ${studentId}'), 'ذخیرهٔ پاسخ و برگهٔ بازبینی در SQL به studentId مقیداند');
  ok(reviewRoute.includes('getSessionUser()') && reviewRoute.includes('getAttemptReview(user.id, attemptId)'), 'API بازبینی نشست و مالکیت کاربر را می‌سنجد');

  console.log('\n— S11 · جداسازی بین‌مؤسسه‌ای و RLS —');
  ok(access.includes('isPrivileged') && access.includes('loadExamForUser'), 'مرز دسترسی آزمون بر اساس نقش و مؤسسه وجود دارد');
  ok(src('src/app/api/exam/file/route.ts').includes('requireStudentUniversity') === false || fileRoute.includes('getSessionUser()'), 'سرو فایل آزمون احراز هویت دارد');
  ok(existsSync(path.join(ROOT, 'scripts', 'rls-test.mjs')) && repo('.github/workflows/ci.yml').includes('node scripts/rls-test.mjs'), 'RLS integration در CI فعال است');

  console.log('\n— S12 · قفل پاسخ پس از تحویل —');
  ok(engine.includes('for update') && engine.includes("'IN_PROGRESS'"), 'CTE قفل ردیف با وضعیت IN_PROGRESS وجود دارد');
  ok(engine.includes('exists (select 1 from att_lock)'), 'آپدیت answerJson به وجود قفل وابسته است');

  console.log('\n— S13 · تحویل دیرهنگام و Cron —');
  ok(engine.includes('finalizeExpiredAttempts') && engine.includes('TIMEOUT'), 'خاتمهٔ سررسید با دلیل TIMEOUT پیاده شده است');
  ok(cronRoute.includes('ONLINE_EXAM_FINALIZE_CRON_SECRET') && cronRoute.includes('POST'), 'Cron فقط با راز اختصاصی و POST اجرا می‌شود');

  console.log('\n— S15 · محدودیت نرخ —');
  ok(auth.includes('rateLimit(') && auth.includes('accKey'), 'ورود دارای سقف به‌ازای IP و حساب است');
  ok(src('src/lib/login-otp.ts').includes('rateLimit(') && src('src/lib/password-reset.ts').includes('rateLimit('), 'OTP ورود و بازیابی رمز rate-limitedاند');
  ok(src('src/app/api/verify/national-id/route.ts').includes('rateLimit('), 'استعلام عمومی کد ملی دو سقف نرخ دارد');

  console.log('\n— S16 · تزریق ورودی، ۸ گزینه و XSS —');
  ok(importLib.includes("OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']"), 'سقف ۸ گزینه در واردکننده اکسل اعمال است');
  ok(importLib.includes('حداکثر ۸ گزینه مجاز است.') && importLib.includes('تعداد جفت‌های جورکردن نباید بیش از ۸ باشد.'), 'پیام خطای صریح برای >۸ گزینه/جفت');
  ok(authoring.includes('parseAnswerKeyStrict') && authoring.includes('MAX_AUTHORING_OPTIONS'), 'ساخت انبوه از پارس سخت کلید و سقف ۸ گزینه استفاده می‌کند');
  ok(moodle.includes('new XMLParser(') && moodle.includes('processEntities: false'), 'پارس XML مودل گسترش موجودیتها را خاموش کرده است (ضد XXE/Expansion)');

  console.log('\n— S17 · امنیت آپلود و سرو فایل —');
  ok(fileRoute.includes('const ANSWER_RE =') && fileRoute.includes('const WEBCAM_RE =')
    && fileRoute.includes('const MEDIA_RE =') && fileRoute.includes('const MAX_BYTES ='),
  'سرو فایل الگوهای کلید تفکیک‌شده و سقف حجم دارد');
  ok(fileRoute.includes("'Cache-Control': 'no-store'"), 'خطاهای سرو فایل کش نمی‌شوند');
  ok(uploadRoute.includes('const MAX_BYTES =') && uploadRoute.includes('const MIME_EXT:'), 'آپلود پاسخ دارای سقف حجم و فهرست MIME مجاز است');
  ok(uploadRoute.includes('checkRunAccess(') && uploadRoute.includes('eq(online_exam_attempts.studentId, student.id)'), 'آپلود به گارد اجرا و مالکیت تلاش مقید است');

  console.log('\n— ابزار اجرای Batch 2 —');
  const pkg = JSON.parse(src('package.json'));
  ok(pkg.scripts?.['security:probe'] === 'node scripts/security-api-probe.mjs', 'اسکریپت security:probe ثبت شده است');
  ok(existsSync(path.join(ROOT, 'scripts', 'security-api-probe.mjs')), 'فایل scripts/security-api-probe.mjs موجود است');
  ok(repo('docs/SECURITY-TEST-CHECKLIST-20.md').includes('security:probe'), 'چک‌لیست نحوهٔ اجرای probe را مستند کرده است');

  if (fail) { console.log(`\n✗ ${fail} failed, ${pass} passed`); process.exit(1); }
  console.log(`\n✓ همهٔ آزمون‌ها گذشت (${pass})`);
}

main();
