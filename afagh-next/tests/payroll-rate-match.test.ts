/**
 * نگهبان نرخ ساعتی حق‌التدریس — مستقیماً روی کد واقعی اجرا می‌شود:
 *     npx tsx tests/payroll-rate-match.test.ts
 *
 * سیاست تأییدشده:
 *   · مبلغ حق‌التدریس = ساعت واقعی تدریس × نرخ ساعتی؛
 *   · نرخ هر ترم مستقل و فقط بر اساس رتبه + پایه (بدون بُعد مدرک)؛
 *   · جدول سالانه فقط پیش‌فرض است و نرخ ساعتی آن = نرخ واحد ÷ ۱۶؛
 *   · اولویت: ترمیِ استاد → ترمیِ رتبه → اسنپ‌شات قرارداد (legacy) → سالانه.
 */
import {
  normalizeRateKey, pickTeachingHourlyRate, yearlyUnitRateToHourly,
  UNIT_TO_HOURS, type TermRateLike, type YearlyRateLike,
} from '../src/lib/rate-match.ts';

let pass = 0;
let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}\n      got:  ${JSON.stringify(got)}\n      want: ${JSON.stringify(want)}`); }
};

console.log('\n۱) مبنا: واحد معادل → ساعت');
eq('۱ واحد معادل = ۱۶ ساعت', UNIT_TO_HOURS, 16);
eq('نرخ واحد ۲۵٬۰۰۰٬۰۰۰ → نرخ ساعتی ۱٬۵۶۲٬۵۰۰ (مصوب ۰۰۹۳)', yearlyUnitRateToHourly(25000000), 1562500);
eq('نرخ واحد ۳۸٬۰۰۰٬۰۰۰ → نرخ ساعتی ۲٬۳۷۵٬۰۰۰', yearlyUnitRateToHourly(38000000), 2375000);

console.log('\n۲) نرمال‌سازی رتبه');
eq('«استاديار» (ی عربی) ≡ «استادیار»', normalizeRateKey('استاديار'), normalizeRateKey('استادیار'));
eq('نیم‌فاصله/فاصله حذف می‌شود', normalizeRateKey('استاد تمام'), normalizeRateKey('استادتمام'));

console.log('\n۳) دادهٔ نمونه');
const yearly: YearlyRateLike[] = [
  { id: 1, academicRank: 'مربی', academicBase: null, baseRatePerUnit: '25000000', effectiveYear: 1405 },
  { id: 2, academicRank: 'مربی', academicBase: '1', baseRatePerUnit: '25000000', effectiveYear: 1405 },
  { id: 3, academicRank: 'استادیار', academicBase: null, baseRatePerUnit: '38000000', effectiveYear: 1405 },
  { id: 4, academicRank: 'استادیار', academicBase: '1', baseRatePerUnit: '38000000', effectiveYear: 1405 },
  { id: 5, academicRank: 'دانشیار', academicBase: null, baseRatePerUnit: '49000000', effectiveYear: 1405 },
  { id: 6, academicRank: 'استاد تمام', academicBase: null, baseRatePerUnit: '62000000', effectiveYear: 1405 },
  { id: 7, academicRank: 'استاد تمام', academicBase: null, baseRatePerUnit: '99000000', effectiveYear: 1406 },
];
const termRows: TermRateLike[] = [
  { id: 101, staffId: null, academicRank: 'استادیار', academicBase: '1', hourlyRate: '2800000' },
  { id: 102, staffId: null, academicRank: 'استادیار', academicBase: '2', hourlyRate: '3200000' },
  { id: 103, staffId: null, academicRank: 'مربی', academicBase: '1', hourlyRate: '1800000' },
  { id: 104, staffId: null, academicRank: 'مربی', academicBase: null, hourlyRate: '1750000' },
  { id: 105, staffId: 55, academicRank: 'دانشیار', academicBase: null, hourlyRate: '3500000' },
  { id: 106, staffId: null, academicRank: 'استادیار', academicBase: null, hourlyRate: '2600000' },
];

console.log('\n۴) اولویت جدول ترمی');
eq('override استاد خاص (TERM_STAFF)',
  pickTeachingHourlyRate(termRows, yearly, { staffId: 55, rank: 'دانشیار', base: '9', fiscalYear: 1405 }),
  { hourlyRate: 3500000, source: 'TERM_STAFF' });
eq('سطر رتبه‌ای بدون پایه در جدول ترمی بر پیش‌فرض سالانه مقدم است',
  pickTeachingHourlyRate(termRows, yearly, { staffId: 12, rank: 'استادیار', base: '5', fiscalYear: 1405 }),
  { hourlyRate: 2600000, source: 'TERM_RANK' });
eq('استادیار پایهٔ ۱ ≠ پایهٔ ۲ — نرخ هر پایه جدا است',
  pickTeachingHourlyRate(termRows, yearly, { staffId: 12, rank: 'استادیار', base: '1', fiscalYear: 1405 }),
  { hourlyRate: 2800000, source: 'TERM_RANK' });
eq('استادیار پایهٔ ۲ نرخ بیشتری می‌گیرد',
  pickTeachingHourlyRate(termRows, yearly, { staffId: 12, rank: 'استادیار', base: '2', fiscalYear: 1405 }),
  { hourlyRate: 3200000, source: 'TERM_RANK' });
eq('مربی پایهٔ ۱ → سطر پایه‌دار ترمی',
  pickTeachingHourlyRate(termRows, yearly, { staffId: 12, rank: 'مربی', base: '1', fiscalYear: 1405 }),
  { hourlyRate: 1800000, source: 'TERM_RANK' });
eq('سطر بدون پایه فقط fallback رتبه است (وقتی پایهٔ دقیق نباشد)',
  pickTeachingHourlyRate(termRows, yearly, { staffId: 12, rank: 'مربی', base: '3', fiscalYear: 1405 }),
  { hourlyRate: 1750000, source: 'TERM_RANK' });

console.log('\n۵) پیش‌فرض سالانه (فقط رتبه + پایه، بدون مدرک)');
eq('استادیار پایهٔ ۳ بدون نرخ ترمی → سالانه ÷ ۱۶',
  pickTeachingHourlyRate([], yearly, { staffId: 12, rank: 'استادیار', base: '3', fiscalYear: 1405 }),
  { hourlyRate: 2375000, source: 'YEARLY' });
eq('مربی با پایهٔ ۱ → سطر پایه‌دار سالانه',
  pickTeachingHourlyRate([], yearly, { staffId: 12, rank: 'مربی', base: '1', fiscalYear: 1405 }),
  { hourlyRate: 1562500, source: 'YEARLY' });
eq('مربی با پایهٔ دیگر → سطر عمومی سالانه',
  pickTeachingHourlyRate([], yearly, { staffId: 12, rank: 'مربی', base: '3', fiscalYear: 1405 }),
  { hourlyRate: 1562500, source: 'YEARLY' });
eq('ی عربی در رتبه مشکلی ندارد',
  pickTeachingHourlyRate([], yearly, { staffId: 12, rank: 'استاديار', base: null, fiscalYear: 1405 }),
  { hourlyRate: 2375000, source: 'YEARLY' });
eq('نرخ سال آینده در سال جاری معتبر نیست',
  pickTeachingHourlyRate([], yearly, { staffId: 12, rank: 'استاد تمام', base: null, fiscalYear: 1405 }),
  { hourlyRate: yearlyUnitRateToHourly(62000000), source: 'YEARLY' });
eq('در سال ۱۴۰۶ نرخ تازه برنده است',
  pickTeachingHourlyRate([], yearly, { staffId: 12, rank: 'استاد تمام', base: null, fiscalYear: 1406 }),
  { hourlyRate: yearlyUnitRateToHourly(99000000), source: 'YEARLY' });

console.log('\n۶) دفاع‌ها');
eq('رتبهٔ ناشناخته → null',
  pickTeachingHourlyRate([], yearly, { staffId: 12, rank: 'کارشناس', base: '1', fiscalYear: 1405 }), null);
eq('بدون رتبه → null',
  pickTeachingHourlyRate([], yearly, { staffId: 12, rank: null, base: '1', fiscalYear: 1405 }), null);
eq('جدول‌های خالی → null',
  pickTeachingHourlyRate([], [], { staffId: 12, rank: 'استادیار', base: null, fiscalYear: 1405 }), null);

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
process.exit(fail === 0 ? 0 : 1);
