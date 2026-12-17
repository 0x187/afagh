/**
 * تست هستهٔ خالص «فرم‌های چاپی ثبت‌نام / تعهد / تأییدیه» (P2-02).
 *
 * تأکید ویژه: نسخهٔ UNOFFICIAL هرگز نباید مقادیر کامل کد ملی، موبایل، نشانی،
 * پست الکترونیکی، کد پستی یا شمارهٔ شناسنامه را در خروجی چاپی قرار دهد.
 * تمام داده‌های این فایل جعلی و آشکاراً غیرواقعی هستند.
 */
import assert from 'node:assert/strict';
import { maskBirthCert, maskMobile, maskNationalCode } from '../src/lib/pii-mask';
import {
  PRINT_COPY_KINDS,
  PRINT_FORM_KIND_META,
  PRINT_FORM_KINDS,
  PRINT_FORM_SENSITIVE_KEYS,
  PRINT_FORM_VERSION,
  buildPrintFormAuditDetails,
  buildPrintFormMeta,
  buildPrintFormRows,
  getPrintFormClauses,
  getPrintFormSignatureLabels,
  isPrintCopyKind,
  isPrintFormKind,
  isPrintFormSensitiveKey,
  maskPrintFormAddress,
  maskPrintFormSensitiveValue,
  normalizePrintCopyKind,
  printFormCopyLabel,
  printFormDisplayValue,
  printFormFields,
  printFormStudentFullName,
  safePrintFormFilename,
  validatePrintFormInput,
  type PrintCopyKind,
  type PrintFormKind,
  type PrintFormStudentInput,
} from '../src/lib/print-forms-core';

let passed = 0;
let failed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✗ ${name}\n    ${err instanceof Error ? err.message : String(err)}`);
  }
}
const deep = (name: string, actual: unknown, expected: unknown) =>
  assert.deepStrictEqual(actual, expected, name);

console.log('print-forms-core');

const mkStudent = (over: Partial<PrintFormStudentInput> = {}): PrintFormStudentInput => ({
  fullName: 'علی احمدی',
  studentCode: '981234',
  major: 'مهندسی کامپیوتر',
  nationalCode: '0000000001',
  ...over,
});

// مقادیر هویتی جعلی و کاملاً مشخص — برای بررسی ماسک شدن.
const PII = {
  nationalCode: '0000000001',
  mobile: '09130000001',
  birthCertNo: '22446688',
  birthCertSeries: 'ZZ99',
  address: 'نشانی محرمانه تست',
  email: 'pii.secret@example.test',
  postalCode: '9998887777',
};
const piiStudent = mkStudent({ ...PII });

// ── ۱. ثابت‌ها، محافظان نوع و نرمالسازی ──────────────────────────────────
test('PRINT_FORM_KINDS سه نوع فرم را شامل است', () => {
  deep('kinds', [...PRINT_FORM_KINDS], ['REGISTRATION', 'COMMITMENT', 'CONFIRMATION']);
});
test('PRINT_COPY_KINDS دو نسخه را شامل است', () => {
  deep('copies', [...PRINT_COPY_KINDS], ['OFFICIAL', 'UNOFFICIAL']);
});
test('isPrintFormKind فقط سه نوع معتبر را میپذیرد', () => {
  for (const k of PRINT_FORM_KINDS) assert.equal(isPrintFormKind(k), true, String(k));
  for (const bad of ['BAD', '', 'registration', null, undefined, 123, {}]) {
    assert.equal(isPrintFormKind(bad), false, String(bad));
  }
});
test('isPrintCopyKind فقط دو نسخه را میپذیرد', () => {
  for (const c of PRINT_COPY_KINDS) assert.equal(isPrintCopyKind(c), true, String(c));
  for (const bad of ['BAD', '', 'official', null, undefined, 0, []]) {
    assert.equal(isPrintCopyKind(bad), false, String(bad));
  }
});
test('normalizePrintCopyKind پیشفرض OFFICIAL است', () => {
  assert.equal(normalizePrintCopyKind('UNOFFICIAL'), 'UNOFFICIAL');
  for (const bad of ['OFFICIAL', '', null, undefined, 'garbage', 7]) {
    assert.equal(normalizePrintCopyKind(bad), 'OFFICIAL', String(bad));
  }
});
test('printFormCopyLabel متفاوت برای دو نسخه', () => {
  assert.match(printFormCopyLabel('UNOFFICIAL'), /غیررسمی/);
  assert.equal(printFormCopyLabel('OFFICIAL'), 'نسخهٔ رسمی');
});

// ── ۲. validatePrintFormInput ────────────────────────────────────────────
test('اعتبارسنجی مسیر رسمی (OFFICIAL) موفق', () => {
  const v = validatePrintFormInput({ kind: 'REGISTRATION', copy: 'OFFICIAL', student: mkStudent() });
  deep('ok', v.ok, true);
  deep('errors', v.errors, []);
  deep('kind/copy', [v.kind, v.copy], ['REGISTRATION', 'OFFICIAL']);
});
test('اعتبارسنجی مسیر غیررسمی (UNOFFICIAL) بدون کد ملی موفق', () => {
  const v = validatePrintFormInput({
    kind: 'COMMITMENT', copy: 'UNOFFICIAL', student: mkStudent({ nationalCode: null }),
  });
  deep('ok', v.ok, true);
  deep('errors', v.errors, []);
  deep('copy', v.copy, 'UNOFFICIAL');
});
test('کپی خالی/نامعلوم پیشفرض OFFICIAL میشود', () => {
  for (const copy of [undefined, null, '']) {
    const v = validatePrintFormInput({ kind: 'REGISTRATION', copy, student: mkStudent() });
    assert.equal(v.copy, 'OFFICIAL', String(copy));
    assert.equal(v.ok, true, String(copy));
  }
});
test('نوع فرم نامعتبر رد میشود', () => {
  const v = validatePrintFormInput({ kind: 'BAD', copy: 'OFFICIAL', student: mkStudent() });
  deep('kind', v.kind, null);
  assert.equal(v.ok, false);
  assert.ok(v.errors.includes('نوع فرم نامعتبر است.'));
});
test('نوع کپی نامعتبر رد میشود', () => {
  const v = validatePrintFormInput({ kind: 'REGISTRATION', copy: 'WEIRD', student: mkStudent() });
  deep('copy', v.copy, null);
  assert.equal(v.ok, false);
  assert.ok(v.errors.includes('نوع نسخهٔ کپی نامعتبر است.'));
});
test('دانشجوی انتخابنشده رد میشود', () => {
  const v = validatePrintFormInput({ kind: 'REGISTRATION', copy: 'OFFICIAL', student: null });
  deep('errors', v.errors, ['دانشجو انتخاب نشده است.']);
  assert.equal(v.ok, false);
});
test('فیلدهای الزامی نام/شماره دانشجویی/رشته رد میشوند', () => {
  const v = validatePrintFormInput({ kind: 'REGISTRATION', copy: 'UNOFFICIAL', student: {} });
  deep('errors', v.errors, [
    'نام و نام خانوادگی دانشجو الزامی است.',
    'شمارهٔ دانشجویی الزامی است.',
    'رشتهٔ تحصیلی الزامی است.',
  ]);
});
test('کد ملی فقط برای نسخهٔ رسمی الزامی است', () => {
  const noNc = mkStudent({ nationalCode: '' });
  const off = validatePrintFormInput({ kind: 'REGISTRATION', copy: 'OFFICIAL', student: noNc });
  const un = validatePrintFormInput({ kind: 'REGISTRATION', copy: 'UNOFFICIAL', student: noNc });
  assert.ok(off.errors.includes('کد ملی برای نسخهٔ رسمی الزامی است.'));
  assert.equal(off.ok, false);
  assert.equal(un.errors.some((e) => e.includes('کد ملی')), false);
  assert.equal(un.ok, true);
});
test('همهٔ پیام‌های خطا در حالت نامعتبر کامل حاضرند', () => {
  const v = validatePrintFormInput({ kind: 'BAD', copy: 'BAD', student: null });
  for (const msg of ['نوع فرم نامعتبر است.', 'نوع نسخهٔ کپی نامعتبر است.', 'دانشجو انتخاب نشده است.']) {
    assert.ok(v.errors.includes(msg), msg);
  }
  deep('ok', v.ok, false);
});

// ── ۳. تعریف فیلدها و کلیدهای حساس ──────────────────────────────────────
test('فیلدهای REGISTRATION شامل تمام فیلدهای هویتی است', () => {
  const keys = printFormFields('REGISTRATION').map((f) => f.key);
  deep('keys', keys, [
    'fullName', 'fatherName', 'nationalCode', 'birthCertNo', 'birthCertSeries',
    'mobile', 'email', 'address', 'postalCode', 'studentCode', 'major', 'degree', 'entryYear',
  ]);
});
test('فیلدهای COMMITMENT و CONFIRMATION طبق قراردادند', () => {
  deep('commitment', printFormFields('COMMITMENT').map((f) => f.key), [
    'fullName', 'nationalCode', 'mobile', 'address', 'studentCode',
    'major', 'degree', 'termTitle', 'statusTitle',
  ]);
  deep('confirmation', printFormFields('CONFIRMATION').map((f) => f.key), [
    'fullName', 'nationalCode', 'studentCode', 'major', 'degree', 'entryYear', 'termTitle', 'statusTitle',
  ]);
});
test('فیلدهای الزامی fullName/studentCode/major مشخص شدهاند', () => {
  for (const kind of PRINT_FORM_KINDS) {
    for (const f of printFormFields(kind)) {
      const required = ['fullName', 'studentCode', 'major'].includes(f.key);
      assert.equal(f.required, required, `${kind}:${f.key}`);
    }
  }
});
test('PRINT_FORM_SENSITIVE_KEYS دقیقاً هفت کلید حساس است', () => {
  deep('sensitive keys', [...PRINT_FORM_SENSITIVE_KEYS], [
    'nationalCode', 'birthCertNo', 'birthCertSeries', 'mobile', 'email', 'address', 'postalCode',
  ]);
});
test('isPrintFormSensitiveKey تشخیص کلید حساس', () => {
  for (const k of PRINT_FORM_SENSITIVE_KEYS) assert.equal(isPrintFormSensitiveKey(k), true, k);
  for (const k of ['fullName', 'studentCode', 'major', 'degree', 'unknown', '']) {
    assert.equal(isPrintFormSensitiveKey(k), false, k);
  }
});
test('همهٔ فیلدهای حساس در تعریف فیلدها sensitive=true دارند', () => {
  for (const kind of PRINT_FORM_KINDS) {
    for (const f of printFormFields(kind)) {
      assert.equal(f.sensitive, isPrintFormSensitiveKey(f.key), `${kind}:${f.key}`);
    }
  }
});

// ── ۴. ماسک — بحرانی ────────────────────────────────────────────────────
test('UNOFFICIAL: هیچ مقدار کامل هویتی در ردیفها وجود ندارد', () => {
  const rows = buildPrintFormRows({ kind: 'REGISTRATION', copy: 'UNOFFICIAL', student: piiStudent });
  const json = JSON.stringify(rows);
  for (const value of Object.values(PII)) {
    assert.equal(json.includes(value), false, `نباید "${value}" چاپ شود`);
  }
});
test('UNOFFICIAL: مقادیر ماسکشدهٔ مورد انتظار حاضرند', () => {
  const rows = buildPrintFormRows({ kind: 'REGISTRATION', copy: 'UNOFFICIAL', student: piiStudent });
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  deep('nationalCode', byKey.nationalCode, maskNationalCode(PII.nationalCode));
  deep('mobile', byKey.mobile, maskMobile(PII.mobile));
  deep('birthCertNo', byKey.birthCertNo, maskBirthCert(PII.birthCertNo));
  deep('birthCertSeries', byKey.birthCertSeries, maskBirthCert(PII.birthCertSeries));
  deep('address', byKey.address, '********');
  deep('email', byKey.email, '********');
  deep('postalCode', byKey.postalCode, maskNationalCode(PII.postalCode));
  assert.notEqual(byKey.nationalCode, PII.nationalCode);
  assert.notEqual(byKey.mobile, PII.mobile);
});
test('UNOFFICIAL: پرچم sensitive و تعداد ردیفها حفظ میشود', () => {
  const fields = printFormFields('REGISTRATION');
  const rows = buildPrintFormRows({ kind: 'REGISTRATION', copy: 'UNOFFICIAL', student: piiStudent });
  deep('count', rows.length, fields.length);
  for (const r of rows) assert.equal(r.sensitive, isPrintFormSensitiveKey(r.key), r.key);
});
test('OFFICIAL: مقادیر کامل هویتی چاپ میشوند', () => {
  const rows = buildPrintFormRows({ kind: 'REGISTRATION', copy: 'OFFICIAL', student: piiStudent });
  const json = JSON.stringify(rows);
  for (const value of Object.values(PII)) assert.equal(json.includes(value), true, value);
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  deep('nationalCode', byKey.nationalCode, PII.nationalCode);
  deep('address', byKey.address, PII.address);
});
test('ماسک در تمام انواع فرم اعمال میشود', () => {
  for (const kind of PRINT_FORM_KINDS) {
    const json = JSON.stringify(buildPrintFormRows({ kind, copy: 'UNOFFICIAL', student: piiStudent }));
    assert.equal(json.includes(PII.nationalCode), false, `${kind}: nationalCode`);
    assert.equal(json.includes(PII.mobile), false, `${kind}: mobile`);
    assert.equal(json.includes(PII.address), false, `${kind}: address`);
  }
});
test('printFormDisplayValue: ماسک در UNOFFICIAL و کامل در OFFICIAL', () => {
  deep('unofficial nc', printFormDisplayValue('nationalCode', PII.nationalCode, 'UNOFFICIAL'),
    maskNationalCode(PII.nationalCode));
  deep('official nc', printFormDisplayValue('nationalCode', PII.nationalCode, 'OFFICIAL'), PII.nationalCode);
  deep('غیرحساس دستنخورده', printFormDisplayValue('major', 'مهندسی', 'UNOFFICIAL'), 'مهندسی');
  deep('خالی', printFormDisplayValue('mobile', '', 'OFFICIAL'), '—');
});
test('COMMITMENT: فیلد ایمیل/شناسنامه وجود ندارد و ماسک اعمال است', () => {
  const rows = buildPrintFormRows({ kind: 'COMMITMENT', copy: 'UNOFFICIAL', student: piiStudent });
  const keys = rows.map((r) => r.key);
  assert.equal(keys.includes('email'), false);
  assert.equal(keys.includes('birthCertNo'), false);
  const json = JSON.stringify(rows);
  assert.equal(json.includes(PII.mobile), false);
  assert.equal(json.includes(PII.postalCode), false);
});
test('maskPrintFormAddress و maskPrintFormSensitiveValue', () => {
  deep('address mask', maskPrintFormAddress('هر متنی'), '********');
  deep('empty address', maskPrintFormAddress(''), '');
  deep('sensitive fallback', maskPrintFormSensitiveValue('email', PII.email), '********');
  deep('sensitive nc', maskPrintFormSensitiveValue('nationalCode', PII.nationalCode),
    maskNationalCode(PII.nationalCode));
});

// ── ۵. نام دانشجو و نرمالسازی متن ──────────────────────────────────────
test('printFormStudentFullName: ورودی خالی', () => {
  deep('null', printFormStudentFullName(null), '');
  deep('undefined', printFormStudentFullName(undefined), '');
  deep('{}', printFormStudentFullName({}), '');
});
test('printFormStudentFullName: fullName مقدم است', () => {
  deep('', printFormStudentFullName({ fullName: 'علی احمدی', firstName: 'محمد', lastName: 'رضایی' }), 'علی احمدی');
});
test('printFormStudentFullName: fallback به firstName+lastName', () => {
  deep('both', printFormStudentFullName({ firstName: 'محمد', lastName: 'رضایی' }), 'محمد رضایی');
  deep('first only', printFormStudentFullName({ firstName: 'محمد' }), 'محمد');
  deep('last only', printFormStudentFullName({ lastName: 'رضایی' }), 'رضایی');
  deep('blank full falls back', printFormStudentFullName({
    fullName: '   ', firstName: 'علی', lastName: 'احمدی',
  }), 'علی احمدی');
});
test('cleanText: کنترلکاراکترها و خطهای جدید به فاصله تبدیل میشوند', () => {
  deep('name', printFormStudentFullName({ fullName: 'علی\t\n   احمدی' }), 'علی احمدی');
  const rows = buildPrintFormRows({
    kind: 'REGISTRATION', copy: 'OFFICIAL',
    student: mkStudent({ fullName: 'علی\r\n  احمدی' }),
  });
  deep('field value', rows.find((r) => r.key === 'fullName')?.value, 'علی احمدی');
});
test('cleanText: طول نام به ۱۶۰ محدود میشود', () => {
  const long = 'الف'.repeat(300);
  deep('len', printFormStudentFullName({ fullName: long }).length, 160);
});

// ── ۶. متادیتای تولید ───────────────────────────────────────────────────
const FIXED = new Date('2026-01-01T12:00:00.000Z');
test('نسخهٔ پیشفرض PRINT_FORM_VERSION است', () => {
  const meta = buildPrintFormMeta({ kind: 'REGISTRATION', copy: 'OFFICIAL', generatedAt: FIXED });
  deep('version', meta.version, PRINT_FORM_VERSION);
  const overridden = buildPrintFormMeta({
    kind: 'REGISTRATION', copy: 'OFFICIAL', generatedAt: FIXED, version: '2.5',
  });
  deep('override', overridden.version, '2.5');
  assert.ok(overridden.watermarkText.includes('۲.۵'));
});
test('واترمارک UNOFFICIAL شامل برچسب کپی است، OFFICIAL شامل آن نیست', () => {
  const un = buildPrintFormMeta({ kind: 'REGISTRATION', copy: 'UNOFFICIAL', generatedAt: FIXED });
  const off = buildPrintFormMeta({ kind: 'REGISTRATION', copy: 'OFFICIAL', generatedAt: FIXED });
  assert.ok(un.watermarkText.includes(printFormCopyLabel('UNOFFICIAL')));
  assert.equal(off.watermarkText.includes(printFormCopyLabel('UNOFFICIAL')), false);
  assert.equal(off.watermarkText.includes('غیررسمی'), false);
});
test('زمان تولید ISO و تاریخ شمسی حاضرند', () => {
  const meta = buildPrintFormMeta({ kind: 'COMMITMENT', copy: 'OFFICIAL', generatedAt: FIXED });
  deep('iso', meta.generatedAtIso, FIXED.toISOString());
  assert.notEqual(meta.generatedDateJalali, '—');
  assert.notEqual(meta.generatedAtJalali, '—');
  assert.match(meta.generatedDateJalali, /[۰-۹]/);
  assert.ok(meta.watermarkText.includes(meta.generatedDateJalali));
});
test('تاریخ نامعتبر در متادیتا ایمن است', () => {
  const meta = buildPrintFormMeta({ kind: 'REGISTRATION', copy: 'OFFICIAL', generatedAt: 'not-a-date' });
  deep('iso', meta.generatedAtIso, '');
  deep('date', meta.generatedDateJalali, '—');
  deep('datetime', meta.generatedAtJalali, '—');
  assert.ok(meta.filename.includes('_nodate.html'));
});
test('برچسب امضا پیشفرض و سفارشی', () => {
  const def = buildPrintFormMeta({ kind: 'REGISTRATION', copy: 'OFFICIAL', generatedAt: FIXED });
  deep('default', def.signatureLabels, Array.from(PRINT_FORM_KIND_META.REGISTRATION.signatureLabels));
  const custom = buildPrintFormMeta({
    kind: 'REGISTRATION', copy: 'OFFICIAL', generatedAt: FIXED,
    signers: ['  کارشناس تست  ', '', 'مدیر'],
  });
  deep('custom', custom.signatureLabels, ['کارشناس تست', 'مدیر']);
});
test('عنوان دانشگاه پیشفرض و سفارشی', () => {
  const def = buildPrintFormMeta({ kind: 'REGISTRATION', copy: 'OFFICIAL', generatedAt: FIXED });
  deep('default', def.universityTitle, 'دانشگاه');
  const custom = buildPrintFormMeta({
    kind: 'REGISTRATION', copy: 'OFFICIAL', generatedAt: FIXED, universityTitle: 'دانشگاه تست',
  });
  deep('custom', custom.universityTitle, 'دانشگاه تست');
  assert.ok(custom.watermarkText.includes('دانشگاه تست'));
});
test('عنوان متادیتا متنوع نوع فرم است', () => {
  const meta = buildPrintFormMeta({ kind: 'CONFIRMATION', copy: 'OFFICIAL', generatedAt: FIXED });
  deep('title', meta.title, PRINT_FORM_KIND_META.CONFIRMATION.title);
  deep('kind', meta.kind, 'CONFIRMATION');
});

// ── ۷. نام فایل ایمن ────────────────────────────────────────────────────
test('safePrintFormFilename فقط کاراکترهای ایمن دارد', () => {
  const name = safePrintFormFilename('REGISTRATION', 'OFFICIAL', FIXED);
  assert.match(name, /^[a-z0-9_-]+\.html$/);
  assert.equal(name.includes('علی'), false);
  assert.equal(name.includes(PII.nationalCode), false);
});
test('safePrintFormFilename برای تاریخ ثابت تعیینپذیر است', () => {
  const a = safePrintFormFilename('COMMITMENT', 'UNOFFICIAL', FIXED);
  const b = safePrintFormFilename('COMMITMENT', 'UNOFFICIAL', new Date(FIXED));
  deep('same', a, b);
  assert.ok(a.includes('commitment-unofficial_'));
});
test('safePrintFormFilename در کپی رسمی official و در تاریخ نامعتبر nodate', () => {
  assert.ok(safePrintFormFilename('REGISTRATION', 'OFFICIAL', FIXED).includes('registration-official_'));
  assert.ok(safePrintFormFilename('REGISTRATION', 'OFFICIAL', 'not-a-date').includes('_nodate.html'));
});

// ── ۸. کپی بودن آرایهها ────────────────────────────────────────────────
test('getPrintFormClauses یک کپی برمیگرداند', () => {
  const a = getPrintFormClauses('REGISTRATION');
  deep('values', a, Array.from(PRINT_FORM_KIND_META.REGISTRATION.clauses));
  a.push('بند دستکاریشده');
  const b = getPrintFormClauses('REGISTRATION');
  deep('source untouched', b, Array.from(PRINT_FORM_KIND_META.REGISTRATION.clauses));
});
test('getPrintFormSignatureLabels کپی برمیگرداند و override میپذیرد', () => {
  const a = getPrintFormSignatureLabels('REGISTRATION');
  deep('default', a, Array.from(PRINT_FORM_KIND_META.REGISTRATION.signatureLabels));
  a.push('امضاگر جدید');
  deep('source untouched', getPrintFormSignatureLabels('REGISTRATION'),
    Array.from(PRINT_FORM_KIND_META.REGISTRATION.signatureLabels));
  deep('override', getPrintFormSignatureLabels('REGISTRATION', ['  دانشجو تست  ', '']), ['دانشجو تست']);
  deep('empty override falls back', getPrintFormSignatureLabels('REGISTRATION', []),
    Array.from(PRINT_FORM_KIND_META.REGISTRATION.signatureLabels));
});
test('تغییر signatureLabels متادیتا به منبع آسیب نمیزند', () => {
  const meta = buildPrintFormMeta({ kind: 'REGISTRATION', copy: 'OFFICIAL', generatedAt: FIXED });
  meta.signatureLabels.push('دستکاری');
  const fresh = buildPrintFormMeta({ kind: 'REGISTRATION', copy: 'OFFICIAL', generatedAt: FIXED });
  deep('source untouched', fresh.signatureLabels,
    Array.from(PRINT_FORM_KIND_META.REGISTRATION.signatureLabels));
});

// ── ۹. جزئیات ممیزی ─────────────────────────────────────────────────────
test('buildPrintFormAuditDetails ساختار غیرحساس دقیق', () => {
  const audit = buildPrintFormAuditDetails({
    universityId: '42', kind: 'COMMITMENT', copy: 'UNOFFICIAL', studentId: '007',
    version: '3.0', generatedAtIso: '2026-01-01T00:00:00.000Z',
  });
  deep('audit', audit, {
    universityId: 42, kind: 'COMMITMENT', copy: 'UNOFFICIAL', studentId: 7,
    version: '3.0', generatedAtIso: '2026-01-01T00:00:00.000Z',
  });
});
test('audit: universityId/studentId coercion و مقادیر نامعتبر', () => {
  deep('float', buildPrintFormAuditDetails({ universityId: 2.9, studentId: 3.9 }).universityId, 2);
  deep('float student', buildPrintFormAuditDetails({ universityId: 1, studentId: 3.9 }).studentId, 3);
  deep('bad uni', buildPrintFormAuditDetails({ universityId: 'abc', studentId: -1 }).universityId, 0);
  deep('bad student', buildPrintFormAuditDetails({ universityId: 1, studentId: 0 }).studentId, null);
  deep('zero uni', buildPrintFormAuditDetails({ universityId: 0 }).universityId, 0);
  deep('negative student', buildPrintFormAuditDetails({ studentId: -5 }).studentId, null);
});
test('audit: هیچ فیلد هویتی وارد خروجی نمیشود', () => {
  const audit = buildPrintFormAuditDetails({
    universityId: 1, kind: 'REGISTRATION', copy: 'OFFICIAL', studentId: 2,
    name: 'علی احمدی', nationalCode: PII.nationalCode, mobile: PII.mobile,
    address: PII.address, email: PII.email,
  } as Record<string, unknown>);
  for (const key of ['name', 'fullName', 'nationalCode', 'mobile', 'address', 'email', 'postalCode']) {
    assert.equal(Object.prototype.hasOwnProperty.call(audit, key), false, key);
  }
  const json = JSON.stringify(audit);
  for (const value of Object.values(PII)) assert.equal(json.includes(value), false, value);
  assert.equal(json.includes('علی احمدی'), false);
});
test('audit: ایزو نامعتبر به رشتهٔ خالی تبدیل میشود', () => {
  deep('garbage', buildPrintFormAuditDetails({ generatedAtIso: 'garbage' }).generatedAtIso, '');
  deep('empty', buildPrintFormAuditDetails({ generatedAtIso: '' }).generatedAtIso, '');
  deep('missing', buildPrintFormAuditDetails({}).generatedAtIso, '');
  deep('valid', buildPrintFormAuditDetails({ generatedAtIso: '2026-01-01T12:00:00+03:30' }).generatedAtIso,
    '2026-01-01T08:30:00.000Z');
});
test('audit: kind نامعتبر و کپی پیشفرض', () => {
  deep('bad kind', buildPrintFormAuditDetails({ kind: 'INVALID', copy: 'garbage' }).kind, 'INVALID');
  deep('missing kind', buildPrintFormAuditDetails({}).kind, 'REGISTRATION');
  deep('bad copy', buildPrintFormAuditDetails({ copy: 'garbage' }).copy, 'OFFICIAL');
  deep('unofficial copy', buildPrintFormAuditDetails({ copy: 'UNOFFICIAL' }).copy, 'UNOFFICIAL');
  deep('default version', buildPrintFormAuditDetails({}).version, PRINT_FORM_VERSION);
});

console.log(`\nنتیجه: ${passed} موفق، ${failed} ناموفق`);
if (failed > 0) process.exit(1);
