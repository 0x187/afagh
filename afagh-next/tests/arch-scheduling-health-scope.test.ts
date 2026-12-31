/**
 * گارد S13 — دامنهٔ دانشگاه در عارضه‌یابی سلامت برنامه‌ریزی (scheduling-health).
 * اجرا: npx tsx tests/arch-scheduling-health-scope.test.ts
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
  const health = read('src/lib/scheduling-health.ts');
  const actions = read('src/app/admin/scheduling/actions.ts');
  const engine = read('src/lib/scheduling-engine.ts');

  // ۱) امضای تابع باید universityId بگیرد
  ok(/export async function runSchedulingHealthCheck\(\s*termId:\s*number,\s*universityId\?:\s*number\s*\)/.test(health),
    'runSchedulingHealthCheck پارامتر اختیاری universityId دارد');

  // ۲) هر دو فیلتر دانشگاه تعریف و در حالت نامعتبر fail-closed هستند
  ok(/isRealUniversityId\(universityId\)\s*\?\s*sql`and o\."universityId" = \$\{universityId\}`\s*:\s*sql`and 1 = 0`/.test(health),
    'فیلتر دانشگاهِ عرضه‌ها با شناسهٔ نامعتبر به 1 = 0 تبدیل می‌شود');
  ok(/isRealUniversityId\(universityId\)\s*\?\s*sql`and c\."universityId" = \$\{universityId\}`\s*:\s*sql`and 1 = 0`/.test(health),
    'فیلتر دانشگاهِ کلاس‌ها با شناسهٔ نامعتبر به 1 = 0 تبدیل می‌شود');

  // ۳) تمام کوئری‌های SQL موتور باید یکی از فیلترها را اعمال کنند
  const sqlBlocks = [...health.matchAll(/db\.execute\(sql`([\s\S]*?)`\)/g)].map(m => m[1]);
  ok(sqlBlocks.length >= 6, `حداقل ۶ کوئری SQL در موتور وجود دارد (یافت‌شده: ${sqlBlocks.length})`);
  for (const [idx, block] of sqlBlocks.entries()) {
    const filtered = /\$\{uniOffering\}|\$\{uniClassroom\}/.test(block);
    ok(filtered, `کوئری SQL شمارهٔ ${idx + 1} فیلتر دانشگاه را اعمال می‌کند`);
  }
  // کوئری استخر شناور باید classrooms را join و با uniClassroom فیلتر کند
  ok(/from scheduling_room_grants g\s+join classrooms c on c\.id = g\."classroomId"[\s\S]*\$\{uniClassroom\}/.test(health),
    'کوئری استخر شناور از طریق classrooms به دانشگاه محدود می‌شود');

  // ۴) فراخوانی پیش‌بینی تقاضا باید دانشگاه را منتقل کند
  ok(/forecastCourseDemand\(Number\(sc\.courseId\), 40, universityId\)/.test(health),
    'forecastCourseDemand دانشگاه جاری را دریافت می‌کند');
  ok(/export async function forecastCourseDemand\(\s*courseId:\s*number,\s*standardCapacity\s*=\s*40,\s*universityId\?:\s*number\s*\)/.test(engine),
    'forecastCourseDemand پارامتر اختیاری universityId دارد');
  ok(/and s\."universityId" = \$\{universityId\}/.test(engine) && /and o\."universityId" = \$\{universityId\}/.test(engine),
    'forecastCourseDemand تقاضا و گذرانده‌ها را به دانشگاه محدود می‌کند');

  // ۵) اکشن باید دانشگاه را از سرور (serverUniId) بگیرد، نه از کلاینت
  const actionBody = actions.slice(actions.indexOf('export async function getSchedulingHealthAction'));
  ok(/const uid = await serverUniId\(\);/.test(actionBody), 'getSchedulingHealthAction دانشگاه را از serverUniId می‌گیرد');
  ok(/runSchedulingHealthCheck\(termId, uid\)/.test(actionBody), 'اکشن universityId را به موتور منتقل می‌کند');
  ok(/getSchedulingHealthAction\(termId:\s*number\)/.test(actionBody),
    'امضای اکشن پارامتر دانشگاه از کلاینت نمی‌گیرد');

  console.log(`✓ arch-scheduling-health-scope — ${pass} ادعا`);
}

main();
