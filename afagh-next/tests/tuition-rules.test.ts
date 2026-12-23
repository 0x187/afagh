/**
 * تست موتور انتخاب قاعدهٔ شهریه — مستقیماً روی کد واقعی اجرا می‌شود:
 *     npm test
 *
 * چون src/lib/tuition-rules.ts هیچ وابستگی به دیتابیس یا Next ندارد، بدون
 * نیاز به PostgreSQL قابل اجراست.
 */
import fs from 'node:fs';
import { mapLegacyFeeRules, normalizeEquivFixedMode, pickFeeRule, shouldChargeFixed, termTypeOf, toNum } from '../src/lib/tuition-rules.ts';
import { resolveTuitionRule, type TuitionRuleLike } from '../src/lib/tuition-resolver.ts';
import { pickTariffRate, shiftPriceCodeYear, tariffAmountOrZero, tariffCourseAmount, type TariffRate } from '../src/lib/tuition-tariff-core.ts';

let pass = 0;
let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}\n      got:  ${JSON.stringify(got)}\n      want: ${JSON.stringify(want)}`); }
};

// قواعد نمونه (مقطع ۱ = کارشناسی):
//  A(1): عمومی، بدون کلید              → ثابت ۱۰۰۰، هر واحد ۱۰۰
//  B(2): نوع ترم NORMAL                → ثابت ۲۰۰۰
//  C(3): نوع ترم EQUIVALENCE           → ثابت ۵۰۰۰
//  D(4): نوع ترم NORMAL + درس TRANSFER → هر واحد ۹۰۰ (نرخ معادل‌سازی)
//  E(5): مقطع ۱ + نوع ترم EQUIVALENCE  → ثابت ۷۰۰۰
const rules = [
  { id: 1, degreeLevelId: null, termType: null,          offeringType: null,       fixedTuition: '1000', perUnitTuition: '100', effectiveFromYear: null },
  { id: 2, degreeLevelId: null, termType: 'NORMAL',      offeringType: null,       fixedTuition: '2000', perUnitTuition: '0',   effectiveFromYear: null },
  { id: 3, degreeLevelId: null, termType: 'EQUIVALENCE', offeringType: null,       fixedTuition: '5000', perUnitTuition: '0',   effectiveFromYear: null },
  { id: 4, degreeLevelId: null, termType: 'NORMAL',      offeringType: 'TRANSFER', fixedTuition: '0',    perUnitTuition: '900', effectiveFromYear: null },
  { id: 5, degreeLevelId: 1,    termType: 'EQUIVALENCE', offeringType: null,       fixedTuition: '7000', perUnitTuition: '0',   effectiveFromYear: null },
];

console.log('\n۱) شهریهٔ ثابت فقط از قواعد سطح ترم می‌آید (نه قاعدهٔ مخصوص نوع درس)');
eq('بدون termLevelOnly قاعدهٔ مقید به TRANSFER برنده می‌شد (ریشهٔ باگ)',
  pickFeeRule(rules, { degreeLevelId: 1, termType: 'NORMAL', offeringType: null })?.id, 4);
const fixed = pickFeeRule(rules, { degreeLevelId: 1, termType: 'NORMAL', termLevelOnly: true });
eq('با termLevelOnly قاعدهٔ سطح ترم (B) برنده است', fixed?.id, 2);
eq('شهریهٔ ثابت ترم عادی = ۲۰۰۰', fixed?.fixedTuition, 2000);

console.log('\n۲) شهریهٔ ثابت ترم معادل‌سازی از قاعدهٔ سطح ترمِ همان نوع می‌آید');
const eqFixed = pickFeeRule(rules, { degreeLevelId: 1, termType: 'EQUIVALENCE', termLevelOnly: true });
eq('قاعدهٔ E (مقطع + نوع ترم) برنده است', eqFixed?.id, 5);
eq('شهریهٔ ثابت معادل‌سازی = ۷۰۰۰', eqFixed?.fixedTuition, 7000);

console.log('\n۳) شهریهٔ متغیر بر اساس نوع گذراندن درس');
eq('درس TRANSFER → قاعدهٔ D', pickFeeRule(rules, { degreeLevelId: 1, termType: 'NORMAL', offeringType: 'TRANSFER' })?.id, 4);
eq('نرخ هر واحد معادل‌سازی = ۹۰۰', pickFeeRule(rules, { degreeLevelId: 1, termType: 'NORMAL', offeringType: 'TRANSFER' })?.perUnitTuition, 900);
eq('درس NORMAL → قاعدهٔ D تطبیق نمی‌خورد، B می‌آید', pickFeeRule(rules, { degreeLevelId: 1, termType: 'NORMAL', offeringType: 'NORMAL' })?.id, 2);
eq('ترم تابستان → نرخ عمومی ۱۰۰', pickFeeRule(rules, { degreeLevelId: 1, termType: 'SUMMER', offeringType: 'NORMAL' })?.perUnitTuition, 100);

console.log('\n۴) اولویت خاص‌بودن و شکنندهٔ تساوی');
eq('مقطع‌دار بر بدون‌مقطع مقدم است', pickFeeRule(rules, { degreeLevelId: 1, termType: 'EQUIVALENCE', termLevelOnly: true })?.id, 5);
eq('برای مقطع دیگر (۲) قاعدهٔ مقطع‌دار تطبیق نمی‌خورد', pickFeeRule(rules, { degreeLevelId: 2, termType: 'EQUIVALENCE', termLevelOnly: true })?.id, 3);
const ties = [
  { id: 10, degreeLevelId: null, termType: null, offeringType: null, fixedTuition: '1', perUnitTuition: '0', effectiveFromYear: 1400 },
  { id: 11, degreeLevelId: null, termType: null, offeringType: null, fixedTuition: '2', perUnitTuition: '0', effectiveFromYear: 1403 },
];
eq('ورودی جدیدتر برنده است', pickFeeRule(ties, { degreeLevelId: null, termType: 'NORMAL', entryYear: 1404 })?.id, 11);
eq('قاعدهٔ مؤثر در آینده کنار گذاشته می‌شود', pickFeeRule(ties, { degreeLevelId: null, termType: 'NORMAL', entryYear: 1401 })?.id, 10);

console.log('\n۵) رفتارهای لبه‌ای');
eq('بدون قاعدهٔ منطبق → null', pickFeeRule([], { degreeLevelId: 1, termType: 'NORMAL' }), null);
eq('toNum رشتهٔ عددی را عدد می‌کند', toNum('1250'), 1250);
eq('toNum برای مقدار نامعتبر صفر می‌دهد', toNum('abc'), 0);
eq('toNum برای null صفر می‌دهد', toNum(null), 0);

console.log('\n۶) تشخیص نوع ترم (termTypeOf) — از جمله ترم‌های معادل‌سازی قدیمی');
// ترم معادل‌سازی که پیش از افزودن ستون termType ساخته شده و NORMAL پیش‌فرض خورده است
eq('ترمیم: 00EQ1 با termType=NORMAL هم معادل‌سازی شناخته می‌شود',
  termTypeOf({ termType: 'NORMAL', termCode: '00EQ1' }), 'EQUIVALENCE');
eq('پیشوند با فاصله/حروف بزرگ هم تشخیص داده می‌شود',
  termTypeOf({ termType: null, termCode: ' 00eq7 ' }), 'EQUIVALENCE');
eq('پیشوند 00EQ بر ستون termType مقدم است (دادهٔ قدیمی NORMAL دارد)',
  termTypeOf({ termType: 'NORMAL', termCode: '00EQ9' }), 'EQUIVALENCE');
eq('ترم عادیِ دارای termType صریح دست‌نخورده می‌ماند',
  termTypeOf({ termType: 'NORMAL', termCode: '1404-1' }), 'NORMAL');
eq('ترم عادی بدون پیشوند → NORMAL', termTypeOf({ termType: null, termCode: '1404-1' }), 'NORMAL');
eq('پرچم isSummer → SUMMER', termTypeOf({ termType: null, termCode: '1404-3', isSummer: 1 }), 'SUMMER');
eq('ترتیب: termType صریح بر isSummer مقدم است', termTypeOf({ termType: 'EQUIVALENCE', isSummer: 1 }), 'EQUIVALENCE');

console.log('\n۷) اثر عملی ترمیم: شهریهٔ ثابت ترم قدیمی معادل‌سازی');
const legacyTermType = termTypeOf({ termType: 'NORMAL', termCode: '00EQ2' });
const legacyRule = pickFeeRule(rules, { degreeLevelId: 1, termType: legacyTermType, termLevelOnly: true });
eq('ترمیم‌شده به قاعدهٔ معادل‌سازی می‌رسد (id 5، ثابت ۷۰۰۰) نه قاعدهٔ ترم عادی', legacyRule?.id, 5);
eq('شهریهٔ ثابت صحیح است', legacyRule?.fixedTuition, 7000);

console.log('\n۸) پل: قواعد مالی قدیمی → قواعد موتور جدید');
const legacy = [
  // دو ترم عادیِ هم‌مقطع از دو سال متفاوت → باید در یک قاعده جمع شوند (آخرین ترم برنده)
  { degreeLevelId: 1, termType: 'NORMAL' as const, termCode: '1402-1', fixedTuition: '1000', perUnitTuition: '50', termSortKey: 10 },
  { degreeLevelId: 1, termType: 'NORMAL' as const, termCode: '1403-1', fixedTuition: '1500', perUnitTuition: '60', termSortKey: 11 },
  // ترم تابستان همان مقطع
  { degreeLevelId: 1, termType: 'SUMMER' as const, termCode: '1403-3', fixedTuition: '0', perUnitTuition: '80', termSortKey: 12 },
  // قاعدهٔ بی‌اثر (هر دو صفر) → باید دور ریخته شود
  { degreeLevelId: 2, termType: 'NORMAL' as const, termCode: '1403-1', fixedTuition: '0', perUnitTuition: '0', termSortKey: 13 },
];
const drafts = mapLegacyFeeRules(legacy);
eq('تعداد پیش‌نویس‌ها (جمع‌شده + بی‌اثر حذف‌شده)', drafts.length, 2);
const normal = drafts.find(d => d.termType === 'NORMAL');
eq('ترم‌های هم‌نوع جمع شدند و نرخ آخرین ترم ماند', normal?.fixedTuition, 1500);
eq('نرخ هر واحد آخرین ترم', normal?.perUnitTuition, 60);
eq('offeringType در پل همیشه خالی است', normal?.offeringType, null);
eq('ترم تابستان جدا نگه داشته شد', drafts.some(d => d.termType === 'SUMMER' && d.perUnitTuition === 80), true);
eq('قاعدهٔ کاملاً صفر حذف شد', drafts.some(d => d.degreeLevelId === 2), false);

// نکتهٔ کلیدی: effectiveFromYear باید خالی بماند، وگرنه دانشجوی ورودی قدیمی نرخ را از دست می‌دهد
eq('effectiveFromYear عمداً خالی است', drafts.every(d => d.effectiveFromYear === null), true);
eq('یادداشت، ترم مبدأ را ثبت می‌کند', normal?.note.includes('1403-1'), true);

// خروجی پل باید واقعاً توسط pickFeeRule قابل انتخاب باشد — برای هر ورودی
const imported = drafts.map((d, i) => ({ id: 100 + i, ...d }));
eq('ورودی ۱۴۰۰ هم نرخ را می‌گیرد (نه فقط ورودی جدید)',
  pickFeeRule(imported, { degreeLevelId: 1, termType: 'NORMAL', termLevelOnly: true, entryYear: 1400 })?.fixedTuition, 1500);
eq('ورودی ۱۴۰۳ هم همان نرخ را می‌گیرد',
  pickFeeRule(imported, { degreeLevelId: 1, termType: 'NORMAL', termLevelOnly: true, entryYear: 1403 })?.fixedTuition, 1500);
eq('دانشجوی بدون ورودی ثبت‌شده هم نرخ را می‌گیرد',
  pickFeeRule(imported, { degreeLevelId: 1, termType: 'NORMAL', termLevelOnly: true, entryYear: null })?.fixedTuition, 1500);
eq('همان قاعده به ترم معادل‌سازی نشت نمی‌کند',
  pickFeeRule(imported, { degreeLevelId: 1, termType: 'EQUIVALENCE', termLevelOnly: true, entryYear: 1403 }), null);

console.log('\n۹) سیاست شهریهٔ ثابت معادل‌سازی (EQUIV_FIXED_TUITION_MODE)');
eq('پیش‌فرض: مقدار ناشناخته به ONCE برمی‌گردد', normalizeEquivFixedMode(''), 'ONCE');
eq('مقدار نامعتبر هم به ONCE برمی‌گردد', normalizeEquivFixedMode('SOMETHING'), 'ONCE');
eq('حروف کوچک/فاصله پذیرفته می‌شود', normalizeEquivFixedMode(' per_term '), 'PER_TERM');
eq('NONE تشخیص داده می‌شود', normalizeEquivFixedMode('none'), 'NONE');

// سناریوی واقعی: ۴۵ واحد معادل‌سازی = ۳ نیمسال 00EQ
const terms = [false, false, false]; // [نوبت اول، دوم، سوم]
const countFixed = (mode: 'ONCE' | 'PER_TERM' | 'NONE') =>
  terms.map((_, i) => shouldChargeFixed(mode, i === 0)).filter(Boolean).length;

eq('ONCE: شهریهٔ ثابت دقیقاً یک بار', countFixed('ONCE'), 1);
eq('ONCE: فقط روی اولین نیمسال', shouldChargeFixed('ONCE', true) && !shouldChargeFixed('ONCE', false), true);
eq('PER_TERM: به ازای هر نیمسال (رفتار قبلی)', countFixed('PER_TERM'), 3);
eq('NONE: هرگز شهریهٔ ثابت نمی‌گیرد', countFixed('NONE'), 0);

console.log('\n۱۰) اولویت‌بندی مقطع پیش از رشته (resolver یکپارچه)');
// ۱: فقط رشتهٔ ۵ (priority ۱) | ۲: فقط مقطع ۲ | ۳: مقطع ۲ + رشتهٔ ۵ | ۴: مقطع ۲ + رشتهٔ ۶
const dmRules = [
  { id: 1, degreeLevelId: null, majorId: 5, termType: null, offeringType: null, fixedTuition: '100', perUnitTuition: '10', effectiveFromYear: null, priority: 1 },
  { id: 2, degreeLevelId: 2, majorId: null, termType: null, offeringType: null, fixedTuition: '200', perUnitTuition: '20', effectiveFromYear: null, priority: 100 },
  { id: 3, degreeLevelId: 2, majorId: 5, termType: null, offeringType: null, fixedTuition: '300', perUnitTuition: '30', effectiveFromYear: null, priority: 100 },
  { id: 4, degreeLevelId: 2, majorId: 6, termType: null, offeringType: null, fixedTuition: '400', perUnitTuition: '40', effectiveFromYear: null, priority: 100 },
];
eq('مقطع+رشتهٔ منطبق خاص‌ترین است', pickFeeRule(dmRules, { degreeLevelId: 2, majorId: 5, termType: 'NORMAL' })?.id, 3);
const dm2 = dmRules.filter(r => r.id !== 3);
eq('مقطع بر رشته می‌چربد حتی با priority بالاتر', pickFeeRule(dm2, { degreeLevelId: 2, majorId: 5, termType: 'NORMAL' })?.id, 2);
eq('مقطع دیگر → قاعدهٔ مقطع رد و تنها بدون‌مقطع می‌ماند', pickFeeRule(dm2, { degreeLevelId: 3, majorId: 5, termType: 'NORMAL' })?.id, 1);
eq('رشتهٔ دیگرِ همان مقطع → قاعدهٔ آن رشته', pickFeeRule(dmRules, { degreeLevelId: 2, majorId: 6, termType: 'NORMAL' })?.id, 4);

console.log('\n۱۱) resolver یکپارچه: قید دانشگاه + قاعدهٔ پشتیبان سالانه');
// قاعدهٔ رشتۀ دانشگاه ۱ (priority 100) در برابر قاعدهٔ پشتیبان بدون رشته (priority 900)
const uniRules: TuitionRuleLike[] = [
  { id: 1, degreeLevelId: null, majorId: 42, termType: null, offeringType: null, entryYearFrom: 1403, entryYearTo: 1403, universityId: 1, fixedAmount: '0', perUnitTheory: '1000', perUnitPractical: '1000', perUnitGeneral: '1000', priority: 100 },
  { id: 2, degreeLevelId: null, majorId: null, termType: null, offeringType: null, entryYearFrom: 1403, entryYearTo: 1403, universityId: 1, fixedAmount: '0', perUnitTheory: '500', perUnitPractical: '500', perUnitGeneral: '500', priority: 900 },
  { id: 3, degreeLevelId: null, majorId: null, termType: null, offeringType: null, entryYearFrom: null, entryYearTo: null, universityId: null, fixedAmount: '0', perUnitTheory: '100', perUnitPractical: '100', perUnitGeneral: '100', priority: 100 },
];
eq('دانشجوی همان رشته → قاعدهٔ رشته‌محور',
  resolveTuitionRule(uniRules, { degreeLevelId: 1, majorId: 42, entryYear: 1403, universityId: 1 })?.id, 1);
eq('رشتهٔ بدون قاعده → قاعدهٔ پشتیبان سالانه (نه صفر)',
  resolveTuitionRule(uniRules, { degreeLevelId: 1, majorId: 999, entryYear: 1403, universityId: 1 })?.id, 2);
eq('قاعدهٔ دانشگاه ۱ به دانشجوی دانشگاه ۲ نمی‌رسد',
  resolveTuitionRule(uniRules, { degreeLevelId: 1, majorId: 42, entryYear: 1403, universityId: 2 })?.id, 3);
eq('قاعدهٔ بی‌دانشگاه (مشترک) برای همه هست',
  resolveTuitionRule([uniRules[2]], { degreeLevelId: 1, majorId: 42, entryYear: 1403, universityId: 5 })?.id, 3);
eq('بدون دادن دانشگاه در بافت، قید دانشگاه اعمال نمی‌شود (سازگاری عقب‌رو)',
  resolveTuitionRule(uniRules, { degreeLevelId: 1, majorId: 42, entryYear: 1403 })?.id, 1);
eq('دانشجوی دانشگاه ۲ فقط قاعدهٔ مشترک را می‌بیند و پشتیبانِ دانشگاه ۱ را نه',
  resolveTuitionRule(uniRules, { degreeLevelId: 1, majorId: 999, entryYear: 1403, universityId: 2 })?.id, 3);
eq('قاعدهٔ غیرفعال هرگز انتخاب نمی‌شود',
  resolveTuitionRule([{ ...uniRules[0], isActive: 0 }], { degreeLevelId: 1, majorId: 42, entryYear: 1403, universityId: 1 }), null);

console.log('\n۱۲) تعرفهٔ تفصیلی سما: مبلغ درس = نظری×Th + عملی×OP (نوع درس مالی)');
// نرخ‌های واقعی کد 35403952 (نیمسال ۱۴۰۳) و 35404952 (نیمسال ۱۴۰۴) از سامانهٔ سما
const r14031 = new Map<number, TariffRate>([
  [1, { th: 1167997.85, op: 3503993.6 }],
  [2, { th: 1751996.79, op: 1751996.79 }],
  [3, { th: 2141329.4, op: 1751996.79 }],
  [4, { th: 2141329.4, op: 1751996.79 }],
  [22, { th: 2141329.4, op: 3503993.6 }],
  [23, { th: 2141329.4, op: 5255990.36 }],
]);
const r14041 = new Map<number, TariffRate>([
  [1, { th: 1810396.67, op: 5431190.08 }],
  [2, { th: 2715595.02, op: 2715595.02 }],
  [3, { th: 3319060.57, op: 2715595.02 }],
  [4, { th: 3319060.57, op: 2715595.02 }],
  [22, { th: 3319060.57, op: 5431190.08 }],
]);
// ۱۴۰۳: ۵۳۰۰۷ (اصلی=۴، ۳ نظری) — کارنامهٔ رسمی: ۶٬۴۲۳٬۹۸۷
eq('۵۳۰۰۷ (اصلی، ۳ نظری)', tariffCourseAmount(3, 0, pickTariffRate(r14031, 4)!), 6423988);
// ۱۴۰۳: ۹۹۰۰۱ (عمومی=۱، ۲ نظری) — کارنامهٔ رسمی: ۲٬۳۳۵٬۹۹۶
eq('۹۹۰۰۱ (عمومی، ۲ نظری)', tariffCourseAmount(2, 0, pickTariffRate(r14031, 1)!), 2335996);
// ۱۴۰۳: ۵۳۰۰۸ (اصلی، ۱ عملی) — کارنامهٔ رسمی: ۱٬۷۵۱٬۹۹۷
eq('۵۳۰۰۸ (اصلی، ۱ عملی)', tariffCourseAmount(0, 1, pickTariffRate(r14031, 4)!), 1751997);
// ۱۴۰۳: ۹۹۰۴۱ تربیت بدنی (نوع ۲۲، نیم‌واحد نظری + نیم‌واحد عملی) — کارنامهٔ رسمی: ۲٬۸۲۲٬۶۶۱
eq('۹۹۰۴۱ تربیت بدنی (۰/۵ نظری + ۰/۵ عملی)', tariffCourseAmount(0.5, 0.5, pickTariffRate(r14031, 22)!), 2822662);
// ۱۴۰۴: ۵۳۰۲۹ (تخصصی، ۲ نظری) و ۵۳۱۱۲ (تخصصی، ۱ عملی) — مطابق کارنامهٔ رسمی
eq('۵۳۰۲۹ (تخصصی، ۲ نظری)', tariffCourseAmount(2, 0, pickTariffRate(r14041, 3)!), 6638121);
eq('۵۳۱۱۲ (تخصصی، ۱ عملی)', tariffCourseAmount(0, 1, pickTariffRate(r14041, 3)!), 2715595);
eq('۹۹۰۲۷ (پایه، ۳ نظری)', tariffCourseAmount(3, 0, pickTariffRate(r14041, 2)!), 8146785);
eq('۹۹۰۶۴ (پایه، ۲ نظری)', tariffCourseAmount(2, 0, pickTariffRate(r14041, 2)!), 5431190);
// نرخ هر نوع دقیقاً همان نوع درس مالی خودِ درس را می‌گیرد (نه نرخ یکسان برای همه)
eq('نوع ۲ نرخ پایه می‌گیرد، نه تخصصی', pickTariffRate(r14041, 2)?.th, 2715595.02);
// سما درسی را که «نوع درس مالی» ندارد (یا نوعش در تعرفه نیست) صفر حساب می‌کند —
// پس هیچ پیش‌فرضی جایگزین نمی‌شود (وگرنه کارنامه با سند رسمی نمی‌خواند).
eq('نوع نامعلوم → بی‌نرخ (صفر، مثل سند رسمی)', pickTariffRate(r14041, null), null);
eq('نوع صفر → بی‌نرخ', pickTariffRate(r14041, 0), null);
eq('نوع ناموجود در تعرفه → بی‌نرخ', pickTariffRate(r14041, 999), null);
eq('بدون هیچ نرخ → null', pickTariffRate(new Map(), 3), null);
// درس بی‌نرخ در سند رسمی صفر است (مثلاً درسی که در LT7 نوع مالی ندارد)
eq('درس بی‌نرخ → مبلغ صفر', tariffAmountOrZero(3, 0, pickTariffRate(r14041, null)), 0);
eq('درس بی‌نرخ و پرعملی هم صفر', tariffAmountOrZero(0, 1, null), 0);
eq('درس با نرخ → همان مبلغ فرمول', tariffAmountOrZero(3, 0, pickTariffRate(r14041, 3)), 9957182);

console.log('\n۱۳) تعریف تعرفهٔ سالانه: بازنویسی رقم سال در کد گروه');
eq('۳۵۴۰۵۹۵۲ (سال ۱۴۰۵) → ۳۵۴۰۶۹۵۲ برای ۱۴۰۶', shiftPriceCodeYear('35405952', 1405, 1406), '35406952');
eq('۳۵۴۰۳۹۵۲ (سال ۱۴۰۳) → ۳۵۴۰۴۹۵۲ برای ۱۴۰۴', shiftPriceCodeYear('35403952', 1403, 1404), '35404952');
eq('کدی که الگو را نمی‌خواند دست‌نخورده می‌ماند', shiftPriceCodeYear('39430405', 1405, 1406), '39430405');
eq('کد خالی → null', shiftPriceCodeYear('', 1405, 1406), null);
eq('کد غیرعددی دست‌نخورده', shiftPriceCodeYear('MANUAL-1', 1405, 1406), 'MANUAL-1');

console.log('\n۱۴) گاردهای سطح-سورس: نمایش رشته در قواعد شهریه');
const tuitionClient = fs.readFileSync(new URL('../src/app/admin/tuition/TuitionRulesClient.tsx', import.meta.url), 'utf8');
eq('ستون رشته در جدول قواعد هست', /'رشته'/.test(tuitionClient), true);
eq('فرم، majorId را به اکشن می‌فرستد', /majorId/.test(tuitionClient), true);
eq('فیلتر رشته در صفحه هست', /filterMajor/.test(tuitionClient), true);
eq('جدول در عرض کم اسکرول افقی دارد', /overflow-x-auto/.test(tuitionClient), true);
eq('جدول برای حجم زیاد صفحه‌بندی دارد', /PAGE_SIZE/.test(tuitionClient) && /pagedRules/.test(tuitionClient), true);
const tuitionPage = fs.readFileSync(new URL('../src/app/admin/tuition/page.tsx', import.meta.url), 'utf8');
eq('صفحه، رشته‌ها را از دیتابیس می‌خواند', /from\(majors\)/.test(tuitionPage), true);
eq('صفحه، majorId هر قاعده را به کلاینت می‌دهد', /majorId: r\.majorId/.test(tuitionPage), true);
const tuitionActions = fs.readFileSync(new URL('../src/app/admin/tuition/actions.ts', import.meta.url), 'utf8');
eq('اکشن، majorId را ذخیره می‌کند', /majorId,/.test(tuitionActions), true);
eq('اکشن، رشته را در محدودهٔ دانشگاه اعتبارسنجی می‌کند', /majors\.universityId/.test(tuitionActions), true);
eq('اکشن، هم‌خوانی رشته با مقطع را بررسی می‌کند', /major\.degreeLevelId !== requestedDegreeLevelId/.test(tuitionActions), true);
eq('اکشن، مقطع را از رشته استنباط می‌کند', /degreeLevelId = major\.degreeLevelId/.test(tuitionActions), true);
eq('UI مقطع را از رشته استنباط می‌کند', /ruleDegreeId/.test(tuitionClient), true);
const degreeBackfill = fs.readFileSync(new URL('../drizzle/0153_tuition_rules_degree_backfill.sql', import.meta.url), 'utf8');
eq('مهاجرت 0153 مقطع قواعد رشته‌محور را پر می‌کند',
  /UPDATE "tuition_rules"/.test(degreeBackfill) && /FROM "majors"/.test(degreeBackfill), true);
const journal = fs.readFileSync(new URL('../drizzle/meta/_journal.json', import.meta.url), 'utf8');
eq('مهاجرت 0153 در ژورنال ثبت شده است', /"tag": "0153_tuition_rules_degree_backfill"/.test(journal), true);

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
process.exit(fail === 0 ? 0 : 1);
