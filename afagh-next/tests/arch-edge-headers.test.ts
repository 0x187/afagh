/**
 * تست سیاست هدرهای امنیتی (B-P0-2) — هماهنگی next.config.mjs و caddy/Caddyfile.
 *
 * سیاست اجباری: قاب‌بندی فقط هم‌مبدأ مجاز است (X-Frame-Options: SAMEORIGIN و
 * frame-ancestors 'self')؛ wildcard `*` یا وعدهٔ جاسازی cross-origin ممنوع است.
 *
 * اجرا:
 *   ./node_modules/.bin/tsx tests/arch-edge-headers.test.ts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

let pass = 0, fail = 0;
function ok(cond: boolean, msg: string) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg); }
}

async function main() {
  const HERE = path.dirname(fileURLToPath(import.meta.url));
  const nextConfigPath = path.resolve(HERE, '..', 'next.config.mjs');
  const caddyPath = path.resolve(HERE, '..', '..', 'caddy', 'Caddyfile');

  const nextConfigMod = await import(pathToFileURL(nextConfigPath).href);
  const nextConfig = nextConfigMod.default;
  const headerRules: Array<{ source: string; headers: Array<{ key: string; value: string }> }> =
    await nextConfig.headers();

  const catchAll = headerRules.find(r => r.source === '/:path*');
  assert.ok(catchAll, 'قانون سراسری /:path* در next.config.mjs باید وجود داشته باشد');
  const nextHeaders = new Map(catchAll.headers.map(h => [h.key.toLowerCase(), h.value]));

  const nextXfo = nextHeaders.get('x-frame-options');
  const nextCsp = nextHeaders.get('content-security-policy') ?? '';

  const caddyText = readFileSync(caddyPath, 'utf8');
  const caddyXfoMatch = caddyText.match(/^\s*X-Frame-Options\s+"([^"]+)"/m);
  const caddyCspMatch = caddyText.match(/^\s*Content-Security-Policy\s+"([^"]+)"/m);
  const caddyXfo = caddyXfoMatch?.[1];
  const caddyCsp = caddyCspMatch?.[1] ?? '';

  console.log('\n— X-Frame-Options —');
  ok(nextXfo === 'SAMEORIGIN', `next.config.mjs X-Frame-Options = SAMEORIGIN (واقعی: ${nextXfo})`);
  ok(caddyXfo === 'SAMEORIGIN', `Caddyfile X-Frame-Options = SAMEORIGIN (واقعی: ${caddyXfo})`);

  console.log('\n— CSP frame-ancestors —');
  ok(nextCsp.includes("frame-ancestors 'self'"), `CSP در next.config.mjs شامل frame-ancestors 'self' است (${nextCsp})`);
  ok(nextCsp.includes("object-src 'none'") && nextCsp.includes("base-uri 'self'"), 'CSP در next.config.mjs حفظ object-src/base-uri را دارد');
  ok(caddyCsp.includes("frame-ancestors 'self'"), `CSP در Caddyfile شامل frame-ancestors 'self' است`);
  ok(!/frame-ancestors\s+[^;"']*\*/i.test(nextCsp), 'CSP در next.config.mjs شامل wildcard frame-ancestors نیست');
  ok(!/frame-ancestors\s+[^;"']*\*/i.test(caddyCsp), 'CSP در Caddyfile شامل wildcard frame-ancestors نیست');
  ok(!/frame-ancestors\s+[^;"']*\*/i.test(caddyText) && !/frame-ancestors\s+[^;"']*\*/i.test(nextCsp), 'هیچ frame-ancestors * در فایل‌ها نیست');

  console.log('\n— هم‌ترازی توضیحات با کد —');
  const nextSrc = readFileSync(nextConfigPath, 'utf8');
  ok(!nextSrc.includes('frame-ancestors`/`X-Frame-Options` عمداً اینجا نیست'), 'کامنت کهنهٔ حذف frame-ancestors در next.config.mjs حذف شده است');

  if (fail) { console.log(`\n✗ ${fail} failed, ${pass} passed`); process.exit(1); }
  console.log(`\n✓ همهٔ آزمون‌ها گذشت (${pass})`);
}

main().catch((err) => { console.error(err); process.exit(1); });
