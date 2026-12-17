/**
 * تست منطق خالص صفحهٔ «سطح دسترسی/قواعد فعال دانشجو» (P0-03).
 */
import { evaluateRequestAccess } from '../src/lib/student-access';
import type { RequestPolicy } from '../src/lib/request-policy-core';

let failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failed += 1;
  console.log(`${ok ? '✅' : '❌'} ${name}${ok ? '' : ` — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`}`);
}

const basePolicy: RequestPolicy = {
  windowStartAt: null,
  windowEndAt: null,
  maxCountPerTerm: null,
  maxUnits: null,
  firstTermFee: null,
  maxSemesters: null,
  smsMaxLength: null,
  preventDuplicateOpen: false,
  prereqProcessCode: null,
  isActive: true,
};

const now = new Date('2026-06-15T12:00:00.000Z');

// بدون policy یا policy غیرفعال → مجاز با پیام پیش‌فرض
const noPolicy = evaluateRequestAccess({ policy: null, currentTermNo: 3, currentTermCount: 0, hasOpenRequest: false, now });
check('بدون policy → مجاز', noPolicy.allowed, true);
check('بدون policy → یک قاعده info', noPolicy.rules.length, 1);
check('بدون policy → وضعیت info', noPolicy.rules[0]?.status, 'info');

const inactive = evaluateRequestAccess({ policy: { ...basePolicy, isActive: false, maxUnits: 5 }, currentTermNo: 3, currentTermCount: 0, hasOpenRequest: false, now });
check('policy غیرفعال → مجاز', inactive.allowed, true);

// بازهٔ زمانی: قبل از شروع
const beforeWindow = evaluateRequestAccess({
  policy: { ...basePolicy, windowStartAt: '2026-07-01T00:00:00.000Z' },
  currentTermNo: 2, currentTermCount: 0, hasOpenRequest: false, now,
});
check('قبل از بازه → مسدود', beforeWindow.allowed, false);
check('قاعدهٔ پنجره blocked', beforeWindow.rules.find(r => r.key === 'window')?.status, 'blocked');

// بازهٔ زمانی: بعد از پایان
const afterWindow = evaluateRequestAccess({
  policy: { ...basePolicy, windowEndAt: '2026-06-01T00:00:00.000Z' },
  currentTermNo: 2, currentTermCount: 0, hasOpenRequest: false, now,
});
check('بعد از بازه → مسدود', afterWindow.allowed, false);

// درون بازه
const inWindow = evaluateRequestAccess({
  policy: { ...basePolicy, windowStartAt: '2026-06-01T00:00:00.000Z', windowEndAt: '2026-07-01T00:00:00.000Z' },
  currentTermNo: 2, currentTermCount: 0, hasOpenRequest: false, now,
});
check('درون بازه → مجاز', inWindow.allowed, true);
check('قاعدهٔ پنجره ok', inWindow.rules.find(r => r.key === 'window')?.status, 'ok');

// سقف نیمسال
const overSemester = evaluateRequestAccess({
  policy: { ...basePolicy, maxSemesters: 8 },
  currentTermNo: 9, currentTermCount: 0, hasOpenRequest: false, now,
});
check('عبور از سقف نیمسال → مسدود', overSemester.allowed, false);

const underSemester = evaluateRequestAccess({
  policy: { ...basePolicy, maxSemesters: 8 },
  currentTermNo: 8, currentTermCount: 0, hasOpenRequest: false, now,
});
check('در سقف نیمسال → مجاز', underSemester.allowed, true);

// سقف تعداد در ترم
const countFull = evaluateRequestAccess({
  policy: { ...basePolicy, maxCountPerTerm: 2 },
  currentTermNo: 2, currentTermCount: 2, hasOpenRequest: false, now,
});
check('تکمیل سقف تعداد → مسدود', countFull.allowed, false);

const countNotFull = evaluateRequestAccess({
  policy: { ...basePolicy, maxCountPerTerm: 2 },
  currentTermNo: 2, currentTermCount: 1, hasOpenRequest: false, now,
});
check('زیر سقف تعداد → مجاز', countNotFull.allowed, true);

// درخواست باز تکراری
const dupBlocked = evaluateRequestAccess({
  policy: { ...basePolicy, preventDuplicateOpen: true },
  currentTermNo: 2, currentTermCount: 1, hasOpenRequest: true, now,
});
check('درخواست باز تکراری → مسدود', dupBlocked.allowed, false);

const dupAllowed = evaluateRequestAccess({
  policy: { ...basePolicy, preventDuplicateOpen: true },
  currentTermNo: 2, currentTermCount: 1, hasOpenRequest: false, now,
});
check('بدون درخواست باز → مجاز', dupAllowed.allowed, true);

// پیش‌نیاز
const prereqMissing = evaluateRequestAccess({
  policy: { ...basePolicy, prereqProcessCode: 'LEAVE' },
  currentTermNo: 2, currentTermCount: 0, hasOpenRequest: false,
  prereqTitle: 'مرخصی تحصیلی', prereqApproved: false, now,
});
check('پیش‌نیاز تأییدنشده → مسدود', prereqMissing.allowed, false);
check('پیام پیش‌نیاز عنوان را دارد', (prereqMissing.rules.find(r => r.key === 'prereq')?.reason || '').includes('مرخصی تحصیلی'), true);

const prereqOk = evaluateRequestAccess({
  policy: { ...basePolicy, prereqProcessCode: 'LEAVE' },
  currentTermNo: 2, currentTermCount: 0, hasOpenRequest: false,
  prereqTitle: 'مرخصی تحصیلی', prereqApproved: true, now,
});
check('پیش‌نیاز تأییدشده → مجاز', prereqOk.allowed, true);

// قواعد اطلاعی (واحد/پیامک/هزینه)
const infoRules = evaluateRequestAccess({
  policy: { ...basePolicy, maxUnits: 6, smsMaxLength: 100, firstTermFee: 500000 },
  currentTermNo: 1, currentTermCount: 0, hasOpenRequest: false, now,
});
check('قواعد اطلاعی → مسدودکننده نیستند', infoRules.allowed, true);
check('قاعدهٔ واحد info', infoRules.rules.find(r => r.key === 'maxUnits')?.status, 'info');
check('قاعدهٔ پیامک info', infoRules.rules.find(r => r.key === 'smsMaxLength')?.status, 'info');
check('قاعدهٔ هزینه info', infoRules.rules.find(r => r.key === 'firstTermFee')?.status, 'info');

// چند قاعدهٔ مسدودکننده هم‌زمان
const multi = evaluateRequestAccess({
  policy: { ...basePolicy, maxSemesters: 4, preventDuplicateOpen: true },
  currentTermNo: 6, currentTermCount: 0, hasOpenRequest: true, now,
});
check('چند مسدودکننده → مسدود', multi.allowed, false);
check('تعداد blocked = 2', multi.rules.filter(r => r.status === 'blocked').length, 2);

if (failed > 0) {
  console.error(`\n${failed} تست شکست خورد.`);
  process.exit(1);
}
console.log('\nهمهٔ تست‌های student-access سبز شد.');
