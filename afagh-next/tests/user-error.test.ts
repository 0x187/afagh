/**
 * تست پیام‌های امن و قابل‌فهم خطا برای کاربر.
 */
import { strict as assert } from 'node:assert';
import {
  formatActionError,
  friendlyErrorMessage,
  friendlyErrorNextStep,
  toUserFacingError,
} from '../src/lib/user-error';

let pass = 0;
const ok = (name: string, fn: () => void) => {
  fn();
  pass++;
  console.log(`  ✓ ${name}`);
};

console.log('\n- user-error -');

ok('پیام فارسی امن حفظ می‌شود', () => {
  assert.equal(friendlyErrorMessage(new Error('مهلت حذف و اضافه بسته است.')), 'مهلت حذف و اضافه بسته است.');
});

ok('خطای فنی SQL/stack لو نمی‌رود', () => {
  const msg = friendlyErrorMessage(new Error('duplicate key value violates unique constraint "users_national_code_idx"'));
  assert.equal(msg, 'در انجام این عملیات مشکلی پیش آمد.');
  assert(!/duplicate|constraint|users_national_code_idx/i.test(msg));
});

ok('خطای شبکه به پیام قابل اقدام تبدیل می‌شود', () => {
  const u = toUserFacingError(new Error('fetch failed ECONNRESET'));
  assert.match(u.message, /اتصال|ارتباط|سامانه/);
  assert.ok(u.nextStep && u.nextStep.length > 10);
});

ok('خطای دسترسی پیام روشن دارد', () => {
  const u = toUserFacingError(new Error('Forbidden: permission denied'));
  assert.match(u.message, /دسترسی/);
});

ok('خطای احراز هویت پیام روشن دارد', () => {
  const u = toUserFacingError(new Error('Unauthorized'));
  assert.match(u.message, /وارد سامانه/);
});

ok('خطای rate limit پیام روشن دارد', () => {
  const u = toUserFacingError(new Error('Too many requests'));
  assert.match(u.message, /تعداد تلاش/);
});

ok('formatActionError شکل استاندارد برمی‌گرداند', () => {
  const r = formatActionError(new Error('ETIMEDOUT'));
  assert.equal(r.ok, false);
  assert.match(r.error, /زمان مجاز|سامانه/);
  assert.ok(r.nextStep);
});

ok('پیام خالی fallback می‌گیرد', () => {
  assert.equal(friendlyErrorMessage('', 'خطای پیش‌بینی‌نشده رخ داد.'), 'خطای پیش‌بینی‌نشده رخ داد.');
  assert.equal(friendlyErrorNextStep('', 'دوباره تلاش کنید.'), 'دوباره تلاش کنید.');
});

console.log(`\n${pass} checks passed.`);
