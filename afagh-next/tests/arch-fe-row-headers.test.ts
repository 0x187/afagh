/**
 * گارد دسترس‌پذیری جدول‌های مدیریت (F-P1-3):
 * تعمیم `scope="row"` روی سلول نخست ردیف‌های شناسه‌دار و حفظ `aria-sort`
 * در سرستون‌های مرتب‌شوندهٔ DataTable.
 * اجرا: ./node_modules/.bin/tsx tests/arch-fe-row-headers.test.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ADMIN = path.join(ROOT, 'src', 'app', 'admin');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const walk = (dir: string): string[] => {
  const out: string[] = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(p));
    else if (ent.name.endsWith('.tsx')) out.push(p);
  }
  return out;
};

/** فایل‌هایی که در this change سلول نخست ردیف به `<th scope="row">` تبدیل شد */
const CHANGED = [
  'src/app/admin/curriculum/components/SemestersTab.tsx',
  'src/app/admin/curriculum/coverage/page.tsx',
  'src/app/admin/enrollment-integrity/IntegrityClient.tsx',
  'src/app/admin/evaluation-staff/page.tsx',
  'src/app/admin/exam-day/page.tsx',
  'src/app/admin/exams/ExamPlanningClient.tsx',
  'src/app/admin/exams/handover/HandoverClient.tsx',
  'src/app/admin/finance/desk/page.tsx',
  'src/app/admin/finance/rules/RulesClient.tsx',
  'src/app/admin/finance/student/[id]/FinanceStudentClient.tsx',
  'src/app/admin/grade-objections/GradeObjectionsClient.tsx',
  'src/app/admin/grade-objections/page.tsx',
  'src/app/admin/graduation/GraduationClient.tsx',
  'src/app/admin/migration/BatchesTab.tsx',
  'src/app/admin/migration/CodeMapTab.tsx',
  'src/app/admin/migration/PhotosTab.tsx',
  'src/app/admin/offerings/OfferingsClient.tsx',
  'src/app/admin/online-exams/[id]/ExamBuilderClient.tsx',
  'src/app/admin/online-exams/[id]/monitor/MonitorClient.tsx',
  'src/app/admin/online-exams/[id]/report/ReportClient.tsx',
  'src/app/admin/online-exams/reports/page.tsx',
  'src/app/admin/reports/enrollment-kpi/page.tsx',
  'src/app/admin/samin/SaminClient.tsx',
  'src/app/admin/sanjesh/[id]/values/page.tsx',
  'src/app/admin/settings/SettingsClient.tsx',
  'src/app/admin/students/StudentsManagerClient.tsx',
  'src/app/admin/thesis-quotas/SupervisionTeamModal.tsx',
  'src/app/admin/thesis-quotas/ThesisQuotasClient.tsx',
  'src/app/admin/tuition/TuitionRulesClient.tsx',
  'src/app/admin/tuition/tariff/TariffClient.tsx',
  'src/app/admin/virtual-classes/AdminVirtualClassesClient.tsx',
  'src/app/admin/workflows/AdminWorkflowsClient.tsx',
];

const BASELINE_ROW_HEADERS = 98;
const THEAD_BLOCK = /<thead\b[\s\S]*?<\/thead>/g;

let pass = 0;
const ok = (cond: unknown, msg: string) => {
  assert.ok(cond, msg);
  pass++;
};

function main() {
  // ۱) شمارش «scope="row"» در تمام فایل‌های Table/Admin و مقایسه با خط پایه
  const adminFiles = walk(ADMIN);
  let rowHeaders = 0;
  let theadRowHeaders = 0;
  for (const f of adminFiles) {
    const src = fs.readFileSync(f, 'utf8');
    rowHeaders += (src.match(/scope="row"/g) ?? []).length;
    for (const block of src.matchAll(THEAD_BLOCK)) {
      theadRowHeaders += (block[0].match(/scope="row"/g) ?? []).length;
    }
  }
  ok(
    rowHeaders > BASELINE_ROW_HEADERS,
    `تعداد scope="row" در admin (${rowHeaders}) باید به‌طور صریح از خط پایه ${BASELINE_ROW_HEADERS} بیشتر باشد`,
  );
  ok(rowHeaders >= BASELINE_ROW_HEADERS + 50, `حداقل ۵۰ سرستون ردیف تازه اضافه شده است (${rowHeaders - BASELINE_ROW_HEADERS})`);
  ok(theadRowHeaders === 0, `هیچ <th scope="row"> نباید درون <thead> باشد (یافت: ${theadRowHeaders})`);

  // ۲) DataTable سرستون‌های مرتب‌شونده را با aria-sort و دو جهت اعلام می‌کند
  const dt = read('src/components/DataTable.tsx');
  ok(dt.includes('aria-sort'), 'DataTable.tsx دارای aria-sort است');
  ok(dt.includes("'ascending'") && dt.includes("'descending'"), 'DataTable.tsx هر دو جهت ascending/descending را پوشش می‌دهد');
  ok((dt.match(/aria-sort=/g) ?? []).length >= 2, 'هر دو سرستون ClientTh و ServerTh aria-sort دارند');

  // ۳) هر فایل تغییریافته با <thead> دارای scope="col" و scope="row" است و(scope="row") در thead ندارد
  for (const rel of CHANGED) {
    const src = read(rel);
    ok(fs.existsSync(path.join(ROOT, rel)), `فایل ${rel} موجود است`);
    if (/<thead\b/.test(src)) {
      ok(src.includes('scope="col"'), `${rel} برای سرستون‌های ستونی scope="col" دارد`);
      ok(src.includes('scope="row"'), `${rel} برای سرستون‌های ردیفی scope="row" دارد`);
    }
    let localBad = 0;
    for (const block of src.matchAll(THEAD_BLOCK)) {
      if (/<th\b[^>]*scope="row"/.test(block[0])) localBad++;
    }
    ok(localBad === 0, `${rel} هیچ <th scope="row"> درون <thead> ندارد`);
  }

  console.log(`✓ arch-fe-row-headers — ${pass} ادعا`);
}

try {
  main();
} catch (err) {
  console.error(err);
  process.exit(1);
}
