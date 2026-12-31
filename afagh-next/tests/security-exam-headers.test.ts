/**
 * تست هدرهای عدم کش و ساختار امنیتی مسیرهای آزمون (S08 / Batch 1).
 *
 * سند مرجع: docs/SECURITY-TEST-CHECKLIST-20.md
 * اجرا:
 *   npx tsx tests/security-exam-headers.test.ts
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

let pass = 0, fail = 0;
function ok(cond: boolean, msg: string) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg); }
}

async function main() {
  const HERE = path.dirname(fileURLToPath(import.meta.url));
  const ROOT = path.resolve(HERE, '..');
  const REPO = path.resolve(ROOT, '..');
  const configPath = path.join(ROOT, 'next.config.mjs');
  const mod = await import(pathToFileURL(configPath).href);
  const rules: Array<{ source: string; headers: Array<{ key: string; value: string }> }> =
    await mod.default.headers();

  const bySource = new Map(rules.map(r => [r.source, new Map(r.headers.map(h => [h.key.toLowerCase(), h.value]))]));
  const privateSources = [
    '/api/exam/attempt/:path*',
    '/api/exam/file/:path*',
    '/api/exam/start/:path*',
    '/student/online-exams/:path*',
    '/admin/question-bank/:path*',
    '/admin/online-exams/:path*',
  ];

  console.log('\n— Cache-Control / X-Robots-Tag مسیرهای حساس —');
  for (const src of privateSources) {
    const h = bySource.get(src);
    ok(Boolean(h), `${src} قانون هدر اختصاصی دارد`);
    if (!h) continue;
    ok(h.get('cache-control')?.includes('no-store') === true, `${src} ← Cache-Control: no-store`);
    ok(h.get('x-robots-tag')?.includes('noindex') === true, `${src} ← X-Robots-Tag: noindex`);
  }

  console.log('\n— عدم آسیب به کش داراییهای عمومی —');
  const catchAll = bySource.get('/:path*');
  ok(Boolean(catchAll), 'قانون سراسری /:path* حفظ شده است');
  ok(!catchAll?.get('cache-control')?.includes('no-store'), 'no-store به /:path* سراسری اعمال نشده است');

  console.log('\n— وجود گارد و سند Batch 1 —');
  const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  ok(pkg.scripts?.['security:guard'] === 'node scripts/security-guard.mjs', 'اسکریپت security:guard در package.json ثبت شده است');
  ok(existsSync(path.join(ROOT, 'scripts', 'security-guard.mjs')), 'فایل scripts/security-guard.mjs موجود است');
  const doc = readFileSync(path.join(REPO, 'docs', 'SECURITY-TEST-CHECKLIST-20.md'), 'utf8');
  ok(/^### S20\b/m.test(doc), 'چک‌لیست ۲۰ تست شامل S20 است');
  ok(/^### S01\b/m.test(doc) && /^### S14\b/m.test(doc), 'چک‌لیست شامل S01 و S14 است');
  const workflow = readFileSync(path.join(REPO, '.github', 'workflows', 'security.yml'), 'utf8');
  ok(workflow.includes('npm run security:guard'), 'گردش‌کار Security گارد استاتیک را اجرا می‌کند');
  ok(workflow.includes('tests/security-exam-headers.test.ts'), 'گردش‌کار Security تست هدرهای آزمون را اجرا می‌کند');

  if (fail) { console.log(`\n✗ ${fail} failed, ${pass} passed`); process.exit(1); }
  console.log(`\n✓ همهٔ آزمون‌ها گذشت (${pass})`);
}

main().catch((err) => { console.error(err); process.exit(1); });
