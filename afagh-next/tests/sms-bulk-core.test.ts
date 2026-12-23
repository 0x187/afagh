import {
  SMS_BULK_ACTION,
  SMS_BULK_PENDING_STATUS,
  SMS_BULK_QUEUED_ACTION,
  SMS_BULK_TEMPLATES,
  buildSmsBulkTemplateVars,
  getSmsBulkTemplate,
  normalizeSmsBulkAttemptStatus,
  summarizeSmsBulkAttempts,
  type SmsBulkAttemptStatus,
} from '../src/lib/sms-bulk-core';

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}`); }
}
function eq(name: string, a: unknown, b: unknown) {
  const same = JSON.stringify(a) === JSON.stringify(b);
  if (same) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}\n    expected=${JSON.stringify(b)}\n    actual=${JSON.stringify(a)}`); }
}

console.log('sms-bulk-core');

// ── قالب‌های مجاز ──
eq('سه قالب مجاز تعریف شده', SMS_BULK_TEMPLATES.length, 3);
ok('شناسهٔ قالب‌ها یکتاست', new Set(SMS_BULK_TEMPLATES.map((t) => t.id)).size === SMS_BULK_TEMPLATES.length);
ok('همهٔ قالب‌ها جای‌گاه دانشگاه دارند', SMS_BULK_TEMPLATES.every((t) => t.template.includes('{{university}}')));
ok('قالب نامعتبر رد می‌شود', getSmsBulkTemplate(999) === null);
ok('قالب متنی نامعتبر رد می‌شود', getSmsBulkTemplate('abc') === null);
eq('قالب ۲ درست بازیابی می‌شود', getSmsBulkTemplate('2')?.code, 'REGISTRATION_NOTICE');

// ── متغیرهای قالب ──
eq('عنوان دانشگاه در متغیرها', buildSmsBulkTemplateVars({ universityTitle: 'دانشگاه آفاق' }).university, 'دانشگاه آفاق');
eq('عنوان خالی → پیش‌فرض', buildSmsBulkTemplateVars({ universityTitle: '   ' }).university, 'دانشگاه');
eq('بدون عنوان → پیش‌فرض', buildSmsBulkTemplateVars({}).university, 'دانشگاه');

// ── وضعیت صف و ممیزی ──
eq('وضعیت صف PENDING است', SMS_BULK_PENDING_STATUS, 'PENDING');
ok('ممیزی صف از ممیزی ارسال جداست', String(SMS_BULK_QUEUED_ACTION) !== String(SMS_BULK_ACTION));

// ── نگاشت وضعیت ارائه‌دهنده ──
eq('SENT حفظ می‌شود', normalizeSmsBulkAttemptStatus('SENT'), 'SENT');
eq('skipped با حروف کوچک → SKIPPED', normalizeSmsBulkAttemptStatus('skipped'), 'SKIPPED');
eq('FAILED حفظ می‌شود', normalizeSmsBulkAttemptStatus('FAILED'), 'FAILED');
eq('مقدار ناشناخته → FAILED', normalizeSmsBulkAttemptStatus('PENDING'), 'FAILED');
eq('null → FAILED', normalizeSmsBulkAttemptStatus(null), 'FAILED');

// ── جمع‌بندی دسته ──
const sum = (statuses: SmsBulkAttemptStatus[]) => summarizeSmsBulkAttempts(statuses);
eq('دستهٔ خالی شکست است', sum([]), { total: 0, sent: 0, failed: 0, skipped: 0, status: 'FAILED' });
eq('همه ارسال‌شده', sum(['SENT', 'SENT']), { total: 2, sent: 2, failed: 0, skipped: 0, status: 'SENT' });
eq('بخشی ارسال‌شده', sum(['SENT', 'FAILED']), { total: 2, sent: 1, failed: 1, skipped: 0, status: 'PARTIAL' });
eq('ارسال‌شده + ردشده هم PARTIAL است', sum(['SENT', 'SKIPPED']), { total: 2, sent: 1, failed: 0, skipped: 1, status: 'PARTIAL' });
eq('همه ردشده', sum(['SKIPPED', 'SKIPPED']), { total: 2, sent: 0, failed: 0, skipped: 2, status: 'SKIPPED' });
eq('همه ناموفق', sum(['FAILED', 'FAILED']), { total: 2, sent: 0, failed: 2, skipped: 0, status: 'FAILED' });
eq('ترکیب ناموفق و ردشده شکست است', sum(['FAILED', 'SKIPPED']), { total: 2, sent: 0, failed: 1, skipped: 1, status: 'FAILED' });

console.log(`\nsms-bulk-core: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exitCode = 1;
