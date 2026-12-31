/**
 * گارد تطابق مستندات معماری با کد جاری (B-P2-2 / F-P2-4).
 * اجرا: npx tsx tests/arch-docs-consistency.test.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const NEXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = path.resolve(NEXT, '..');
const read = (p: string) => fs.readFileSync(path.join(REPO, p), 'utf8');
const exists = (p: string) => fs.existsSync(path.join(REPO, p));
let pass = 0;
const ok = (cond: unknown, msg: string) => { assert.ok(cond, msg); pass++; };

function main() {
  const arch = read('docs/ARCHITECTURE.md');
  const foundation = read('docs/architecture/01-foundation.md');
  const fsr = read('afagh-next/FRONTEND_SECURITY_REVIEW.md');
  const adr = read('docs/architecture/adr-2026-12-24-audit-decisions.md');
  const nextConfig = read('afagh-next/next.config.mjs');
  const caddy = read('caddy/Caddyfile');
  const pkg = read('afagh-next/package.json');
  const proxy = read('afagh-next/src/proxy.ts');

  // ۱) پیوندهای داخلی مستند مرکزی باید به فایل‌های موجود refer شوند
  const links = [...arch.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)].map(m => m[1]);
  ok(links.length >= 5, 'ARCHITECTURE.md دارای حداقل ۵ پیوند داخلی است');
  for (const link of links) {
    ok(exists(path.join('docs', link)), `پیوند ARCHITECTURE.md → ${link} موجود است`);
  }

  // ۲) حقایق کلیدی post-audit در مستند مرکزی منعکس شوند
  ok(/scripts\/run-tests\.mjs/.test(arch), 'ARCHITECTURE.md اجراکنندهٔ کشف تست را مستند می‌کند');
  ok(/__Host-afagh_session/.test(arch), 'ARCHITECTURE.md مهاجرت کوکی __Host- را مستند می‌کند');
  ok(/schema-\*\.ts/.test(arch), 'ARCHITECTURE.md تکه‌های اسکیما را مستند می‌کند');
  ok(/gate:perf/.test(arch), 'ARCHITECTURE.md دروازهٔ عملکرد CI را مستند می‌کند');
  ok(/afagh-backend-architecture-research-report\.md/.test(arch) && /afagh-frontend-architecture-research-report\.md/.test(arch),
    'ARCHITECTURE.md به هر دو گزارش تحلیلی عمیق پیوند می‌دهد');
  ok(/2026-12-24-audit-remediation-status\.md/.test(arch),
    'ARCHITECTURE.md به جدول وضعیت اصلاحات پیوند می‌دهد');

  // ۳) سیاست کلیک‌جکینگ در هر دو لبه و مستندات یکسان باشد
  ok(/X-Frame-Options['":\s,]+SAMEORIGIN/.test(nextConfig) && /frame-ancestors 'self'/.test(nextConfig),
    'next.config.mjs سیاست هم‌منشأ را اعمال می‌کند');
  ok(/X-Frame-Options[" \t:]+SAMEORIGIN/.test(caddy) && /frame-ancestors 'self'/.test(caddy),
    'Caddyfile سیاست هم‌منشأ را اعمال می‌کند');
  ok(!/عمداً frame policy ندارد/.test(fsr) && !/عمداً ندارد/.test(fsr),
    'FRONTEND_SECURITY_REVIEW.md دیگر فقدان frame policy در Next را ادعا نمی‌کند');
  ok(/mirror شده/.test(fsr), 'FRONTEND_SECURITY_REVIEW.md هم‌سانی دو لبه را ثبت می‌کند');

  // ۴) روایت کوکی نشست در مستندات با لبه و auth سازگار باشد
  ok(/__Host-afagh_session/.test(proxy) && /__Host-afagh_session/.test(fsr),
    'پروکسی و سند امنیت فرانت‌اند هر دو نام کوکی مهاجرت‌شده را می‌شناسند');
  ok(/یادداشت به‌روزرسانی/.test(foundation),
    'فصل ۱ محدودهٔ تاریخی ارجاعات خطی خود را تصریح می‌کند');

  // ۵) ADR و منابع تأییدشده وجود داشته باشند و ادعای منبع تأییدنشده نکنند
  ok(/accepted/.test(adr) && /deferred-with-mitigation/.test(adr), 'ADR برچسب‌های صادقانه وضعیت را به‌کار می‌برد');
  ok(exists('docs/.arch-deep-research/external-sources-verified.md'),
    'فهرست منابع بیرونی تأییدشده موجود است');
  const verified = read('docs/.arch-deep-research/external-sources-verified.md');
  ok(/OWASP|WCAG|PostgreSQL|Next\.js/.test(verified), 'منابع تأییدشده، مراجع رسمی را ثبت می‌کند');

  // ۶) بستهٔ تست و دروازهٔ عملکرد در package.json ثبت باشند
  ok(/"test":\s*"node scripts\/run-tests\.mjs"/.test(pkg), 'package.json از اجراکنندهٔ کشف تست استفاده می‌کند');
  ok(/"gate:perf":\s*"node scripts\/ci-perf-gate\.mjs"/.test(pkg), 'package.json دروازهٔ perf را تعریف می‌کند');

  // ۷) گاردها و اسناد وضعیت جدید در ریپو حاضر باشند
  for (const f of [
    'docs/architecture/2026-12-24-audit-remediation-status.md',
    'afagh-next/docs/rls-read-coverage-audit.md',
    'afagh-next/docs/pii-cutover-status.md',
  ]) {
    ok(exists(f), `سند وضعیت ${f} موجود است`);
  }

  // ۸) هیچ کاراکتر چینی/ژاپنی سرگردان در اسناد و گاردهای تازه‌واردشده نباشد
  const cjk = /[\u4e00-\u9fff\u3040-\u30ff]/;
  for (const f of [
    'docs/ARCHITECTURE.md',
    'docs/architecture/01-foundation.md',
    'afagh-next/FRONTEND_SECURITY_REVIEW.md',
    'afagh-next/tests/arch-proctor-alumni-coverage.test.ts',
    'afagh-next/tests/arch-docs-consistency.test.ts',
  ]) {
    ok(!cjk.test(read(f)), `هیچ کاراکتر سرگردان CJK در ${f} نیست`);
  }

  console.log(`✓ arch-docs-consistency — ${pass} ادعا`);
}

main();
