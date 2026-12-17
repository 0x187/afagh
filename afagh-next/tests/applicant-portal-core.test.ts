import assert from 'node:assert/strict';
import {
  APPLICANT_CONSENT_VERSION,
  APPLICANT_COOKIE_NAME,
  APPLICANT_OTP_TARGET,
  APPLICANT_PORTAL_VERSION,
  APPLICANT_STEPS,
  buildApplicantAuditDetails,
  buildApplicantPortalCode,
  buildApplicantReceiptMeta,
  buildApplicantSessionToken,
  buildApplicantTrackingCode,
  canEditApplicantSubmission,
  canSubmitApplicant,
  isApplicantSubmissionLocked,
  isValidApplicantPortalCodeShape,
  isValidApplicantTrackingCodeShape,
  mapApplicantStatusToPublicStage,
  maskApplicantMobile,
  maskApplicantNationalCode,
  mergeApplicantSnapshot,
  nextApplicantStep,
  normalizeApplicantNationalCode,
  normalizeApplicantPortalCode,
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

console.log('پرتال داوطلب — هستهٔ خالص');

check('ثابتهای قرارداد پایدارند', () => {
  assert.equal(APPLICANT_PORTAL_VERSION, '1.0');
  assert.equal(APPLICANT_COOKIE_NAME, 'afagh_applicant_session');
  assert.equal(APPLICANT_OTP_TARGET, 'APPLICANT_PORTAL_LOGIN');
  assert.equal(APPLICANT_CONSENT_VERSION, 'applicant-registration-v1');
});

check('کد ملی فارسی و عربی به رقم انگلیسی یکسان میشود', () => {
  assert.equal(normalizeApplicantNationalCode('۰۰۱۲۳۴۵۶۷۸'), '0012345678');
  assert.equal(normalizeApplicantNationalCode('٠٠١٢٣٤٥٦٧٨'), '0012345678');
});

check('جداسازهای کد ملی حذف و طول محدود میشود', () => {
  assert.equal(normalizeApplicantNationalCode(' 001-234_5678 '), '0012345678');
  assert.equal(normalizeApplicantNationalCode('0012345678999999'), '0012345678');
});

check('کد ملی خالی به رشتهٔ خالی تبدیل میشود', () => {
  assert.equal(normalizeApplicantNationalCode(undefined), '');
  assert.equal(normalizeApplicantNationalCode(null), '');
});

check('کد دسترسی فقط حروف و رقم و حداکثر ۲۰ کاراکتر است', () => {
  assert.equal(normalizeApplicantPortalCode(' ap-12cd '), 'AP12CD');
  assert.equal(normalizeApplicantPortalCode('a'.repeat(40)).length, 20);
});

check('شکل کد دسترسی معتبر و نامعتبر تشخیص داده میشود', () => {
  assert.equal(isValidApplicantPortalCodeShape('AP12CD34'), true);
  assert.equal(isValidApplicantPortalCodeShape('AP-1234'), false);
  assert.equal(isValidApplicantPortalCodeShape('SHORT'), false);
});

check('کد دسترسی از رشتهٔ تصادفی ساخته میشود', () => {
  assert.equal(buildApplicantPortalCode('ab12cd34ef'), 'AP-AB12CD34EF');
  assert.equal(buildApplicantPortalCode('x'), 'AP-X000000000');
});

check('کد رهگیری شامل سال، دانشگاه و تصادفی است', () => {
  const code = buildApplicantTrackingCode({ entryYear: '۱۴۰۵', universityCode: 'shams', random: 'a1b2c3d4' });
  assert.equal(code, 'APF-1405-SHAMS-A1B2C3D4');
  assert.equal(isValidApplicantTrackingCodeShape(code), true);
});

check('کد رهگیری با سال نامعتبر و کد دانشگاه کوته نرمال میشود', () => {
  const code = buildApplicantTrackingCode({ entryYear: 'x', universityCode: 'a', random: '' });
  assert.equal(code, 'APF-0000-AXX-00000000');
  assert.equal(isValidApplicantTrackingCodeShape(code), true);
});

check('کد رهگیری شکلهای نامعتبر رد میشود', () => {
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

check('مرحلهٔ بعدی بر اساس مراحل تکمیلشده تعیین میشود', () => {
  assert.deepEqual([...APPLICANT_STEPS], ['IDENTITY', 'EDUCATION', 'CONFIRM']);
  assert.equal(nextApplicantStep([]), 'IDENTITY');
  assert.equal(nextApplicantStep(['IDENTITY']), 'EDUCATION');
  assert.equal(nextApplicantStep(['IDENTITY', 'EDUCATION']), 'CONFIRM');
  assert.equal(nextApplicantStep(['IDENTITY', 'EDUCATION', 'CONFIRM']), null);
});

check('وضعیت عمومی DRAFT بدون افشای جزئیات است', () => {
  const stage = mapApplicantStatusToPublicStage('DRAFT');
  assert.equal(stage.label, 'در حال تکمیل');
  assert.equal(stage.step, 1);
  assert.equal(stage.totalSteps, 4);
});

check('وضعیت عمومی SUBMITTED قفل را اعلام میکند', () => {
  const stage = mapApplicantStatusToPublicStage('SUBMITTED');
  assert.equal(stage.label, 'ثبت نهایی شده');
  assert.equal(stage.step, 4);
  assert.match(stage.description, /قفل/);
});

check('وضعیت ناشناخته بهطور ایمن DRAFT فرض میشود', () => {
  assert.equal(mapApplicantStatusToPublicStage('???').label, 'در حال تکمیل');
});

check('اعتبارسنجی مرحلهٔ هویتی با دادهٔ سنجش مطابقت دارد', () => {
  const r = validateApplicantStep('IDENTITY', {
    nationalCode: '۰۰۱۲۳۴۵۶۷۸',
    fullName: '  علی   احمدی  ',
    mobile: '09123456789',
  }, { nationalCode: '0012345678', fullName: 'علی احمدی', mobile: '09123456789' });
  assert.equal(r.ok, true, r.errors.join(' | '));
});

check('تغییر فیلد قفلشدهٔ هویت رد میشود', () => {
  const r = validateApplicantStep('IDENTITY', {
    nationalCode: '0012345679',
    fullName: 'علی احمدی',
    mobile: '09123456789',
  }, { nationalCode: '0012345678', fullName: 'علی احمدی', mobile: '09123456789' });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('کد ملی')));
});

check('موبایل نامعتبر رد میشود', () => {
  const r = validateApplicantStep('IDENTITY', {
    nationalCode: '0012345678',
    fullName: 'علی احمدی',
    mobile: '12345',
  }, { nationalCode: '0012345678', fullName: 'علی احمدی' });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('موبایل')));
});

check('مرحلهٔ آموزشی فقط مقادیر قفلشده را میپذیرد', () => {
  const r = validateApplicantStep('EDUCATION', {
    majorId: '۱۲', entryYear: '۱۴۰۵', degreeLevelId: 3, injected: 'ignored',
  }, { majorId: 12, entryYear: 1405, degreeLevelId: 3 });
  assert.equal(r.ok, true, r.errors.join(' | '));
});

check('تغییر رشته در مرحلهٔ آموزشی رد میشود', () => {
  const r = validateApplicantStep('EDUCATION', {
    majorId: 99, entryYear: 1405, degreeLevelId: 3,
  }, { majorId: 12, entryYear: 1405, degreeLevelId: 3 });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('majorId')));
});

check('نبود اطلاعات سنجش در مرحلهٔ آموزشی رد میشود', () => {
  const r = validateApplicantStep('EDUCATION', { majorId: 12, entryYear: 1405, degreeLevelId: 3 });
  assert.equal(r.ok, false);
  assert.equal(r.errors.length, 3);
});

check('مرحلهٔ تأیید بدون accept و ack رد میشود', () => {
  const r = validateApplicantStep('CONFIRM', { consentVersion: APPLICANT_CONSENT_VERSION });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('تأیید صحت')));
  assert.ok(r.errors.some((e) => e.includes('قفل')));
});

check('مرحلهٔ تأیید با نسخهٔ رضایت نامعتبر رد میشود', () => {
  const r = validateApplicantStep('CONFIRM', {
    accepted: true, ackLock: true, consentVersion: 'old-v0',
  });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('رضایت')));
});

check('مرحلهٔ تأیید کامل پذیرفته میشود', () => {
  const r = validateApplicantStep('CONFIRM', {
    accepted: true, ackLock: true, consentVersion: APPLICANT_CONSENT_VERSION,
  });
  assert.equal(r.ok, true);
});

check('مرحلهٔ نامعتبر رد میشود', () => {
  const r = validateApplicantStep('BOGUS', {});
  assert.equal(r.ok, false);
  assert.equal(r.errors.length, 1);
});

check('snapshot فقط فیلدهای مجاز را نگه میدارد', () => {
  const s1 = mergeApplicantSnapshot({}, 'IDENTITY', {
    nationalCode: '0012345678', fullName: 'علی احمدی', mobile: '09123456789', evil: 'drop',
  });
  assert.deepEqual(s1, { nationalCode: '0012345678', fullName: 'علی احمدی', mobile: '09123456789' });

  const s2 = mergeApplicantSnapshot(s1, 'EDUCATION', {
    majorId: 12, entryYear: 1405, degreeLevelId: 3, evil: 'drop',
  });
  assert.equal(s2.majorId, 12);
  assert.equal(s2.evil, undefined);

  const s3 = mergeApplicantSnapshot(s2, 'CONFIRM', {
    accepted: true, ackLock: true, consentVersion: APPLICANT_CONSENT_VERSION, evil: 'drop',
  });
  assert.equal(s3.evil, undefined);
});

check('ثبت نهایی فقط با تمام مراحل و رضایت معتبر مجاز است', () => {
  const snapshot = {
    accepted: true, ackLock: true, consentVersion: APPLICANT_CONSENT_VERSION,
  };
  const r = canSubmitApplicant({
    status: 'DRAFT', completedSteps: ['IDENTITY', 'EDUCATION', 'CONFIRM'], snapshot,
  });
  assert.equal(r.ok, true, r.errors.join(' | '));
});

check('ثبت نهایی روی رکورد قفلشده رد میشود', () => {
  const r = canSubmitApplicant({
    status: 'SUBMITTED', completedSteps: ['IDENTITY', 'EDUCATION', 'CONFIRM'],
    snapshot: { accepted: true, ackLock: true, consentVersion: APPLICANT_CONSENT_VERSION },
  });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('قفل')));
});

check('ثبت نهایی با نقص مرحله رد میشود', () => {
  const r = canSubmitApplicant({
    status: 'DRAFT', completedSteps: ['IDENTITY'],
    snapshot: { accepted: true, ackLock: true, consentVersion: APPLICANT_CONSENT_VERSION },
  });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('مراحل')));
});

check('ماسک کد ملی فقط سه رقم ابتدایی و دو رقم انتهایی نشان میدهد', () => {
  assert.equal(maskApplicantNationalCode('0012345678'), '001****78');
  assert.equal(maskApplicantNationalCode('bad'), '—');
});

check('ماسک موبایل چهار رقم ابتدایی و سه رقم انتهایی نشان میدهد', () => {
  assert.equal(maskApplicantMobile('09123456789'), '0912****789');
  assert.equal(maskApplicantMobile('0912'), '—');
});

check('جزئیات audit فاقد PII و شمارهٔ دانشجویی است', () => {
  const details = buildApplicantAuditDetails({
    submissionId: 7,
    universityId: 2,
    action: 'APPLICANT_SUBMITTED',
    status: 'SUBMITTED',
    trackingCode: 'APF-1405-SHMS-A1B2C3D4',
  });
  assert.ok(details.includes('APPLICANT_SUBMITTED'));
  assert.ok(!details.includes('0012345678'));
  assert.ok(!details.includes('09123456789'));
  assert.ok(!details.includes('studentCode'));
  assert.ok(!details.includes('علی'));
});

check('مقادیر نامعتبر audit به null تبدیل میشوند', () => {
  const details = JSON.parse(buildApplicantAuditDetails({
    submissionId: -1, universityId: 0, action: '',
  }));
  assert.equal(details.submissionId, null);
  assert.equal(details.universityId, null);
  assert.equal(details.action, 'UNKNOWN');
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

check('نشست منقضی رد میشود', () => {
  const now = 1_800_000_000_000;
  const token = buildApplicantSessionToken({ submissionId: 12, universityId: 3, exp: now - 1 }, 'secret');
  assert.equal(verifyApplicantSessionToken(token, 'secret', now).ok, false);
});

check('نشست با کلید متفاوت رد میشود', () => {
  const now = 1_800_000_000_000;
  const token = buildApplicantSessionToken({ submissionId: 12, universityId: 3, exp: now + 60000 }, 'secret-a');
  assert.equal(verifyApplicantSessionToken(token, 'secret-b', now).ok, false);
});

check('دستکاری بدنهٔ نشست رد میشود', () => {
  const now = 1_800_000_000_000;
  const token = buildApplicantSessionToken({ submissionId: 12, universityId: 3, exp: now + 60000 }, 'secret');
  const [body, mac] = token.split('.');
  const forged = `${body}x.${mac}`;
  assert.equal(verifyApplicantSessionToken(forged, 'secret', now).ok, false);
});

check('نشست ناقص یا خالی رد میشود', () => {
  assert.equal(verifyApplicantSessionToken('', 'secret', 0).ok, false);
  assert.equal(verifyApplicantSessionToken('abc', 'secret', 0).ok, false);
  assert.equal(verifyApplicantSessionToken(null, 'secret', 0).ok, false);
});

check('نشست با شناسهٔ نامعتبر رد میشود', () => {
  const now = 1_800_000_000_000;
  const token = buildApplicantSessionToken({ submissionId: 0, universityId: 3, exp: now + 60000 }, 'secret');
  assert.equal(verifyApplicantSessionToken(token, 'secret', now).ok, false);
});

console.log(`\nنتیجه: ${passed} موفق، ${process.exitCode ? '1' : '0'} ناموفق`);
