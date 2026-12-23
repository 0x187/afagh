/**
 * ════════════════════════════════════════════════════════════════════════
 *  گروه‌بندیِ رشته‌های تکراری — تستِ خالص (بدون DB)
 * ════════════════════════════════════════════════════════════════════════
 *
 *  چرا: در جدولِ `majors` برای یک نامِ واحد چند رکورد وجود دارد (ورودِ
 *  کهنهٔ سما): «الکتروتکنيک» سه رکورد، «حسابداري» هفت رکورد. کاربر در
 *  فهرستِ کشویی نام را چند بار می‌دید و با انتخابِ یکی، بقیهٔ دانشجویانِ
 *  همان رشته از کارتابل حذف می‌شدند.
 */
import { groupMajorRows } from '../src/lib/finance-engine/major-groups';

let pass = 0;
let fail = 0;
const ok = (c: boolean, m: string, detail = ''): void => {
  if (c) { pass++; console.log('  ✓', m); }
  else { fail++; console.log('  ✗', m, detail ? `\n      ${detail}` : ''); }
};
const eq = (a: unknown, b: unknown, m: string): void =>
  ok(JSON.stringify(a) === JSON.stringify(b), m, `expected ${JSON.stringify(b)} got ${JSON.stringify(a)}`);

const row = (id: number, name: string, degreeLevelId: number | null, degreeTitle: string | null, cnt: number) =>
  ({ id, name, degreeLevelId, degreeTitle, cnt });

console.log('\n۱) تکراریِ هم‌نام و هم‌مقطع ادغام می‌شود');
{
  const g = groupMajorRows([
    row(121, 'الکتروتکنيک', 18, 'کارداني پيوسته', 1061),
    row(230, 'الکتروتکنيک', 18, 'کارداني پيوسته', 12),
    row(207, 'الکتروتکنيک', 18, 'کارداني پيوسته', 3),
  ]);
  eq(g.length, 1, 'یک گزینه برای سه رکوردِ هم‌نام');
  eq(g[0].id, 121, 'نماینده = رکوردی که بیشترین دانشجو را دارد');
  eq(g[0].ids, [121, 230, 207], 'همهٔ شناسه‌های گروه نگه داشته می‌شوند');
  eq(g[0].studentCount, 1076, 'شمارِ دانشجو = جمعِ کلِ گروه');
  eq(g[0].label, 'الکتروتکنيک', 'برچسبِ ساده چون نام یکتا است');
}

console.log('\n۲) نامِ یکسان در چند مقطع جدا می‌ماند (با ذکرِ مقطع)');
{
  const g = groupMajorRows([
    row(111, 'حسابداري', 18, 'کارداني پيوسته', 1492),
    row(132, 'حسابداري', 19, 'کارشناسي', 1218),
    row(117, 'حسابداري', 17, 'کارشناسي ناپيوسته', 1030),
    row(149, 'حسابداري', 15, 'کارشناسي ارشد', 680),
  ]);
  eq(g.length, 4, 'چهار مقطع = چهار گزینه');
  ok(g.every((o) => o.label.includes('—')), 'برچسب شاملِ مقطع است', g.map((o) => o.label).join(' | '));
  ok(g.some((o) => o.label === 'حسابداري — کارشناسي'), 'برچسبِ «حسابداري — کارشناسي» ساخته شد',
    g.map((o) => o.label).join(' | '));
  ok(g.every((o) => o.ids.length === 1), 'هر گروه یک شناسه دارد');
}

console.log('\n۳) شکستِ تساوی');
{
  const g = groupMajorRows([
    row(9, 'الف', 1, 'کارشناسي', 5),
    row(3, 'الف', 1, 'کارشناسي', 5),
  ]);
  eq(g[0].id, 3, 'در تساوی، شناسهٔ کوچک‌تر نماینده می‌شود');
  eq(g[0].ids, [3, 9], 'همهٔ شناسه‌ها در گروه');
}

console.log('\n۴) ورودیِ خالی و تک‌رکوردی');
{
  eq(groupMajorRows([]).length, 0, 'ورودیِ خالی → بدون گزینه');
  const g = groupMajorRows([row(5, 'ب', null, null, 7)]);
  eq(g.length, 1, 'یک رکورد → یک گزینه');
  eq(g[0].degreeTitle, null, 'مقطعِ null حفظ می‌شود');
  eq(g[0].label, 'ب', 'بدون مقطع، برچسب = نام');
}

console.log('\n۵) ترتیبِ الفبایی');
{
  const g = groupMajorRows([
    row(1, 'ب', 1, 'کارشناسي', 1),
    row(2, 'الف', 1, 'کارشناسي', 1),
  ]);
  eq(g.map((o) => o.title), ['الف', 'ب'], 'مرتب‌شده بر اساسِ نام');
}

console.log(`\nنتیجه: ${pass} موفق، ${fail} ناموفق`);
if (fail > 0) process.exit(1);
