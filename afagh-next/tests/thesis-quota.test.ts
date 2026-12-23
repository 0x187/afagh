/**
 * ════════════════════════════════════════════════════════════════════════
 *  سهمیهٔ راهنمایی پایان‌نامه — منطق خالص، بدون DB
 *
 *  این تست فقط توابع «خالص» `src/lib/thesis/types.ts` را می‌سنجد:
 *    • ریاضیات ظرفیت (باقی‌مانده/مصرف/سرریز/فضای آزاد)
 *    • اعتبارسنجی و توزیع درصد مشارکت
 *    • تجزیهٔ مدارک الزامی از مقدار تنظیمات
 *    • وضعیت‌های «فعال» درخواست (که ظرفیت را اشغال نگه می‌دارند)
 *
 *  قاعدهٔ کلیدی: ظرفیت تأییدنشده (`approvedCapacity == null`) هرگز نباید
 *  رزرو بسازد و باقی‌مانده هرگز منفی نمی‌شود.
 * ════════════════════════════════════════════════════════════════════════
 */
import {
  ACTIVE_REQUEST_STATUSES,
  REQUEST_STATUSES,
  defaultContributionPercents,
  isActiveRequestStatus,
  parseRequiredDocumentCodes,
  quotaHasRoom,
  quotaOverflow,
  quotaRemaining,
  quotaUsed,
  validateContributionPercents,
  type QuotaCapacityLike,
  type SupervisionMemberRole,
} from '../src/lib/thesis/types.ts';

let pass = 0;
let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else {
    fail++;
    console.log(`  ✗ ${name}\n      got:  ${JSON.stringify(got)}\n      want: ${JSON.stringify(want)}`);
  }
};
const ok = (name: string, cond: boolean) => eq(name, cond, true);

const quota = (extra: Partial<QuotaCapacityLike> = {}): QuotaCapacityLike => ({
  approvedCapacity: 5,
  reservedCount: 0,
  confirmedCount: 0,
  legacyConfirmedCount: 0,
  ...extra,
});

const sum = (items: { percent: number }[]) =>
  Math.round(items.reduce((s, i) => s + i.percent, 0) * 100) / 100;

console.log('--- ۱. quotaRemaining: سهمیهٔ تأییدنشده و ظرفیت صفر ---');
eq('approvedCapacity=null → ۰ (هرگز رزرو نمی‌سازد)', quotaRemaining(quota({ approvedCapacity: null })), 0);
eq('approvedCapacity=null با شمارنده‌های مثبت → باز هم ۰',
  quotaRemaining(quota({ approvedCapacity: null, reservedCount: 2, confirmedCount: 1 })), 0);
eq('approvedCapacity=undefined → ۰',
  quotaRemaining({ ...quota(), approvedCapacity: undefined as unknown as null }), 0);
eq('ظرفیت صفر → ۰', quotaRemaining(quota({ approvedCapacity: 0 })), 0);
ok('ظرفیت صفر: فضای آزاد ندارد', quotaHasRoom(quota({ approvedCapacity: 0 })) === false);
eq('ظرفیت صفر: مصرف ۰', quotaUsed(quota({ approvedCapacity: 0 })), 0);
ok('ظرفیت صفر: سرریز ندارد', quotaOverflow(quota({ approvedCapacity: 0 })) === false);
eq('approvedCapacity=null: hasRoom=false', quotaHasRoom(quota({ approvedCapacity: null })), false);

console.log('--- ۲. quotaRemaining / quotaUsed: رزرو + تأییدشده + قدیمی ---');
eq('خالی از مصرف: ۵', quotaRemaining(quota()), 5);
eq('یک رزرو: ۴', quotaRemaining(quota({ reservedCount: 1 })), 4);
eq('یک تأییدشده: ۴', quotaRemaining(quota({ confirmedCount: 1 })), 4);
eq('یک قدیمی: ۴', quotaRemaining(quota({ legacyConfirmedCount: 1 })), 4);
eq('رزرو+تأییدشده: ۳', quotaRemaining(quota({ reservedCount: 1, confirmedCount: 1 })), 3);
eq('مجموع سه شمارنده: ۵-(۱+۲+۲)=۰',
  quotaRemaining(quota({ approvedCapacity: 8, reservedCount: 1, confirmedCount: 2, legacyConfirmedCount: 2 })), 3);
eq('quotaUsed مجموع سه شمارنده است',
  quotaUsed(quota({ reservedCount: 1, confirmedCount: 2, legacyConfirmedCount: 3 })), 6);
eq('quotaUsed به ظرفیت کاری ندارد', quotaUsed(quota({ approvedCapacity: 0, reservedCount: 2 })), 2);
ok('پر شدن دقیق: hasRoom=false', quotaHasRoom(quota({ reservedCount: 2, confirmedCount: 2, legacyConfirmedCount: 1 })) === false);
ok('یک جای خالی: hasRoom=true', quotaHasRoom(quota({ reservedCount: 2, confirmedCount: 2 })) === true);

console.log('--- ۳. سرریز دادهٔ قدیمی: هرگز منفی نمی‌شود ---');
const overflowed = quota({ approvedCapacity: 3, reservedCount: 1, confirmedCount: 2, legacyConfirmedCount: 2 });
eq('بیش از سقف: باقی‌مانده ۰ (نه منفی)', quotaRemaining(overflowed), 0);
eq('بیش از سقف: مصرف ۵', quotaUsed(overflowed), 5);
ok('بیش از سقف: quotaOverflow=true', quotaOverflow(overflowed) === true);
ok('بیش از سقف: hasRoom=false', quotaHasRoom(overflowed) === false);
eq('approvedCapacity=null: overflow=false حتی با مصرف بالا',
  quotaOverflow({ approvedCapacity: null, reservedCount: 9, confirmedCount: 9, legacyConfirmedCount: 9 }), false);
ok('دقیقاً برابر سقف: overflow=false',
  quotaOverflow(quota({ approvedCapacity: 3, reservedCount: 1, confirmedCount: 1, legacyConfirmedCount: 1 })) === false);
eq('دقیقاً برابر سقف: باقی‌مانده ۰',
  quotaRemaining(quota({ approvedCapacity: 3, reservedCount: 1, confirmedCount: 1, legacyConfirmedCount: 1 })), 0);
eq('ظرفیت منفیِ ناسازگار هم باقی‌ماندهٔ منفی نمی‌دهد',
  quotaRemaining(quota({ approvedCapacity: -2, reservedCount: 0 })), 0);
ok('هر ترکیبی از شمارنده‌ها → remaining >= 0 (پیمایش)',
  [
    [0, 0, 0, 0], [1, 0, 0, 1], [2, 3, 4, 9], [0, 5, 5, 5], [7, 1, 1, 1],
  ].every(([cap, r, c, l]) =>
    quotaRemaining({ approvedCapacity: cap, reservedCount: r, confirmedCount: c, legacyConfirmedCount: l }) >= 0));

console.log('--- ۴. validateContributionPercents: حالت‌های مرزی ---');
const role = (percent: number, r: SupervisionMemberRole = 'SUPERVISOR') => ({ role: r, percent });

eq('فهرست خالی → معتبر و خالی',
  validateContributionPercents([]), { ok: true, normalized: [] });
eq('همه صفر → معتبر (حالت «مساوی/پیش‌فرض»)',
  validateContributionPercents([role(0), role(0, 'CO_SUPERVISOR')]),
  { ok: true, normalized: [role(0), role(0, 'CO_SUPERVISOR')] });
eq('جمع ۱۰۰ → معتبر',
  validateContributionPercents([role(60), role(40, 'CO_SUPERVISOR')]),
  { ok: true, normalized: [role(60), role(40, 'CO_SUPERVISOR')] });
eq('جمع ۹۹٬۹۹ (درون تلورانس ۰٬۰۱) → معتبر',
  validateContributionPercents([role(49.99), role(50, 'CO_SUPERVISOR')]),
  { ok: true, normalized: [role(49.99), role(50, 'CO_SUPERVISOR')] });
eq('جمع ۹۹٬۹ (بیرون تلورانس) → نامعتبر',
  validateContributionPercents([role(49.9), role(50, 'CO_SUPERVISOR')]).ok, false);
eq('جمع ۱۰۱ → نامعتبر',
  validateContributionPercents([role(51), role(50, 'CO_SUPERVISOR')]).ok, false);
eq('درصد منفی → نامعتبر',
  validateContributionPercents([role(-1), role(101, 'CO_SUPERVISOR')]).ok, false);
eq('درصد بیش از ۱۰۰ برای یک نفر → نامعتبر',
  validateContributionPercents([role(150)]).ok, false);
eq('یک نقش با ۱۰۰ → معتبر', validateContributionPercents([role(100)]).ok, true);
eq('یک نقش با ۹۹٬۹۹ → در تلورانس معتبر است',
  validateContributionPercents([role(99.99)]).ok, true);
eq('درصد اعشاری سه‌رقمی گرد می‌شود و جمع در تلورانس پذیرفته می‌شود',
  validateContributionPercents([role(33.333), role(33.333, 'CO_SUPERVISOR'), role(33.334, 'ADVISOR_1')]),
  { ok: true, normalized: [role(33.33), role(33.33, 'CO_SUPERVISOR'), role(33.33, 'ADVISOR_1')] });
eq('درصد غیرعددی نامعتبر است',
  validateContributionPercents([role(Number.NaN), role(100, 'CO_SUPERVISOR')]).ok, false);
ok('پیام خطای درصد بیرون از بازه، نام نقش را دارد',
  (() => {
    const r = validateContributionPercents([role(200)]);
    return r.ok === false && r.error.includes('استاد راهنمای اول');
  })());

console.log('--- ۵. defaultContributionPercents: ۱ تا ۴ نقش ---');
const roles = (n: number): SupervisionMemberRole[] =>
  ['SUPERVISOR', 'CO_SUPERVISOR', 'ADVISOR_1', 'ADVISOR_2'].slice(0, n) as SupervisionMemberRole[];

eq('بدون نقش → خالی', defaultContributionPercents([]), []);
for (const n of [1, 2, 3, 4]) {
  const out = defaultContributionPercents(roles(n));
  eq(`${n} نقش: تعداد حفظ می‌شود`, out.length, n);
  eq(`${n} نقش: جمع = ۱۰۰`, sum(out), 100);
  eq(`${n} نقش: ترتیب نقش‌ها حفظ می‌شود`, out.map((o) => o.role), roles(n));
  ok(`${n} نقش: هر درصد بین ۰ و ۱۰۰`, out.every((o) => o.percent >= 0 && o.percent <= 100));
}
eq('۱ نقش → ۱۰۰ برای همان نقش', defaultContributionPercents(roles(1)), [role(100)]);
eq('۲ نقش → ۵۰/۵۰',
  defaultContributionPercents(roles(2)), [role(50), role(50, 'CO_SUPERVISOR')]);
eq('۳ نقش → باقی‌ماندهٔ رُند به نفر اول',
  defaultContributionPercents(roles(3)),
  [role(33.34), role(33.33, 'CO_SUPERVISOR'), role(33.33, 'ADVISOR_1')]);
eq('۴ نقش → ۲۵/۲۵/۲۵/۲۵',
  defaultContributionPercents(roles(4)),
  [role(25), role(25, 'CO_SUPERVISOR'), role(25, 'ADVISOR_1'), role(25, 'ADVISOR_2')]);
eq('خروجی پیش‌فرض با اعتبارسنجی سازگار است (۳ نقش)',
  validateContributionPercents(defaultContributionPercents(roles(3))).ok, true);
eq('خروجی پیش‌فرض با اعتبارسنجی سازگار است (۴ نقش)',
  validateContributionPercents(defaultContributionPercents(roles(4))).ok, true);

console.log('--- ۶. parseRequiredDocumentCodes: تجزیهٔ تنظیمات ---');
eq('ویرگول انگلیسی', parseRequiredDocumentCodes('PROPOSAL,SUPPORT_LETTER'), ['PROPOSAL', 'SUPPORT_LETTER']);
eq('ویرگول فارسی «،»', parseRequiredDocumentCodes('PROPOSAL،SUPPORT_LETTER'), ['PROPOSAL', 'SUPPORT_LETTER']);
eq('فاصله به‌جای جداکننده', parseRequiredDocumentCodes('PROPOSAL SUPPORT_LETTER'), ['PROPOSAL', 'SUPPORT_LETTER']);
eq('فاصله‌های اضافی دور و بین', parseRequiredDocumentCodes('  PROPOSAL ,  SUPPORT_LETTER  '), ['PROPOSAL', 'SUPPORT_LETTER']);
eq('حروف کوچک → بزرگ', parseRequiredDocumentCodes('proposal,similarity'), ['PROPOSAL', 'SIMILARITY']);
eq('تکرار حذف می‌شود', parseRequiredDocumentCodes('PROPOSAL,PROPOSAL,proposal'), ['PROPOSAL']);
eq('کد ناشناخته حذف می‌شود', parseRequiredDocumentCodes('FOO,PROPOSAL,BAR'), ['PROPOSAL']);
eq('همه ناشناخته → خالی', parseRequiredDocumentCodes('FOO,BAR'), []);
eq('رشتهٔ خالی → خالی', parseRequiredDocumentCodes(''), []);
eq('null → خالی', parseRequiredDocumentCodes(null), []);
eq('undefined → خالی', parseRequiredDocumentCodes(undefined), []);
eq('فقط جداکننده‌ها → خالی', parseRequiredDocumentCodes(' , ،  '), []);
eq('هر پنج کد شناخته‌شده حفظ می‌شوند',
  parseRequiredDocumentCodes('PROPOSAL,SUPPORT_LETTER,IP_ASSIGNMENT,SIMILARITY,FINAL_THESIS'),
  ['PROPOSAL', 'SUPPORT_LETTER', 'IP_ASSIGNMENT', 'SIMILARITY', 'FINAL_THESIS']);

console.log('--- ۷. isActiveRequestStatus: همهٔ وضعیت‌ها ---');
const expectedActive = new Set(['SUBMITTED', 'SUPERVISOR_APPROVED', 'CONFIRMED']);
eq('فهرست ثابت فعال‌ها', [...ACTIVE_REQUEST_STATUSES].sort(), [...expectedActive].sort());
for (const status of REQUEST_STATUSES) {
  eq(`${status} → ${expectedActive.has(status) ? 'فعال' : 'غیرفعال'}`,
    isActiveRequestStatus(status), expectedActive.has(status));
}
eq('null → غیرفعال', isActiveRequestStatus(null), false);
eq('undefined → غیرفعال', isActiveRequestStatus(undefined), false);
eq('رشتهٔ خالی → غیرفعال', isActiveRequestStatus(''), false);
eq('وضعیت ناشناخته → غیرفعال', isActiveRequestStatus('WHATEVER'), false);
eq('حروف کوچک وضعیت فعال شناخته نمی‌شود (تطابق دقیق)',
  isActiveRequestStatus('submitted'), false);

console.log(`\nنتیجه: ${pass} موفق | ${fail} شکست`);
process.exit(fail === 0 ? 0 : 1);
