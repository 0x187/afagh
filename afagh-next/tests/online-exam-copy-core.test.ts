/**
 * کپی آزمون آنلاین بین گروه‌ها — هستهٔ خالص:
 *     npx tsx tests/online-exam-copy-core.test.ts
 */
import {
  copyTargetError, groupConsecutiveByCourse, isMergedOfferingKey,
  remapPoolGroupId, remapSectionId,
} from '../src/lib/online-exam-copy-core.ts';

let pass = 0;
let fail = 0;
const ok = (n: string, c: boolean) => { if (c) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.error(`  ✗ ${n}`); } };
const eq = (n: string, a: unknown, b: unknown) => ok(`${n} (${JSON.stringify(a)})`, JSON.stringify(a) === JSON.stringify(b));

const SRC = { examId: 10, offeringId: 101, termId: 5, universityId: 1 };
const T = (p: Partial<{ offeringId: number; termId: number; universityId: number | null; isActive: number }> = {}) => ({
  offeringId: 102, termId: 5, universityId: 1, isActive: 1, ...p,
});

console.log('اعتبارسنجی مقصد کپی');
{
  eq('مقصد معتبر → مجاز', copyTargetError(SRC, T()), null);
  eq('همان ارائه → خطا', copyTargetError(SRC, T({ offeringId: 101 })), 'مقصدِ کپی همان ارائهٔ مبدأ است؛ گروهِ دیگری را انتخاب کنید.');
  eq('ارائهٔ غیرفعال → خطا', copyTargetError(SRC, T({ isActive: 0 })), 'ارائهٔ مقصد غیرفعال است.');
  eq('ترم دیگر → خطا', copyTargetError(SRC, T({ termId: 6 })), 'کپی فقط به ارائه‌های همان ترم مجاز است.');
  eq('دانشگاه دیگر → خطا', copyTargetError(SRC, T({ universityId: 2 })), 'ارائهٔ مقصد به دانشگاه دیگری تعلق دارد.');
  eq('هر دو بدون دانشگاه → مجاز', copyTargetError({ ...SRC, universityId: null }, T({ universityId: null })), null);
  eq('مقصد نامعتبر → خطا', copyTargetError(SRC, T({ offeringId: 0 })), 'ارائهٔ مقصد پیدا نشد.');
}

console.log('نگاشت بخش‌ها');
{
  const m = new Map([[7, 30], [8, 31]]);
  eq('نگاشت موجود', remapSectionId(7, m), 30);
  eq('بخشِ بی‌بخش → null', remapSectionId(null, m), null);
  eq('نگاشتِ ناموجود → null (حذف نمی‌شود)', remapSectionId(9, m), null);
}

console.log('نگاشت گروه استخر');
{
  const m = new Map([[3, 20], [4, 21]]);
  eq('بازنویسی pool:3 → pool:20', remapPoolGroupId('pool:3', m), 'pool:20');
  eq('بدون گروه → null', remapPoolGroupId(null, m), null);
  eq('قالب ناشناخته → null', remapPoolGroupId('pool:x', m), null);
  eq('قاعدهٔ نگاشت‌نشده → null', remapPoolGroupId('pool:99', m), null);
}

console.log('نشان ادغام');
{
  eq('کلید دستی ادغام', isMergedOfferingKey('ROOM-12-A'), true);
  eq('کلید خالی → نه', isMergedOfferingKey(null), false);
  eq('کلید خالیِ رشته‌ای → نه', isMergedOfferingKey(''), false);
  eq('SOLO → نه (کارشناس عمداً جدا کرده)', isMergedOfferingKey('SOLO-101'), false);
}

console.log('گروه‌بندی دروس برای optgroup');
{
  const rows = [
    { id: 1, title: 'معارف ۱', groupNumber: 1 },
    { id: 2, title: 'معارف ۱', groupNumber: 2 },
    { id: 3, title: 'معارف ۱', groupNumber: 3 },
    { id: 4, title: 'ریاضی', groupNumber: 1, sharedScheduleGroupKey: 'K:12' },
    { id: 5, title: 'ریاضی ۱', groupNumber: 1, sharedScheduleGroupKey: 'K:12' },
  ];
  const g = groupConsecutiveByCourse(rows);
  eq('۳ گروه درسی (دو درسِ ادغامی، دو عنوانِ جدا)', g.length, 3);
  eq('معارف با هر ۳ گروه یکجا', g[0]?.offerings.length, 3);
  eq('درس‌های ادغامیِ هم‌جلسه در گروه خودشان', g[1]?.courseTitle, 'ریاضی');
  ok('ترتیب حفظ شده (دروس ادغامی یکجا در فهرست)',
    rows.findIndex(r => r.id === 4) < rows.findIndex(r => r.id === 5));
}

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
process.exit(fail ? 1 : 0);
