import assert from 'node:assert/strict';
import {
  APPLICANT_CONSENT_VERSION,
  APPLICANT_COOKIE_NAME,
  APPLICANT_DPIA_VERSION,
  APPLICANT_OTP_TARGET,
  APPLICANT_PORTAL_VERSION,
  APPLICANT_PRIVACY_VERSION,
  APPLICANT_STEPS,
  buildApplicantAuditDetails,
  buildApplicantMaskedReviewFields,
  buildApplicantPortalCode,
  buildApplicantReceiptMeta,
  buildApplicantSessionToken,
  buildApplicantTrackingCode,
  canAssignStudentNumberForApplicant,
  canEditApplicantSubmission,
  canSubmitApplicant,
  isApplicantSubmissionLocked,
  isValidApplicantPortalCodeShape,
  isValidApplicantTrackingCodeShape,
  mapApplicantReviewStatusToPublicStage,
  mapApplicantStatusToPublicStage,
  maskApplicantMobile,
  maskApplicantName,
  maskApplicantNationalCode,
  maskApplicantSensitiveText,
  mergeApplicantSnapshot,
  nextApplicantStep,
  normalizeApplicantNationalCode,
  normalizeApplicantPortalCode,
  normalizeApplicantReviewStatus,
  requiredApplicantSteps,
  validateApplicantStep,
  verifyApplicantSessionToken,
} from '../src/lib/applicant-portal-core';

let passed = 0;
function check(label: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${label}`);
  } catch (e) {
    console.error(`  ✗ ${label}\n    ${(e as Error).message}`);
    process.exitCode = 1;
  }
}

const VALID_CONFIRM = {
  accepted: true,
  ackLock: true,
  consentVersion: APPLICANT_CONSENT_VERSION,
  dpiaAccepted: true,
  privacyAccepted: true,
  dpiaVersion: APPLICANT_DPIA_VERSION,
  privacyVersion: APPLICANT_PRIVACY_VERSION,
};

const VALID_SUPPLEMENTARY = {
  address: 'تهران، خیابان نمونه، پلاک ۱۲',
  postalCode: '۱۲۳۴۵۶۷۸۹۰',
  fatherName: 'حسن',
  motherName: 'فاطمه',
  emergencyContactName: 'رضا احمدی',
  emergencyContactPhone: '۰۹۱۲۳۴۵۶۷۸۹',
  emergencyContactRelation: 'برادر',
  isForeignNational: false,
};

console.log('پرتال داوطلب — هستهٔ خالص');

check('ثابت‌های قرارداد پایدارند', () => {
  assert.equal(APPLICANT_PORTAL_VERSION, '1.1');
  assert.equal(APPLICANT_COOKIE_NAME, 'afagh_applicant_session');
  assert.equal(APPLICANT_OTP_TARGET, 'APPLICANT_PORTAL_LOGIN');
  assert.equal(APPLICANT_CONSENT_VERSION, 'applicant-registration-v1');
  assert.equal(APPLICANT_DPIA_VERSION, 'applicant-dpia-v1');
  assert.equal(APPLICANT_PRIVACY_VERSION, 'applicant-privacy-v1');
});

check('کد ملی فارسی و عربی به رقم انگلیسی یکسان می‌شود', () => {
  assert.equal(normalizeApplicantNationalCode('۰۰۱۲۳۴۵۶۷۸'), '0012345678');
  assert.equal(normalizeApplicantNationalCode('٠٠١٢٣٤٥٦٧٨'), '0012345678');
});

check('جداسازهای کد ملی حذف و طول محدود می‌شود', () => {
  assert.equal(normalizeApplicantNationalCode(' 001-234_5678 '), '0012345678');
  assert.equal(normalizeApplicantNationalCode('0012345678999999'), '0012345678');
});

check('کد ملی خالی به رشتهٔ خالی تبدیل می‌شود', () => {
  assert.equal(normalizeApplicantNationalCode(undefined), '');
  assert.equal(normalizeApplicantNationalCode(null), '');
});

check('کد دسترسی فقط حروف و رقم و حداکثر ۲۰ کاراکتر است', () => {
  assert.equal(normalizeApplicantPortalCode(' ap-12cd '), 'AP12CD');
  assert.equal(normalizeApplicantPortalCode('a'.repeat(40)).length, 20);
});

check('شکل کد دسترسی معتبر و نامعتبر تشخیص داده می‌شود', () => {
  assert.equal(isValidApplicantPortalCodeShape('AP12CD34'), true);
  assert.equal(isValidApplicantPortalCodeShape('AP-1234'), false);
  assert.equal(isValidApplicantPortalCodeShape('SHORT'), false);
});

check('کد دسترسی از رشتهٔ تصادفی ساخته می‌شود', () => {
  assert.equal(buildApplicantPortalCode('ab12cd34ef'), 'AP-AB12CD34EF');
  assert.equal(buildApplicantPortalCode('x'), 'AP-X000000000');
});

check('کد رهگیری شامل سال، دانشگاه و تصادفی است', () => {
  const code = buildApplicantTrackingCode({ entryYear: '۱۴۰۵', universityCode: 'shams', random: 'a1b2c3d4' });
  assert.equal(code, 'APF-1405-SHAMS-A1B2C3D4');
  assert.equal(isValidApplicantTrackingCodeShape(code), true);
});

check('کد رهگیری با سال نامعتبر و کد دانشگاه کوته نرمال می‌شود', () => {
  const code = buildApplicantTrackingCode({ entryYear: 'x', universityCode: 'a', random: '' });
  assert.equal(code, 'APF-0000-AXX-00000000');
  assert.equal(isValidApplicantTrackingCodeShape(code), true);
});

check('کد رهگیری شکل‌های نامعتبر رد می‌شود', () => {
  assert.equal(isValidApplicantTrackingCodeShape('APF-1405-SHMS-A1B2C3D'), false);
  assert.equal(isValidApplicantTrackingCodeShape('REQ-1405-SHMS-A1B2C3D4'), false);
  assert.equal(isValidApplicantTrackingCodeShape('APF-1405-SHMS-A1B2C3D45'), false);
});

check('فقط DRAFT قابل ویرایش است', () => {
  assert.equal(canEditApplicantSubmission('DRAFT'), true);
  assert.equal(canEditApplicantSubmission('SUBMITTED'), false);
  assert.equal(canEditApplicantSubmission(null), false);
  assert.equal(isApplicantSubmissionLocked('SUBMITTED'), true);
  assert.equal(isApplicantSubmissionLocked('draft'), false);
});

check('پنج مرحلهٔ فرم تعریف شده و مرحلهٔ FOREIGN شرطی است', () => {
  assert.deepEqual([...APPLICANT_STEPS], ['IDENTITY', 'EDUCATION', 'SUPPLEMENTARY', 'FOREIGN', 'CONFIRM']);
  assert.deepEqual(requiredApplicantSteps({}), ['IDENTITY', 'EDUCATION', 'SUPPLEMENTARY', 'CONFIRM']);
  assert.deepEqual(requiredApplicantSteps({ isForeignNational: false }), ['IDENTITY', 'EDUCATION', 'SUPPLEMENTARY', 'CONFIRM']);
  assert.deepEqual(requiredApplicantSteps({ isForeignNational: true }), [...APPLICANT_STEPS]);
});

check('مرحلهٔ بعدی برای داوطلب ایرانی FOREIGN را رد می‌کند', () => {
  assert.equal(nextApplicantStep([]), 'IDENTITY');
  assert.equal(nextApplicantStep(['IDENTITY']), 'EDUCATION');
  assert.equal(nextApplicantStep(['IDENTITY', 'EDUCATION']), 'SUPPLEMENTARY');
  assert.equal(nextApplicantStep(['IDENTITY', 'EDUCATION', 'SUPPLEMENTARY']), 'CONFIRM');
  assert.equal(nextApplicantStep(['IDENTITY', 'EDUCATION', 'SUPPLEMENTARY', 'CONFIRM']), null);
});

check('مرحلهٔ بعدی برای داوطلب غیرایرانی FOREIGN را الزامی می‌داند', () => {
  const snapshot = { isForeignNational: true };
  assert.equal(nextApplicantStep(['IDENTITY', 'EDUCATION', 'SUPPLEMENTARY'], snapshot), 'FOREIGN');
  assert.equal(nextApplicantStep(['IDENTITY', 'EDUCATION', 'SUPPLEMENTARY', 'FOREIGN'], snapshot), 'CONFIRM');
  assert.equal(nextApplicantStep(['IDENTITY', 'EDUCATION', 'SUPPLEMENTARY', 'FOREIGN', 'CONFIRM'], snapshot), null);
});

check('وضعیت عمومی DRAFT بدون افشای جزئیات است', () => {
  const stage = mapApplicantStatusToPublicStage('DRAFT');
  assert.equal(stage.label, 'در حال تکمیل');
  assert.equal(stage.step, 1);
  assert.equal(stage.totalSteps, 5);
});

check('وضعیت عمومی SUBMITTED قفل را اعلام می‌کند', () => {
  const stage = mapApplicantStatusToPublicStage('SUBMITTED');
  assert.equal(stage.label, 'ثبت نهایی شده');
  assert.equal(stage.step, 5);
  assert.match(stage.description, /قفل/);
});

check('وضعیت ناشناخته به‌طور ایمن DRAFT فرض می‌شود', () => {
  assert.equal(mapApplicantStatusToPublicStage('???').label, 'در حال تکمیل');
});

// ── بازبینی آموزش ──
check('وضعیت بازبینی ناشناخته به NOT_SUBMITTED نگاشت می‌شود', () => {
  assert.equal(normalizeApplicantReviewStatus('approved'), 'APPROVED');
  assert.equal(normalizeApplicantReviewStatus('REJECTED'), 'REJECTED');
  assert.equal(normalizeApplicantReviewStatus('PENDING_REVIEW'), 'PENDING_REVIEW');
  assert.equal(normalizeApplicantReviewStatus('???'), 'NOT_SUBMITTED');
  assert.equal(normalizeApplicantReviewStatus(null), 'NOT_SUBMITTED');
});

check('فقط تأیید آموزش اجازهٔ صدور شمارهٔ دانشجویی می‌دهد', () => {
  assert.equal(canAssignStudentNumberForApplicant('APPROVED'), true);
  assert.equal(canAssignStudentNumberForApplicant('PENDING_REVIEW'), false);
  assert.equal(canAssignStudentNumberForApplicant('REJECTED'), false);
  assert.equal(canAssignStudentNumberForApplicant('NOT_SUBMITTED'), false);
  assert.equal(canAssignStudentNumberForApplicant(null), false);
});

check('نگاشت وضعیت بازبینی به نمایش عمومی', () => {
  const pending = mapApplicantReviewStatusToPublicStage('PENDING_REVIEW');
  assert.equal(pending.canAssignStudentNumber, false);
  assert.match(pending.description, /شمارهٔ دانشجویی/);
  const approved = mapApplicantReviewStatusToPublicStage('APPROVED');
  assert.equal(approved.canAssignStudentNumber, true);
  const rejected = mapApplicantReviewStatusToPublicStage('REJECTED');
  assert.equal(rejected.canAssignStudentNumber, false);
  assert.match(rejected.label, /ردشده/);
  assert.equal(mapApplicantReviewStatusToPublicStage('???').label, mapApplicantReviewStatusToPublicStage('NOT_SUBMITTED').label);
});

// ── اعتبارسنجی مراحل ──
check('اعتبارسنجی مرحلهٔ هویتی با دادهٔ سنجش مطابقت دارد', () => {
  const r = validateApplicantStep('IDENTITY', {
    nationalCode: '۰۰۱۲۳۴۵۶۷۸',
    fullName: '  علی   احمدی  ',
    mobile: '09123456789',
  }, { nationalCode: '0012345678', fullName: 'علی احمدی', mobile: '09123456789' });
  assert.equal(r.ok, true, r.errors.join(' | '));
});

check('تغییر فیلد قفل‌شدهٔ هویت رد می‌شود', () => {
  const r = validateApplicantStep('IDENTITY', {
    nationalCode: '0012345679',
    fullName: 'علی احمدی',
    mobile: '09123456789',
  }, { nationalCode: '0012345678', fullName: 'علی احمدی', mobile: '09123456789' });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('کد ملی')));
});

check('موبایل نامعتبر رد می‌شود', () => {
  const r = validateApplicantStep('IDENTITY', {
    nationalCode: '0012345678',
    fullName: 'علی احمدی',
    mobile: '12345',
  }, { nationalCode: '0012345678', fullName: 'علی احمدی' });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('موبایل')));
});

check('مرحلهٔ آموزشی فقط مقادیر قفل‌شده را می‌پذیرد', () => {
  const r = validateApplicantStep('EDUCATION', {
    majorId: '۱۲', entryYear: '۱۴۰۵', degreeLevelId: 3, injected: 'ignored',
  }, { majorId: 12, entryYear: 1405, degreeLevelId: 3 });
  assert.equal(r.ok, true, r.errors.join(' | '));
});

check('تغییر رشته در مرحلهٔ آموزشی رد می‌شود', () => {
  const r = validateApplicantStep('EDUCATION', {
    majorId: 99, entryYear: 1405, degreeLevelId: 3,
  }, { majorId: 12, entryYear: 1405, degreeLevelId: 3 });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('majorId')));
});

check('نبود اطلاعات سنجش در مرحلهٔ آموزشی رد می‌شود', () => {
  const r = validateApplicantStep('EDUCATION', { majorId: 12, entryYear: 1405, degreeLevelId: 3 });
  assert.equal(r.ok, false);
  assert.equal(r.errors.length, 3);
});

check('مرحلهٔ تکمیلی کامل پذیرفته می‌شود', () => {
  const r = validateApplicantStep('SUPPLEMENTARY', VALID_SUPPLEMENTARY);
  assert.equal(r.ok, true, r.errors.join(' | '));
});

check('مرحلهٔ تکمیلی با کد پستی/موبایل نامعتبر رد می‌شود', () => {
  const r = validateApplicantStep('SUPPLEMENTARY', {
    ...VALID_SUPPLEMENTARY,
    postalCode: '123',
    emergencyContactPhone: '021',
    address: 'کم',
  });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('نشانی')));
  assert.ok(r.errors.some((e) => e.includes('کد پستی')));
  assert.ok(r.errors.some((e) => e.includes('تماس اضطراری')));
});

check('مرحلهٔ FOREIGN برای داوطلب ایرانی اعمال نمی‌شود', () => {
  const r = validateApplicantStep('FOREIGN', {}, {}, { isForeignNational: false });
  assert.equal(r.ok, true);
});

check('مرحلهٔ FOREIGN برای داوطلب غیرایرانی الزامی است', () => {
  const bad = validateApplicantStep('FOREIGN', { nationality: '', passportNo: '', permitNo: '', residenceCountry: '' }, {}, { isForeignNational: true });
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.length, 4);
  const good = validateApplicantStep('FOREIGN', {
    nationality: 'عراقی',
    passportNo: 'ab-12345',
    permitNo: '1234',
    residenceCountry: 'عراق',
  }, {}, { isForeignNational: true });
  assert.equal(good.ok, true, good.errors.join(' | '));
});

check('مرحلهٔ تأیید بدون accept/ack/DPIA/privacy رد می‌شود', () => {
  const r = validateApplicantStep('CONFIRM', { consentVersion: APPLICANT_CONSENT_VERSION });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('تأیید صحت')));
  assert.ok(r.errors.some((e) => e.includes('قفل')));
  assert.ok(r.errors.some((e) => e.includes('DPIA')));
  assert.ok(r.errors.some((e) => e.includes('حریم خصوصی')));
  assert.ok(r.errors.some((e) => e.includes('نسخهٔ DPIA')));
  assert.ok(r.errors.some((e) => e.includes('نسخهٔ سیاست حریم خصوصی')));
});

check('مرحلهٔ تأیید با نسخهٔ رضایت نامعتبر رد می‌شود', () => {
  const r = validateApplicantStep('CONFIRM', {
    ...VALID_CONFIRM,
    consentVersion: 'old-v0',
  });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('رضایت')));
});

check('مرحلهٔ تأیید با نسخهٔ DPIA/Privacy نامعتبر رد می‌شود', () => {
  const r = validateApplicantStep('CONFIRM', {
    ...VALID_CONFIRM,
    dpiaVersion: 'old-dpia',
    privacyVersion: 'old-privacy',
  });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('نسخهٔ DPIA')));
  assert.ok(r.errors.some((e) => e.includes('نسخهٔ سیاست حریم خصوصی')));
});

check('مرحلهٔ تأیید کامل پذیرفته می‌شود', () => {
  const r = validateApplicantStep('CONFIRM', VALID_CONFIRM);
  assert.equal(r.ok, true, r.errors.join(' | '));
});

check('مرحلهٔ نامعتبر رد می‌شود', () => {
  const r = validateApplicantStep('BOGUS', {});
  assert.equal(r.ok, false);
  assert.equal(r.errors.length, 1);
});

// ── snapshot ──
check('snapshot فقط فیلدهای مجاز را نگه می‌دارد', () => {
  const s1 = mergeApplicantSnapshot({}, 'IDENTITY', {
    nationalCode: '0012345678', fullName: 'علی احمدی', mobile: '09123456789', evil: 'drop',
  });
  assert.deepEqual(s1, { nationalCode: '0012345678', fullName: 'علی احمدی', mobile: '09123456789' });

  const s2 = mergeApplicantSnapshot(s1, 'EDUCATION', {
    majorId: 12, entryYear: 1405, degreeLevelId: 3, evil: 'drop',
  });
  assert.equal(s2.majorId, 12);
  assert.equal(s2.evil, undefined);

  const s3 = mergeApplicantSnapshot(s2, 'SUPPLEMENTARY', {
    ...VALID_SUPPLEMENTARY, evil: 'drop',
  });
  assert.equal(s3.isForeignNational, false);
  assert.equal(s3.evil, undefined);

  const s4 = mergeApplicantSnapshot(s3, 'CONFIRM', {
    ...VALID_CONFIRM, evil: 'drop',
  });
  assert.equal(s4.dpiaVersion, APPLICANT_DPIA_VERSION);
  assert.equal(s4.privacyVersion, APPLICANT_PRIVACY_VERSION);
  assert.equal(s4.evil, undefined);
});

check('snapshot مرحلهٔ FOREIGN برای داوطلب ایرانی فیلد اضافه ذخیره نمی‌کند', () => {
  const base = mergeApplicantSnapshot({}, 'SUPPLEMENTARY', { ...VALID_SUPPLEMENTARY, isForeignNational: false });
  const next = mergeApplicantSnapshot(base, 'FOREIGN', { nationality: 'x', passportNo: 'y' });
  assert.equal(next.nationality, undefined);
  assert.equal(next.passportNo, undefined);
});

check('snapshot مرحلهٔ FOREIGN برای داوطلب غیرایرانی ذخیره می‌شود', () => {
  const base = mergeApplicantSnapshot({}, 'SUPPLEMENTARY', { ...VALID_SUPPLEMENTARY, isForeignNational: true });
  const next = mergeApplicantSnapshot(base, 'FOREIGN', {
    nationality: 'عراقی', passportNo: 'ab-12345', permitNo: '1234', residenceCountry: 'عراق',
  });
  assert.equal(next.nationality, 'عراقی');
  assert.equal(next.passportNo, 'AB12345');
  assert.equal(next.permitNo, '1234');
  assert.equal(next.residenceCountry, 'عراق');
});

// ── ثبت نهایی ──
const FULL_SNAPSHOT = {
  ...VALID_CONFIRM,
};

check('ثبت نهایی فقط با تمام مراحل و رضایت معتبر مجاز است', () => {
  const r = canSubmitApplicant({
    status: 'DRAFT',
    completedSteps: ['IDENTITY', 'EDUCATION', 'SUPPLEMENTARY', 'CONFIRM'],
    snapshot: FULL_SNAPSHOT,
  });
  assert.equal(r.ok, true, r.errors.join(' | '));
});

check('ثبت نهایی داوطلب غیرایرانی بدون FOREIGN رد می‌شود', () => {
  const r = canSubmitApplicant({
    status: 'DRAFT',
    completedSteps: ['IDENTITY', 'EDUCATION', 'SUPPLEMENTARY', 'CONFIRM'],
    snapshot: { ...FULL_SNAPSHOT, isForeignNational: true },
  });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('مراحل')));
});

check('ثبت نهایی داوطلب غیرایرانی با FOREIGN مجاز است', () => {
  const r = canSubmitApplicant({
    status: 'DRAFT',
    completedSteps: ['IDENTITY', 'EDUCATION', 'SUPPLEMENTARY', 'FOREIGN', 'CONFIRM'],
    snapshot: { ...FULL_SNAPSHOT, isForeignNational: true },
  });
  assert.equal(r.ok, true, r.errors.join(' | '));
});

check('ثبت نهایی بدون DPIA/privacy معتبر رد می‌شود', () => {
  const r = canSubmitApplicant({
    status: 'DRAFT',
    completedSteps: ['IDENTITY', 'EDUCATION', 'SUPPLEMENTARY', 'CONFIRM'],
    snapshot: { accepted: true, ackLock: true, consentVersion: APPLICANT_CONSENT_VERSION },
  });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('DPIA')));
  assert.ok(r.errors.some((e) => e.includes('حریم خصوصی')));
});

check('ثبت نهایی روی رکورد قفل‌شده رد می‌شود', () => {
  const r = canSubmitApplicant({
    status: 'SUBMITTED',
    completedSteps: ['IDENTITY', 'EDUCATION', 'SUPPLEMENTARY', 'CONFIRM'],
    snapshot: FULL_SNAPSHOT,
  });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('قفل')));
});

check('ثبت نهایی با نقص مرحله رد می‌شود', () => {
  const r = canSubmitApplicant({
    status: 'DRAFT', completedSteps: ['IDENTITY'],
    snapshot: FULL_SNAPSHOT,
  });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('مراحل')));
});

// ── ماسک‌سازی ──
check('ماسک کد ملی فقط سه رقم ابتدایی و دو رقم انتهایی نشان می‌دهد', () => {
  assert.equal(maskApplicantNationalCode('0012345678'), '001****78');
  assert.equal(maskApplicantNationalCode('bad'), '—');
});

check('ماسک موبایل چهار رقم ابتدایی و سه رقم انتهایی نشان می‌دهد', () => {
  assert.equal(maskApplicantMobile('09123456789'), '0912****789');
  assert.equal(maskApplicantMobile('0912'), '—');
});

check('ماسک نام فقط نویسهٔ آغازین هر واژه را نشان می‌دهد', () => {
  assert.equal(maskApplicantName('علی احمدی'), 'ع*** ا***');
  assert.equal(maskApplicantName(''), '—');
});

check('ماسک متن حساس فقط دو نویسهٔ آغازین را نشان می‌دهد', () => {
  assert.equal(maskApplicantSensitiveText('تهران خیابان'), 'ته****');
  assert.equal(maskApplicantSensitiveText('ا'), '***');
  assert.equal(maskApplicantSensitiveText(''), '—');
});

check('خلاصهٔ بازبینی اداری هیچ PII خامی برنمی‌گرداند', () => {
  const fields = buildApplicantMaskedReviewFields({
    fullName: 'علی احمدی',
    nationalCode: '0012345678',
    mobile: '09123456789',
    formJson: {
      ...VALID_SUPPLEMENTARY,
      isForeignNational: true,
      nationality: 'عراقی',
      passportNo: 'AB1234567',
      permitNo: 'PERMIT99',
      residenceCountry: 'عراق',
    },
  });
  const asText = JSON.stringify(fields);
  for (const raw of ['علی احمدی', '0012345678', '09123456789', 'تهران، خیابان', '1234567890', 'PERMIT99', 'AB1234567', 'رضا احمدی']) {
    assert.ok(!asText.includes(raw), `raw leaked: ${raw}`);
  }
  assert.ok(asText.includes('ع*** ا***'));
  assert.ok(asText.includes('001****78'));
  assert.ok(asText.includes('0912****789'));
  assert.ok(fields.some((f) => f.key === 'isForeignNational' && f.value === 'بله'));
  assert.ok(fields.some((f) => f.key === 'passportNo' && f.value.startsWith('AB****')));
});

// ── audit و رسید ──
check('جزئیات audit فاقد PII و شمارهٔ دانشجویی است', () => {
  const details = buildApplicantAuditDetails({
    submissionId: 7,
    universityId: 2,
    action: 'APPLICANT_SUBMITTED',
    status: 'SUBMITTED',
    trackingCode: 'APF-1405-SHMS-A1B2C3D4',
    result: 'PENDING_REVIEW',
  });
  assert.ok(details.includes('APPLICANT_SUBMITTED'));
  assert.ok(details.includes('PENDING_REVIEW'));
  assert.ok(!details.includes('0012345678'));
  assert.ok(!details.includes('09123456789'));
  assert.ok(!details.includes('studentCode'));
  assert.ok(!details.includes('علی'));
});

check('مقادیر نامعتبر audit به null تبدیل می‌شوند', () => {
  const details = JSON.parse(buildApplicantAuditDetails({
    submissionId: -1, universityId: 0, action: '',
  }));
  assert.equal(details.submissionId, null);
  assert.equal(details.universityId, null);
  assert.equal(details.action, 'UNKNOWN');
  assert.equal(details.result, null);
});

check('رسید چاپی شمارهٔ دانشجویی ندارد', () => {
  const meta = buildApplicantReceiptMeta({
    trackingCode: 'APF-1405-SHMS-A1B2C3D4',
    universityTitle: 'دانشگاه شمس',
    nowMs: Date.UTC(2026, 0, 2, 3, 4, 5),
  });
  assert.equal(meta.studentCode, null);
  assert.equal(meta.trackingCode, 'APF-1405-SHMS-A1B2C3D4');
  assert.ok(meta.generatedAt.startsWith('2026-01-02T03:04:05'));
  assert.ok(meta.jalali.length > 0);
});

// ── نشست امضاشده ──
check('نشست امضاشده قابل تأیید است', () => {
  const now = 1_800_000_000_000;
  const token = buildApplicantSessionToken({ submissionId: 12, universityId: 3, exp: now + 60000 }, 'secret');
  const v = verifyApplicantSessionToken(token, 'secret', now);
  assert.equal(v.ok, true);
  if (v.ok) {
    assert.equal(v.payload.submissionId, 12);
    assert.equal(v.payload.universityId, 3);
  }
});

check('نشست منقضی رد می‌شود', () => {
  const now = 1_800_000_000_000;
  const token = buildApplicantSessionToken({ submissionId: 12, universityId: 3, exp: now - 1 }, 'secret');
  assert.equal(verifyApplicantSessionToken(token, 'secret', now).ok, false);
});

check('نشست با کلید متفاوت رد می‌شود', () => {
  const now = 1_800_000_000_000;
  const token = buildApplicantSessionToken({ submissionId: 12, universityId: 3, exp: now + 60000 }, 'secret-a');
  assert.equal(verifyApplicantSessionToken(token, 'secret-b', now).ok, false);
});

check('دستکاری بدنهٔ نشست رد می‌شود', () => {
  const now = 1_800_000_000_000;
  const token = buildApplicantSessionToken({ submissionId: 12, universityId: 3, exp: now + 60000 }, 'secret');
  const [body, mac] = token.split('.');
  const forged = `${body}x.${mac}`;
  assert.equal(verifyApplicantSessionToken(forged, 'secret', now).ok, false);
});

check('نشست ناقص یا خالی رد می‌شود', () => {
  assert.equal(verifyApplicantSessionToken('', 'secret', 0).ok, false);
  assert.equal(verifyApplicantSessionToken('abc', 'secret', 0).ok, false);
  assert.equal(verifyApplicantSessionToken(null, 'secret', 0).ok, false);
});

check('نشست با شناسهٔ نامعتبر رد می‌شود', () => {
  const now = 1_800_000_000_000;
  const token = buildApplicantSessionToken({ submissionId: 0, universityId: 3, exp: now + 60000 }, 'secret');
  assert.equal(verifyApplicantSessionToken(token, 'secret', now).ok, false);
});

console.log(`\nنتیجه: ${passed} موفق، ${process.exitCode ? '1' : '0'} ناموفق`);
