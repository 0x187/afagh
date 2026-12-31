/**
 * گاردِ «اتصال فرمول مرخصی/انصراف به صدور واقعی فاکتور».
 *
 * فرمول خالص (leave-tuition.ts) باید به ردیف واقعی TUITION_CHARGE در
 * student_ledger وصل شود — نه فقط نمایشی روی صفحه.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8');

async function main() {
  console.log('\n— ماژول اتصال (leave-tuition-charge) —');
  {
    const m = await import('../src/lib/leave-tuition-charge');
    ok(typeof m.resolveSpecialTermCharge === 'function', 'resolveSpecialTermCharge وجود دارد');
    ok(typeof m.chargeLeaveWithdrawalTuition === 'function', 'chargeLeaveWithdrawalTuition وجود دارد');
  }
  {
    const s = read('src/lib/leave-tuition-charge.ts');
    ok(/student_term_states/.test(s), 'وضعیت نیمسال از student_term_states خوانده می‌شود');
    ok(/title\.includes\('مرخص'\)/.test(s), 'تشخیص مرخصی (با تحمل املای عربی legacy)');
    ok(/title\.includes\('انصراف'\)/.test(s), 'تشخیص انصراف');
    ok(/resolveTuitionRule\(/.test(s) && /ratesOf\(/.test(s), 'نرخ‌ها از همان قاعدهٔ resolved موتور مالی می‌آیند');
    ok(/computeLeaveCharge\(/.test(s) && /computeWithdrawalCharge\(/.test(s), 'هر دو فرمول خالص بکار می‌روند');
    ok(/transactionType, 'TUITION_CHARGE'/.test(s), 'فاکتور واقعی در دفتر مالی (TUITION_CHARGE) نوشته می‌شود');
    ok(/\.for\('update'\)/.test(s), 'قفل FOR UPDATE برای idempotency / جلوگیری از شارژ همزمان');
    ok(/tuitionAppliesForMode/.test(s), 'گیت شمول شهریه (کد دورهٔ معاف) رعایت می‌شود');
    ok(/FINANCE_LEAVE_WITHDRAWAL_CHARGED/.test(s), 'لاگ ممیزی صدور فاکتور ثبت می‌شود');
    ok(/special\.charge\.formula/.test(s), 'توضیح فاکتور شامل فرمول محاسبه است');
  }

  console.log('\n— تک‌منبع بودن مسیر شارژ —');
  {
    const eng = read('src/lib/tuition-engine.ts');
    const fn = eng.slice(eng.indexOf('export async function chargeTermTuition'));
    ok(/chargeLeaveWithdrawalTuition/.test(fn.slice(0, 700)), 'chargeTermTuition وضعیت ویژه را به فرمول هدایت می‌کند');
  }

  console.log('\n— اکشن سرور و رابط کاربری —');
  {
    const a = read('src/app/admin/finance/actions/tuition-leave.ts');
    ok(/export async function previewSpecialTermChargeAction/.test(a), 'اکشن پیش‌نمایش وجود دارد');
    ok(/export async function chargeSpecialTermTuitionAction/.test(a), 'اکشن صدور واقعی فاکتور وجود دارد');
    ok(/requireRole\(FINANCE\)/.test(a) && /requireStudentScope/.test(a) && /requireStudentUni/.test(a), 'هر دو اکشن گارد نقش/دامنه/دانشگاه دارند');
    ok(/assertServerActionOrigin/.test(a), 'گیت origin امنیتی هست');
  }
  {
    const c = read('src/app/admin/finance/student/[id]/FinanceStudentClient.tsx');
    ok(/صدور فاکتور مرخصی \/ انصراف/.test(c), 'بلوک صدور فاکتور در صفحهٔ مالی دانشجو هست');
    ok(/previewSpecialTermChargeAction/.test(c) && /chargeSpecialTermTuitionAction/.test(c), 'رابط به هر دو اکشن وصل است');
  }

  console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
