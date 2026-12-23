/**
 * تست خالص هستهٔ اعتبار زمانی نقش (بدون دیتابیس، بدون Next/auth):
 *     npx tsx tests/role-validity-core.test.ts
 *
 * قرارداد migration 0182_role_validity:
 *  - هر دو سمت null → بدون محدودیت (فعال؛ رفتار پیشین).
 *  - now < validFrom → شروع‌نشده (غیرفعال).
 *  - now >= validUntil → منقضی (غیرفعال) — مرز دقیق: لحظهٔ validUntil منقضی است.
 *  - بازهٔ نادرست (validUntil <= validFrom) → غیرفعال/منقضی (ایمن‌گرا).
 */
import {
  filterActiveRoles,
  hasInvalidValidityRange,
  isRoleActive,
  roleExpiryInfo,
  type RoleValidityInput,
} from '../src/lib/role-validity-core.ts';

let pass = 0;
let failCount = 0;
function t(name: string, cond: boolean) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    failCount++;
    console.log(`  ✗ ${name}`);
  }
}

const NOW = new Date('2026-06-15T12:00:00.000Z');
const d = (iso: string) => new Date(iso);

console.log('── هر دو سمت null / بدون محدودیت');
t('null + null → فعال', isRoleActive({ validFrom: null, validUntil: null }, NOW) === true);
t('undefined + undefined → فعال', isRoleActive({}, NOW) === true);
t('فقط validFrom تهی + validUntil تهی → فعال', isRoleActive({ validFrom: undefined, validUntil: null }, NOW) === true);
t('status: بدون محدودیت', roleExpiryInfo({ validFrom: null, validUntil: null }, NOW) === 'بدون محدودیت');

console.log('── validUntil گذشته / مرز دقیق');
t(
  'validUntil گذشته → غیرفعال',
  isRoleActive({ validUntil: d('2026-06-14T23:59:59.999Z') }, NOW) === false,
);
t(
  'مرز دقیق: now === validUntil → منقضی (غیرفعال)',
  isRoleActive({ validUntil: NOW }, NOW) === false,
);
t(
  'validUntil یک میلی‌ثانیه بعد از now → فعال',
  isRoleActive({ validUntil: new Date(NOW.getTime() + 1) }, NOW) === true,
);
t('status در مرز validUntil → منقضی', roleExpiryInfo({ validUntil: NOW }, NOW) === 'منقضی');

console.log('── validFrom آینده');
t(
  'validFrom آینده → غیرفعال',
  isRoleActive({ validFrom: d('2026-06-16T00:00:00.000Z') }, NOW) === false,
);
t(
  'validFrom یک میلی‌ثانیه بعد از now → غیرفعال',
  isRoleActive({ validFrom: new Date(NOW.getTime() + 1) }, NOW) === false,
);
t(
  'مرز دقیق: now === validFrom → فعال',
  isRoleActive({ validFrom: NOW }, NOW) === true,
);
t('status: شروع‌نشده', roleExpiryInfo({ validFrom: d('2026-07-01') }, NOW) === 'شروع‌نشده');

console.log('── بازهٔ معتبر');
t(
  'بازهٔ باز (from < now < until) → فعال',
  isRoleActive({ validFrom: d('2026-01-01'), validUntil: d('2026-12-31T23:59:59.999Z') }, NOW) === true,
);
t(
  'status داخل بازه → فعال',
  roleExpiryInfo({ validFrom: d('2026-01-01'), validUntil: d('2026-12-31') }, NOW) === 'فعال',
);
t(
  'validFrom گذشته و validUntil آینده → فقط بازهٔ فعال',
  isRoleActive({ validFrom: d('2020-01-01'), validUntil: d('2030-01-01') }, NOW) === true,
);

console.log('── بازهٔ نادرست (until <= from)');
t('until === from → نادرست', hasInvalidValidityRange({ validFrom: NOW, validUntil: NOW }) === true);
t('until قبل از from → نادرست', hasInvalidValidityRange({ validFrom: d('2026-12-01'), validUntil: d('2026-01-01') }) === true);
t('after از from → معتبر', hasInvalidValidityRange({ validFrom: d('2026-01-01'), validUntil: d('2026-12-01') }) === false);
t('یک سمت null → نادرست نیست', hasInvalidValidityRange({ validFrom: d('2026-01-01'), validUntil: null }) === false);
t('بازهٔ نادرست → غیرفعال', isRoleActive({ validFrom: d('2026-12-01'), validUntil: d('2026-01-01') }, NOW) === false);
t('بازهٔ نادرست → status منقضی', roleExpiryInfo({ validFrom: d('2026-12-01'), validUntil: d('2026-01-01') }, NOW) === 'منقضی');

console.log('── filter مخلوط');
const mixed: RoleValidityInput[] = [
  { validFrom: null, validUntil: null }, // فعال (بدون محدودیت)
  { validFrom: d('2026-01-01'), validUntil: d('2026-12-31') }, // فعال (داخل بازه)
  { validFrom: d('2026-07-01'), validUntil: null }, // شروع‌نشده
  { validUntil: d('2026-01-01') }, // منقضی
  { validFrom: d('2026-07-01'), validUntil: d('2026-08-01') }, // شروع‌نشده
  { validFrom: d('2026-12-01'), validUntil: d('2026-01-01') }, // بازهٔ نادرست
  { validFrom: d('2020-01-01'), validUntil: null }, // فعال
];
const kept = filterActiveRoles(mixed, NOW);
t('فقط ۳ نقش فعال می‌مانند', kept.length === 3);
t(
  'همان اشیای ورودی (بدون کپی) برگردانده می‌شوند',
  kept.every(r => mixed.includes(r)),
);
t(
  'ترتیب ورودی حفظ می‌شود',
  kept[0] === mixed[0] && kept[1] === mixed[1] && kept[2] === mixed[6],
);
t('لیست خالی → خالی', filterActiveRoles([], NOW).length === 0);

console.log('── انواع ورودی (Date | string | number)');
t(
  'رشتهٔ ISO برای validFrom/validUntil',
  isRoleActive({ validFrom: '2026-01-01T00:00:00.000Z', validUntil: '2027-01-01T00:00:00.000Z' }, NOW) === true,
);
t(
  'timestamp عددی برای validUntil (آینده) → فعال',
  isRoleActive({ validUntil: Date.parse('2027-01-01T00:00:00.000Z') }, NOW) === true,
);
t(
  'timestamp عددی برای validUntil (گذشته) → غیرفعال',
  isRoleActive({ validUntil: Date.parse('2020-01-01T00:00:00.000Z') }, NOW) === false,
);
t(
  'رشتهٔ تهی → مانند null (بدون محدودیت)',
  isRoleActive({ validFrom: '   ', validUntil: '' }, NOW) === true,
);
t(
  'تاریخ نامعتبر → مانند null تفسیر می‌شود (بدون محدودیت)',
  isRoleActive({ validFrom: 'not-a-date' }, NOW) === true,
);

console.log('── now نامعتبر');
t('now نامعتبر → غیرفعال (fail-closed)', isRoleActive({}, new Date('nope')) === false);

console.log(`\nنتیجه: ${pass} موفق، ${failCount} ناموفق`);
if (failCount > 0) process.exit(1);
