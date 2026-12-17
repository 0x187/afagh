/**
 * تست منطق خالص سیاست ثبت درخواست (P0-01/P0-02):
 * اعتبارسنجی ورودی ادمین، تبدیل ردیف، و استخراج واحد/طول پیام از فرم.
 */
import {
  DEFAULT_REQUEST_POLICY,
  extractMessageLength,
  extractRequestedUnits,
  rowToRequestPolicy,
  validateRequestPolicyInput,
} from '../src/lib/request-policy-core';

let failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failed += 1;
  console.log(`${ok ? '✅' : '❌'} ${name}${ok ? '' : ` — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`}`);
}

// ── validateRequestPolicyInput ──
const valid = validateRequestPolicyInput({
  windowStartAt: '2026-01-01T00:00:00.000Z',
  windowEndAt: '2026-02-01T00:00:00.000Z',
  maxCountPerTerm: 2,
  maxUnits: 24,
  firstTermFee: 0,
  maxSemesters: 8,
  smsMaxLength: 160,
  preventDuplicateOpen: true,
  prereqProcessCode: 'leave',
  isActive: true,
});
check('ورودی معتبر → ok', valid.ok, true);
check('کد پیش‌نیاز uppercase می‌شود', valid.value.prereqProcessCode, 'LEAVE');
check('preventDuplicateOpen → 1', valid.value.preventDuplicateOpen, 1);
check('isActive پیش‌فرض 1', valid.value.isActive, 1);
check('maxCountPerTerm عدد', valid.value.maxCountPerTerm, 2);

const badRange = validateRequestPolicyInput({
  windowStartAt: '2026-03-01T00:00:00.000Z',
  windowEndAt: '2026-02-01T00:00:00.000Z',
});
check('شروع بعد از پایان → خطا', badRange.ok, false);

const badNums = validateRequestPolicyInput({ maxCountPerTerm: 0, maxUnits: -3, firstTermFee: -1, smsMaxLength: 0 });
check('اعداد نامعتبر → خطا', badNums.ok, false);
check('تعداد خطاهای عددی', badNums.errors.length, 4);

const badCode = validateRequestPolicyInput({ prereqProcessCode: 'bad code!' });
check('کد پیش‌نیاز نامعتبر → خطا', badCode.ok, false);

const empty = validateRequestPolicyInput({});
check('ورودی خالی → ok با مقادیر null', empty.ok, true);
check('maxUnits خالی → null', empty.value.maxUnits, null);
check('preventDuplicateOpen خالی → 0', empty.value.preventDuplicateOpen, 0);

// ── rowToRequestPolicy ──
check('ردیف null → پیش‌فرض', rowToRequestPolicy(null), DEFAULT_REQUEST_POLICY);
const mapped = rowToRequestPolicy({
  windowStartAt: new Date('2026-01-01T00:00:00.000Z'),
  windowEndAt: null,
  maxCountPerTerm: 3,
  maxUnits: 20,
  firstTermFee: 500000,
  maxSemesters: 10,
  smsMaxLength: 120,
  preventDuplicateOpen: 1,
  prereqProcessCode: 'thesis',
  isActive: 0,
});
check('نگاشت preventDuplicateOpen', mapped.preventDuplicateOpen, true);
check('نگاشت isActive=0', mapped.isActive, false);
check('نگاشت prereq uppercase', mapped.prereqProcessCode, 'THESIS');
check('نگاشت windowStartAt ISO', mapped.windowStartAt, '2026-01-01T00:00:00.000Z');

// ── extractRequestedUnits ──
check('units انگلیسی', extractRequestedUnits({ units: '12' }), 12);
check('units ارقام فارسی', extractRequestedUnits({ units: '۱۲' }), 12);
check('requestedUnits عدد', extractRequestedUnits({ requestedUnits: 18 }), 18);
check('sourceUnits', extractRequestedUnits({ sourceUnits: '3' }), 3);
check('بدون فیلد واحد → null', extractRequestedUnits({ note: 'سلام' }), null);
check('مقدار غیرعددی → null', extractRequestedUnits({ units: 'abc' }), null);
check('formData null → null', extractRequestedUnits(null), null);

// ── extractMessageLength ──
check('طول message', extractMessageLength({ message: '  سلام دنیا  ' }), 9);
check('اولویت requestText', extractMessageLength({ requestText: 'abcdef', message: 'x' }), 6);
check('فیلد خالی نادیده گرفته می‌شود', extractMessageLength({ message: '   ', note: '12345' }), 5);
check('بدون متن → null', extractMessageLength({ units: '12' }), null);
check('formData null → null', extractMessageLength(undefined), null);

if (failed > 0) {
  console.error(`\n${failed} تست شکست خورد.`);
  process.exit(1);
}
console.log('\nهمهٔ تست‌های request-policy سبز شد.');
