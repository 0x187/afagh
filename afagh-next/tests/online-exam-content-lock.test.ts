/**
 * تست سیاست امنیتی محتوای سؤالها — «use server» نیست و خالص است.
 *
 * مصوبهٔ صاحبکار:
 *  - استاد به سؤالهای آزمون خودش قبل و حین امتحان دسترسی دارد (در لایهٔ
 *    loadExamForUser قبلاً اعمال شده؛ اینجا نقطهٔ تصمیم قفل محتوا تست میشود).
 *  - مدیر/کارشناس تا پایان امتحان (endAt) حق دیدن متن سؤالها را ندارد؛
 *    فقط پیش‌نویس یا پس از پایان پنجره باز میشود.
 */
import assert from 'node:assert/strict';
import { examContentLockedForPrivileged, examWindowEnded } from '../src/lib/online-exam-content-lock';

let n = 0;
const eq = (name: string, actual: unknown, expected: unknown) => {
  assert.deepEqual(actual, expected, name);
  n++;
  console.log(`ok ${n} - ${name}`);
};

const FUTURE = new Date(Date.now() + 60 * 60_000).toISOString();
const PAST = new Date(Date.now() - 60 * 60_000).toISOString();

// examWindowEnded
eq('endAt آینده یعنی تمام نشده', examWindowEnded({ endAt: FUTURE }), false);
eq('endAt گذشته یعنی تمام شده', examWindowEnded({ endAt: PAST }), true);
eq('endAt خالی یعنی هرگز تمام نمیشود (محتوا قفل میماند)', examWindowEnded({ endAt: null }), false);

// examContentLockedForPrivileged — برای نقشهای PRIVILEGED
eq('منتشرشده + پنجرهٔ جاری → قفل', examContentLockedForPrivileged({ status: 'PUBLISHED', endAt: FUTURE }), true);
eq('RUNNING → قفل', examContentLockedForPrivileged({ status: 'RUNNING', endAt: FUTURE }), true);
eq('تأییدشده (پیش از انتشار) → قفل', examContentLockedForPrivileged({ status: 'APPROVED', endAt: FUTURE }), true);
eq('منتشرشده + endAt خالی → قفل (امتحان پایانی ندارد)', examContentLockedForPrivileged({ status: 'PUBLISHED', endAt: null }), true);
eq('پیش‌نویس → باز (فرایند ساخت)', examContentLockedForPrivileged({ status: 'DRAFT', endAt: FUTURE }), false);
eq('منتشرشده + پنجرهٔ گذشته → باز (بازبینی پس از امتحان)', examContentLockedForPrivileged({ status: 'PUBLISHED', endAt: PAST }), false);
eq('بسته‌شده + پنجرهٔ گذشته → باز', examContentLockedForPrivileged({ status: 'CLOSED', endAt: PAST }), false);
eq('مرز دقیق: endAt همین حالا → باز', examContentLockedForPrivileged({ status: 'RUNNING', endAt: new Date().toISOString() }), false);

console.log(`\n${n} assertions passed ✓`);
