/**
 * تست منطق خالص پیگیری عمومی درخواست (P0-04).
 */
import {
  TRACK_CODE_MAX_LENGTH,
  TRACK_NOT_FOUND_MESSAGE,
  TRACK_RATE_LIMITED_MESSAGE,
  isValidTrackingCodeShape,
  mapStatusToPublicStage,
  normalizeTrackingCode,
} from '../src/lib/track-request-core';

let failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failed += 1;
  console.log(`${ok ? '✅' : '❌'} ${name}${ok ? '' : ` — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`}`);
}

// ── normalizeTrackingCode ──
check('حذف فاصله و uppercase', normalizeTrackingCode('  cert-1405-00001 '), 'CERT-1405-00001');
check('ارقام فارسی به انگلیسی', normalizeTrackingCode('CERT-۱۴۰۵-۰۰۰۰۱'), 'CERT-1405-00001');
check('ارقام عربی به انگلیسی', normalizeTrackingCode('CERT-١٤٠٥-٠٠٠٠١'), 'CERT-1405-00001');
check('حذف نیم‌فاصله', normalizeTrackingCode('CERT\u200c-1405'), 'CERT-1405');
check('ورودی null → خالی', normalizeTrackingCode(null), '');
check('ورودی undefined → خالی', normalizeTrackingCode(undefined), '');
check('طول بیش از سقف بریده می‌شود', normalizeTrackingCode('A'.repeat(50)).length, TRACK_CODE_MAX_LENGTH);

// ── isValidTrackingCodeShape ──
check('کد معتبر', isValidTrackingCodeShape('CERT-1405-00001'), true);
check('کد کوتاه نامعتبر', isValidTrackingCodeShape('AB'), false);
check('کد خالی نامعتبر', isValidTrackingCodeShape(''), false);
check('کد با کاراکتر نامعتبر', isValidTrackingCodeShape('CERT/1405'), false);
check('کد با فاصله نامعتبر', isValidTrackingCodeShape('CERT 1405'), false);

// ── mapStatusToPublicStage ──
check('SUBMITTED', mapStatusToPublicStage('SUBMITTED').label, 'ثبت‌شده');
check('IN_REVIEW', mapStatusToPublicStage('IN_REVIEW').label, 'در حال بررسی');
check('APPROVED', mapStatusToPublicStage('APPROVED').label, 'تأییدشده');
check('READY_TO_PRINT', mapStatusToPublicStage('READY_TO_PRINT').label, 'آمادهٔ دریافت');
check('REJECTED', mapStatusToPublicStage('REJECTED').label, 'ردشده');
check('CANCELLED', mapStatusToPublicStage('CANCELLED').label, 'لغوشده');
check('RETURNED', mapStatusToPublicStage('RETURNED').label, 'نیازمند اصلاح');
check('وضعیت ناشناخته fallback', mapStatusToPublicStage('SOMETHING').label, 'در حال پیگیری');
check('null fallback', mapStatusToPublicStage(null).label, 'در حال پیگیری');
check('lowercase هم شناخته می‌شود', mapStatusToPublicStage('in_review').label, 'در حال بررسی');
check('مرحله در بازهٔ ۱..totalSteps', (() => {
  for (const s of ['DRAFT', 'SUBMITTED', 'IN_REVIEW', 'RETURNED', 'APPROVED', 'READY_TO_PRINT', 'REJECTED', 'CANCELLED', 'X']) {
    const st = mapStatusToPublicStage(s);
    if (st.step < 1 || st.step > st.totalSteps) return false;
  }
  return true;
})(), true);

// پیام‌های عمومی بدون افشای جزئیات
check('پیام ناموجود عمومی است', TRACK_NOT_FOUND_MESSAGE.includes('یافت نشد'), true);
check('پیام محدودیت عمومی است', TRACK_RATE_LIMITED_MESSAGE.includes('بیش از حد مجاز'), true);

if (failed > 0) {
  console.error(`\n${failed} تست شکست خورد.`);
  process.exit(1);
}
console.log('\nهمهٔ تست‌های track-request سبز شد.');
