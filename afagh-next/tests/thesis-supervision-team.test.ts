/**
 * ════════════════════════════════════════════════════════════════════════
 *  تیمِ راهنمایی (راهنمای اول/ دوم/ مشاوران) — منطق خالص، بدون DB
 *
 *  این تست توابع «خالص» `src/lib/thesis/supervision-team.ts` را می‌سنجد:
 *    • جمعِ درصدهای مشارکت و قاعدهٔ «مجموع = ۱۰۰»
 *    • تقسیمِ حق‌الزحمه با گردکردنِ بزرگ‌ترین باقی‌مانده (جمعِ سهم‌ها = مبلغِ کل)
 *    • سطرهای چاپِ کارنامه (ترتیب نقش‌ها + حذفِ عضوِ بی‌نام)
 *    • خلاصهٔ متنیِ تیم
 * ════════════════════════════════════════════════════════════════════════
 */
import {
  TEAM_ROLE_SHORT_LABELS,
  computeRemunerationShares,
  hasFullContributions,
  sumContributions,
  teamPrintLines,
  teamSummaryFa,
  type TeamMember,
} from '../src/lib/thesis/supervision-team.ts';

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

const m = (staffId: number, role: TeamMember['role'], contributionPercent: number, name?: string | null): TeamMember => ({
  staffId,
  role,
  contributionPercent,
  name: name ?? null,
});

console.log('\n── جمعِ درصدها و قاعدهٔ ۱۰۰ (sumContributions / hasFullContributions)');
eq('جمعِ ساده', sumContributions([m(1, 'SUPERVISOR', 60), m(2, 'CO_SUPERVISOR', 40)]), 100);
eq('جمعِ اعضای بدون درصد', sumContributions([m(1, 'SUPERVISOR', 0)]), 0);
eq('تیمِ خالی', sumContributions([]), 0);
eq('درصدِ نامعتبر (NaN) → صفر', sumContributions([m(1, 'SUPERVISOR', Number.NaN)]), 0);
ok('مجموعِ ۱۰۰ معتبر است', hasFullContributions([m(1, 'SUPERVISOR', 60), m(2, 'ADVISOR_1', 40)]));
ok('مجموعِ ۹۹ نامعتبر است', !hasFullContributions([m(1, 'SUPERVISOR', 60), m(2, 'ADVISOR_1', 39)]));
ok('مجموعِ ۱۰۱ نامعتبر است', !hasFullContributions([m(1, 'SUPERVISOR', 60.5), m(2, 'ADVISOR_1', 40.5)]));
ok('تلورانسِ ۰٫۰۱ پذیرفته می‌شود', hasFullContributions([m(1, 'SUPERVISOR', 60.005), m(2, 'ADVISOR_1', 39.995)]));

console.log('\n── تقسیمِ حق‌الزحمه (computeRemunerationShares)');
{
  const team = [m(1, 'SUPERVISOR', 60, 'الف'), m(2, 'CO_SUPERVISOR', 40, 'ب')];
  const shares = computeRemunerationShares(team, 10_000_000);
  eq('سهمِ راهنمای اول ۶۰٪', shares[0].amount, 6_000_000);
  eq('سهمِ راهنمای دوم ۴۰٪', shares[1].amount, 4_000_000);
  eq('جمعِ سهم‌ها = مبلغِ کل', shares.reduce((s, x) => s + x.amount, 0), 10_000_000);
  eq('نام و نقش حفظ می‌شود', [shares[0].name, shares[0].role], ['الف', 'SUPERVISOR']);
}
{
  /* سه نفرِ مساوی روی مبلغی که گردکردنِ ساده ریال‌ها را گم می‌کند. */
  const team = [m(1, 'SUPERVISOR', 33.34, 'الف'), m(2, 'CO_SUPERVISOR', 33.33, 'ب'), m(3, 'ADVISOR_1', 33.33, 'ج')];
  const shares = computeRemunerationShares(team, 1_000_000);
  eq('جمعِ سهم‌ها دقیقاً = مبلغِ کل', shares.reduce((s, x) => s + x.amount, 0), 1_000_000);
  ok('همهٔ سهم‌ها عددِ صحیحِ ریالی‌اند', shares.every((s) => Number.isInteger(s.amount)));
  eq('ترتیبِ خروجی = ترتیبِ ورودی', shares.map((s) => s.staffId), [1, 2, 3]);
}
{
  const shares = computeRemunerationShares([m(1, 'SUPERVISOR', 100, 'الف')], 999);
  eq('۱۰۰٪ → کلِ مبلغ', shares[0].amount, 999);
}
{
  const shares = computeRemunerationShares([m(1, 'SUPERVISOR', 50, 'الف'), m(2, 'CO_SUPERVISOR', 50, 'ب')], 1);
  eq('مبلغِ ۱ ریالی بین دو نفر = ۱ (بدون افت)', shares.reduce((s, x) => s + x.amount, 0), 1);
}
{
  const shares = computeRemunerationShares([m(1, 'SUPERVISOR', 100, 'الف')], 0);
  eq('مبلغِ صفر → سهمِ صفر', shares[0].amount, 0);
}
eq('تیمِ خالی → بدون سهم', computeRemunerationShares([], 1_000_000), []);
{
  const shares = computeRemunerationShares([m(1, 'SUPERVISOR', 0, 'الف')], 1_000_000);
  eq('درصدِ صفر → سهمِ صفر', shares[0].amount, 0);
}
{
  /* مجموعِ درصدها ≠ ۱۰۰: سهم‌ها نسبت به همان مجموعِ اعلام‌شده تقسیم می‌شوند. */
  const shares = computeRemunerationShares([m(1, 'SUPERVISOR', 30, 'الف'), m(2, 'ADVISOR_1', 30, 'ب')], 1_000);
  eq('نسبتِ ۵۰/۵۰ وقتی مجموع ۶۰ است', shares.map((s) => s.amount), [500, 500]);
  eq('جمع = مبلغِ کل', shares.reduce((s, x) => s + x.amount, 0), 1_000);
}
{
  /* گردکردنِ «بزرگ‌ترین باقی‌مانده»: ریالِ باقی‌مانده به سهمی می‌رسد که کسرِ
     بزرگ‌تری دارد — اینجا ۷۰٪ (کسر ۰٫۹) پس از ۳۰٪ (کسر ۰٫۱). */
  const total = 1_234_567;
  const shares = computeRemunerationShares([m(1, 'SUPERVISOR', 70, 'الف'), m(2, 'ADVISOR_1', 30, 'ب')], total);
  eq('جمعِ سهم‌ها با مبلغِ نامتقارن', shares.reduce((s, x) => s + x.amount, 0), total);
  eq('سهمِ ۷۰٪ = کف + یک ریالِ باقی‌مانده', shares[0].amount, Math.floor((total * 70) / 100) + 1);
  eq('سهمِ ۳۰٪ = کفِ ساده', shares[1].amount, Math.floor((total * 30) / 100));
}

console.log('\n── سطرهای چاپِ کارنامه (teamPrintLines)');
{
  const lines = teamPrintLines([
    m(3, 'ADVISOR_2', 10, 'ج'),
    m(1, 'SUPERVISOR', 60, 'الف'),
    m(4, 'ADVISOR_1', 10, 'د'),
    m(2, 'CO_SUPERVISOR', 20, 'ب'),
  ]);
  eq('ترتیبِ نقش‌ها: راهنما، راهنمای دوم، مشاور۱، مشاور۲', lines.map((l) => l.role), [
    'SUPERVISOR',
    'CO_SUPERVISOR',
    'ADVISOR_1',
    'ADVISOR_2',
  ]);
  eq('نام‌ها به ترتیب', lines.map((l) => l.name), ['الف', 'ب', 'د', 'ج']);
  ok('برچسبِ فارسی دارد', lines.every((l) => l.label.includes('استاد')));
}
{
  const lines = teamPrintLines([m(1, 'SUPERVISOR', 100, 'الف'), m(2, 'ADVISOR_1', 0, null)]);
  eq('عضوِ بی‌نام چاپ نمی‌شود', lines.length, 1);
  eq('فقط راهنمای اول می‌ماند', lines[0].name, 'الف');
}
eq('تیمِ خالی → بدون سطر', teamPrintLines([]), []);
{
  const lines = teamPrintLines([m(1, 'SUPERVISOR', 100, '  الف  ')]);
  eq('نامِ trim می‌شود', lines[0].name, 'الف');
}

console.log('\n── خلاصهٔ متنی (teamSummaryFa)');
eq('تیمِ خالی → خط تیره', teamSummaryFa([]), '—');
ok(
  'خلاصه شاملِ نامِ راهنما است',
  teamSummaryFa([m(1, 'SUPERVISOR', 60, 'الف')]).includes('الف'),
);
ok(
  'خلاصه شاملِ برچسبِ نقش است',
  teamSummaryFa([m(1, 'SUPERVISOR', 60, 'الف')]).includes(TEAM_ROLE_SHORT_LABELS.SUPERVISOR),
);

console.log(`\n${pass} passed, ${fail} failed\n`);
if (fail > 0) process.exit(1);
