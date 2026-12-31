/**
 * پوشش هدفمند پرتال‌های کمترآزمودهٔ /proctor و /alumni (F-P2-5).
 * اجرا: npx tsx tests/arch-proctor-alumni-coverage.test.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let pass = 0;
const ok = (cond: unknown, msg: string) => { assert.ok(cond, msg); pass++; };

function main() {
  // گاردِ نشست در layoutها از طریق requireRole است که خود getSessionUser() را
  // فرا می‌خواند و بدون نشست به /login هدایت می‌کند.
  const authSrc = read('src/lib/auth.ts');
  ok(/getSessionUser\(\{[^}]*allowPendingPasswordChange[^}]*\}\)/.test(authSrc),
    'requireRole نشست را از طریق getSessionUser بررسی می‌کند');
  ok(/if \(!u\) redirect\('\/login'\)/.test(authSrc),
    'requireRole بدون نشست به /login هدایت می‌کند');

  for (const portal of ['proctor', 'alumni']) {
    const layout = read(`src/app/${portal}/layout.tsx`);
    const page = read(`src/app/${portal}/page.tsx`);
    ok(/export const dynamic = 'force-dynamic'/.test(page), `${portal}: صفحه پویا (force-dynamic) است`);
    ok(/import \{[^}]*\brequireRole\b[^}]*\} from '@\/lib\/auth'/.test(layout) && /await requireRole\(\[/.test(layout),
      `${portal}: layout نشست و نقش را با requireRole بررسی می‌کند`);
    ok(/redirect\('\/login|redirect\('\/student/.test(layout),
      `${portal}: layout در شرایط نامعتبر کاربر را هدایت می‌کند`);
    ok(/HeaderHeightSync/.test(layout), `${portal}: ارتفاع هدر را با سرستون چسبان همگام می‌کند`);
    ok(/<PanelSwitcher|PortalNav/.test(layout), `${portal}: از ناوبری یکپارچه پرتال‌ها استفاده می‌کند`);
  }

  const proctor = read('src/app/proctor/ProctorExamAttendanceClient.tsx');
  const alumni = read('src/app/alumni/AlumniClient.tsx');
  ok(/<table[^>]*\brt\b/.test(proctor) && /<thead>/.test(proctor) && /scope="col"/.test(proctor),
    'جدول حضور ناظر معناشناسی سرستون دارد');
  ok(/<table[^>]*\brt\b/.test(alumni) && /<thead/.test(alumni) && /scope="col"/.test(alumni),
    'جدول درخواست‌های دانش‌آموخته معناشناسی سرستون دارد');
  ok(!/text-white\/85/.test(proctor + alumni), 'هیچ متن سفید کم‌کنتراست در این دو پرتال نیست');

  // لینک‌های خروجی layoutها باید به مسیرهای موجود REFERENCE شوند
  for (const target of ['/admin/exams', '/professor']) {
    ok(fs.existsSync(path.join(ROOT, 'src', 'app', target, 'page.tsx')),
      `مقصد لینک ${target} وجود دارد`);
  }

  // ثبت buildId در ضبط‌کنندهٔ شواهد مرورگری (F-P2-5)
  const capture = fs.readFileSync(path.join(ROOT, '..', 'docs', '.ux-audit-round3', 'capture.mjs'), 'utf8');
  ok(/getBuildContext/.test(capture) && /\.\.\.BUILD_CONTEXT/.test(capture),
    'ضبط‌کنندهٔ شواهد buildId/کامیت را در هر رکورد ثبت می‌کند');

  console.log(`✓ arch-proctor-alumni-coverage — ${pass} ادعا`);
}

main();
