/**
 * ════════════════════════════════════════════════════════════════════════
 *  آزمون سیاستِ خالصِ مرز دانشگاه در آزمون آنلاین (بدون DB)
 *
 *  پوشش:
 *    • universityMismatch — تعارضِ دانشگاهِ دانشجو با دانشگاهِ آزمون
 *      (src/lib/online-exam-access.ts)
 *    • copyTargetError — مجاز بودنِ مقصدِ کپی از نظر دانشگاه
 *      (src/lib/online-exam-copy-core.ts)
 *
 *  چرا: این دو تابع مرزِ tenant را در مسیر «دیدن/شروع آزمون» و «کپی آزمون»
 *  تعیین می‌کنند و منطق‌شان خالص است؛ پس بدون دیتابیس هم قابلِ اثبات است.
 *
 *  سیاستِ مورد انتظار (سازگاری با دادهٔ قدیمی):
 *    در universityMismatch فقط وقتی «هر دو» طرف مقدار دارند و متفاوت‌اند
 *    تعارض اعلام می‌شود؛ null/undefined در هر طرف یعنی بدون تعارض.
 *
 *  اجرا:
 *    npx tsx --conditions=react-server scripts/online-exam-university-test.mts
 *  (فلگ react-server برای عبور از import 'server-only' در online-exam-access است.)
 * ════════════════════════════════════════════════════════════════════════
 */
import { universityMismatch } from '../src/lib/online-exam-access.ts';
import { copyTargetError } from '../src/lib/online-exam-copy-core.ts';

let pass = 0;
let fail = 0;

const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`);
  ok ? pass++ : fail++;
};

// ── universityMismatch: همان دانشگاه / دانشگاه متفاوت / دادهٔ ناقص ──
console.log('\n— universityMismatch: سیاستِ مرز دانشگاه —');
eq('همان شناسهٔ عددی (۱ و ۱) → بدون تعارض', universityMismatch(1, 1), false);
eq('همان شناسهٔ عددی بزرگ (۴۲ و ۴۲) → بدون تعارض', universityMismatch(42, 42), false);
eq('شناسه‌های متفاوت (۱ و ۲) → تعارض', universityMismatch(1, 2), true);
eq('برعکس (۲ و ۱) → تعارض', universityMismatch(2, 1), true);
eq('دانشجو null → بدون تعارض (سازگاری قدیمی)', universityMismatch(null, 2), false);
eq('آزمون null → بدون تعارض (سازگاری قدیمی)', universityMismatch(2, null), false);
eq('دانشجو undefined → بدون تعارض (سازگاری قدیمی)', universityMismatch(undefined, 2), false);
eq('آزمون undefined → بدون تعارض (سازگاری قدیمی)', universityMismatch(2, undefined), false);
eq('هر دو null → بدون تعارض', universityMismatch(null, null), false);
eq('هر دو undefined → بدون تعارض', universityMismatch(undefined, undefined), false);

// ── copyTargetError: دانشگاه مقصد کپی ──
console.log('\n— copyTargetError: دانشگاهِ مقصدِ کپی —');

const SRC = { examId: 10, offeringId: 101, termId: 5, universityId: 1 };
const target = (p: Partial<{ offeringId: number; termId: number; universityId: number | null; isActive: number }> = {}) => ({
  offeringId: 102, termId: 5, universityId: 1, isActive: 1, ...p,
});
const OTHER_UNI = 'ارائهٔ مقصد به دانشگاه دیگری تعلق دارد.';

eq('همان دانشگاه (۱ → ۱) → مجاز', copyTargetError(SRC, target()), null);
eq('دانشگاه متفاوت (۱ → ۲) → رد با پیام', copyTargetError(SRC, target({ universityId: 2 })), OTHER_UNI);
eq('مبدأ بدون دانشگاه (null) و مقصد ۱ → رد (رفتار فعلی)', copyTargetError({ ...SRC, universityId: null }, target()), OTHER_UNI);
eq('مبدأ ۱ و مقصد بدون دانشگاه (null) → رد (رفتار فعلی)', copyTargetError(SRC, target({ universityId: null })), OTHER_UNI);
eq('هر دو بدون دانشگاه (null) → مجاز', copyTargetError({ ...SRC, universityId: null }, target({ universityId: null })), null);

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exitCode = 1;
console.log(`exitCode=${process.exitCode ?? 0}`);
