/**
 * رگرسیون RLS جدول‌های محتوای آزمون (بانک سؤال/سؤال/تعریف/استخر):
 * سؤال و کلید پاسخ نباید با نقش afagh_app برای دانشجو قابل خواندن باشد.
 *     npx tsx tests/online-exam-rls-content.test.ts
 */
import { readFileSync } from 'node:fs';

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); }
};

const read = (p: string) => readFileSync(`${process.cwd()}/${p}`, 'utf8');
const sql = read('src/db/pg-hardening.sql');
const hardening = read('scripts/hardening.mjs');

const TABLES = ['question_bank_items', 'online_exam_defs', 'online_exam_questions', 'online_exam_pool_rules'];
const POLICY: Record<string, string> = {
  question_bank_items: 'qbi_owner_rw',
  online_exam_defs: 'oed_staff_rw',
  online_exam_questions: 'oeq_staff_rw',
  online_exam_pool_rules: 'oepr_staff_rw',
};

// استخراج بلوک هر جدول (از ALTER TABLE تا POLICY بعدی)
const blockOf = (table: string): string => {
  const start = sql.indexOf(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;`);
  if (start < 0) return '';
  const next = sql.indexOf('\nALTER TABLE "', start + 10);
  return sql.slice(start, next < 0 ? undefined : next);
};

for (const t of TABLES) {
  const block = blockOf(t);
  ok(`${t}: RLS فعال است`, block.length > 0);
  ok(`${t}: سیاست ${POLICY[t]} تعریف شده`, block.includes(`CREATE POLICY ${POLICY[t]} ON "${t}" FOR ALL TO afagh_app`));
  ok(`${t}: سیاست فقط به app.user_id تکیه دارد (نه app.role/app.university_id)`,
    block.includes("current_setting('app.user_id', true)") && !block.includes("current_setting('app.role'"));
  ok(`${t}: USING و WITH CHECK هر دو دارند`, block.includes('USING (') && block.includes('WITH CHECK ('));
  ok(`${t}: در فهرست RLS_TABLES گارد سخت‌سازی هست`, new RegExp(`'${t}'`).test(hardening));
}

// دانشجو نباید هیچ مسیر دسترسی مستقیم DB به محتوای آزمون/بانک داشته باشد.
for (const t of TABLES) {
  const block = blockOf(t);
  ok(`${t}: سیاستی برای دانشجو (students.userId) ندارد`,
    !/students[\s\S]{0,80}"userId"\s*=\s*nullif\(current_setting\('app\.user_id'/.test(block));
}
ok('مدیر/کارشناس آموزش (ADMIN/EDU_EXPERT/VICE_EDU) در سیاست‌ها مجاز است',
  TABLES.every(t => blockOf(t).includes("r.\"code\" IN ('ADMIN', 'EDU_EXPERT', 'VICE_EDU')")));
ok('بانک سؤال: مالک/سازنده (ownerStaffId/createdByUserId) به ردیف‌های خودش دسترسی دارد',
  blockOf('question_bank_items').includes('"ownerStaffId" IN (SELECT st."id" FROM "staff" st')
  && blockOf('question_bank_items').includes('"createdByUserId" = nullif(current_setting'));
ok('آزمون/سؤال/استخر: استاد از مسیر ارائهٔ درس خودش (professorId/offering_professors) دسترسی دارد',
  ['online_exam_defs', 'online_exam_questions', 'online_exam_pool_rules'].every(t =>
    blockOf(t).includes('"online_exam_offerings" eo')
    && blockOf(t).includes('o."professorId" = s."id"')
    && blockOf(t).includes('"offering_professors"')));
ok('جدول‌های محتوای آزمون پیش از این در RLS_TABLES نبودند و اکنون هر چهارتا اضافه شده‌اند',
  TABLES.every(t => hardening.split('\n').some(l => l.includes(`'${t}'`))));

// تسهیلات زمان آزمون (0194): studentId/grantedByUserId ⇒ RLS اجباری
const accBlock = blockOf('online_exam_accommodations');
ok('online_exam_accommodations: RLS فعال است', accBlock.length > 0);
ok('online_exam_accommodations: سیاست خواندن oea_accommodation_read تعریف شده',
  accBlock.includes('CREATE POLICY oea_accommodation_read ON "online_exam_accommodations" FOR SELECT TO afagh_app'));
ok('online_exam_accommodations: سیاست نوشتن oea_accommodation_write تعریف شده',
  accBlock.includes('CREATE POLICY oea_accommodation_write ON "online_exam_accommodations" FOR ALL TO afagh_app'));
ok('online_exam_accommodations: دانشجو فقط ردیف خودش را می‌خواند',
  accBlock.includes('"studentId" IN (SELECT st."id" FROM "students" st'));
ok('online_exam_accommodations: در فهرست RLS_TABLES گارد سخت‌سازی هست',
  hardening.split('\n').some(l => l.includes("'online_exam_accommodations'")));

console.log(`\nنتیجه: ${pass} گذشت، ${fail} شکست`);
if (fail) process.exit(1);
