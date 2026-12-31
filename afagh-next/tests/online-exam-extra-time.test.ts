/**
 * رگرسیون تسهیلات زمان آزمون (extraTimePercent):
 * درصد زمان اضافهٔ دانشجو هنگام شروع تلاش روی پنجره اعمال و snapshot می‌شود.
 *     npx tsx tests/online-exam-extra-time.test.ts
 */
import { readFileSync } from 'node:fs';

import { clampExtraTimePercent, computeExamWindow, MAX_EXTRA_TIME_PERCENT } from '../src/lib/online-exam-core.ts';

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); }
};
const eq = (name: string, got: unknown, want: unknown) =>
  ok(name, JSON.stringify(got) === JSON.stringify(want), `got: ${JSON.stringify(got)} · want: ${JSON.stringify(want)}`);

const read = (p: string) => readFileSync(`${process.cwd()}/${p}`, 'utf8');
const engine = read('src/lib/online-exam-attempt-engine.ts');
const proctor = read('src/lib/online-exam-proctor.ts');
const monitorRoute = read('src/app/api/admin/online-exams/[id]/monitor/route.ts');
const monitorClient = read('src/app/admin/online-exams/[id]/monitor/MonitorClient.tsx');
const monitorPage = read('src/app/admin/online-exams/[id]/monitor/page.tsx');
const migration = read('drizzle/0193_online_exam_accommodation.sql');

// ── محدودسازی درصد ──
eq('سقف مجاز ۱۰۰ است', MAX_EXTRA_TIME_PERCENT, 100);
eq('منفی → ۰', clampExtraTimePercent(-25), 0);
eq('NaN → ۰', clampExtraTimePercent('abc'), 0);
eq('undefined → ۰', clampExtraTimePercent(undefined), 0);
eq('null → ۰', clampExtraTimePercent(null), 0);
eq('۰ → ۰', clampExtraTimePercent(0), 0);
eq('۲۵ → ۲۵', clampExtraTimePercent(25), 25);
eq('اعشار به پایین گرد می‌شود', clampExtraTimePercent(33.9), 33);
eq('بیش از سقف → ۱۰۰', clampExtraTimePercent(150), 100);
eq('رشتهٔ عددی پذیرفته می‌شود', clampExtraTimePercent('40'), 40);

// ── اثر روی پنجرهٔ آزمون ──
{
  const start = new Date('2026-01-10T08:00:00.000Z');
  const end = new Date('2026-01-10T12:00:00.000Z');
  const plain = computeExamWindow({ startedAt: start, durationMinutes: 60, endAt: end, extraTimePercent: 0, graceSeconds: 30 });
  const extra = computeExamWindow({ startedAt: start, durationMinutes: 60, endAt: end, extraTimePercent: 25, graceSeconds: 30 });
  eq('بدون تسهیلات: ۶۰ دقیقه', plain.expiresAt.toISOString(), '2026-01-10T09:00:00.000Z');
  eq('۲۵٪ تسهیلات: ۷۵ دقیقه', extra.expiresAt.toISOString(), '2026-01-10T09:15:00.000Z');
  eq('مهلت تحمل شبکه به تسهیلات اضافه نمی‌شود', extra.graceEndsAt.getTime() - extra.expiresAt.getTime(), 30_000);
}
{
  const start = new Date('2026-01-10T11:30:00.000Z');
  const end = new Date('2026-01-10T12:00:00.000Z');
  const w = computeExamWindow({ startedAt: start, durationMinutes: 60, endAt: end, extraTimePercent: 100, graceSeconds: 0 });
  eq('تسهیلات از سقف endAt آزمون فراتر نمی‌رود', w.expiresAt.toISOString(), end.toISOString());
}

// ── سیم‌کشی سرور ──
ok('startAttempt تسهیلات دانشجو را از جدول می‌خواند',
  /online_exam_accommodations/.test(engine)
  && /eq\(online_exam_accommodations\.examId, examId\)/.test(engine)
  && /eq\(online_exam_accommodations\.studentId, student\.id\)/.test(engine));
ok('درصد از clampExtraTimePercent می‌گذرد و به computeExamWindow داده می‌شود',
  /const extraTimePercent = clampExtraTimePercent\(acc\?\.extraTimePercent\)/.test(engine)
  && /extraTimePercent,\s*\n\s*graceSeconds: exam\.graceSeconds/.test(engine));
ok('درصد مؤثر روی تلاش snapshot می‌شود',
  /expiresAt: win\.expiresAt,\s*\n\s*extraTimePercent,/.test(engine));
ok('مقدار hardcoded صفر در شروع تلاش حذف شده است', !/extraTimePercent: 0,/.test(engine));

ok('اکشن SET_EXTRA_TIME فقط برای نقش مدیریتی است',
  /action: 'SET_EXTRA_TIME'/.test(proctor) && /تعیین زمان اضافه فقط برای مدیر\/کارشناس آموزش مجاز است/.test(proctor));
ok('درصد در سرور بین ۰ تا ۱۰۰ اعتبارسنجی می‌شود',
  /percent < 0 \|\| percent > 100/.test(proctor) && /درصد زمان اضافه باید بین ۰ تا ۱۰۰ باشد/.test(proctor));
ok('دانشجوی بدون ثبت‌نام در درسِ آزمون رد می‌شود',
  /این دانشجو در درسِ این آزمون ثبت‌نام ندارد/.test(proctor));
ok('درصد صفر ردیف تسهیلات را حذف و مقدار مثبت upsert می‌کند',
  /tx\.delete\(online_exam_accommodations\)/.test(proctor) && /onConflictDoUpdate\(/.test(proctor));
ok('تغییر تسهیلات در auditChain ثبت می‌شود',
  /ONLINE_EXAM_ACCOMMODATION_SET/.test(proctor));

ok('مسیر پایش اکشن SET_EXTRA_TIME را می‌پذیرد و attemptId اجباری نیست',
  /case 'SET_EXTRA_TIME'/.test(monitorRoute)
  && /input\.action !== 'SET_EXTRA_TIME'/.test(monitorRoute)
  && /studentId: Number\(body\?\.studentId \?\? 0\)/.test(monitorRoute));
ok('رستر پایش درصد تسهیلات هر دانشجو را برمی‌گرداند',
  /coalesce\(acc\."extraTimePercent", 0\)/.test(proctor)
  && /extraTimePercent: Number\(r\.extraTimePercent \?\? 0\)/.test(proctor));
ok('کنترل زمان اضافه فقط برای مدیر در کلاینت نمایش داده می‌شود',
  /canManageExtraTime=\{isPrivileged\(user\)\}/.test(monitorPage)
  && /canManageExtraTime && \(/.test(monitorClient)
  && /action: 'SET_EXTRA_TIME'/.test(monitorClient));

// ── مهاجرت ──
ok('مهاجرت ۰۱۹۳ جدول و ایندکس یکتا را idempotent می‌سازد',
  /CREATE TABLE IF NOT EXISTS "online_exam_accommodations"/.test(migration)
  && /CREATE UNIQUE INDEX IF NOT EXISTS "uq_oea_accommodation"/.test(migration)
  && /ON DELETE CASCADE/.test(migration));

console.log(`\nنتیجه: ${pass} گذشت، ${fail} شکست`);
if (fail) process.exit(1);
