/**
 * تست خروجی چندقالبی گزارش‌ها (P1-07):
 *   • هستهٔ خالص: تاریخ شمسی تهران، متادیتا/واترمارک/نسخه، نام فایل ایمن،
 *     انتخاب ستون، گارد تزریق فرمول CSV، SpreadsheetML و نمای چاپی HTML
 *   • گاردهای ایستای مسیر سرور/اکشن/کلاینت/چاپ: نقش، دامنهٔ دانشگاه،
 *     ممیزی غیرحساس REPORT_EXPORT، no-store/nosniff و نام فایل امن
 *
 * اجرا: npx tsx tests/report-export.test.ts
 * (وابسته به DB نیست؛ هسته کاملاً خالص است.)
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_EXPORT_SIGNERS,
  REPORT_EXPORT_ACTION,
  REPORT_EXPORT_FORMATS,
  REPORT_EXPORT_VERSION,
  buildReportCsv,
  buildReportExportAuditDetails,
  buildReportExportMeta,
  buildReportPrintHtml,
  buildSpreadsheetXml,
  csvCellValue,
  csvReportCell,
  exportFormatExtension,
  exportFormatLabel,
  exportFormatMimeType,
  formatJalaliTehran,
  isReportExportFormat,
  numericReportValue,
  safeExportFilename,
  selectReportColumns,
  type ReportExportColumn,
} from '../src/lib/report-export-core.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const read = (rel: string): string => readFileSync(path.join(ROOT, rel), 'utf8');

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); }
};
const eq = (name: string, got: unknown, want: unknown) => {
  const same = JSON.stringify(got) === JSON.stringify(want);
  ok(name, same, `got=${JSON.stringify(got)} want=${JSON.stringify(want)}`);
};

// ─────────────────────────────────────────────────────────────────────
console.log('\n۱) قالب‌ها، تاریخ شمسی تهران و متادیتای خروجی');

ok('قالب‌های پشتیبانی‌شده csv/xls/print هستند',
  eq('REPORT_EXPORT_FORMATS', REPORT_EXPORT_FORMATS, ['csv', 'xls', 'print']) === undefined
  && REPORT_EXPORT_FORMATS.join(',') === 'csv,xls,print');
ok('تشخیص قالب معتبر/نامعتبر',
  isReportExportFormat('csv') && isReportExportFormat('xls') && isReportExportFormat('print')
  && !isReportExportFormat('json') && !isReportExportFormat('') && !isReportExportFormat(null));
eq('پسوند قالب‌ها', [exportFormatExtension('csv'), exportFormatExtension('xls'), exportFormatExtension('print')], ['csv', 'xls', 'html']);
ok('مایم‌تایپ CSV و صفحه‌گسترده و HTML',
  exportFormatMimeType('csv').includes('text/csv')
  && exportFormatMimeType('xls').includes('application/vnd.ms-excel')
  && exportFormatMimeType('print').includes('text/html'));
ok('برچسب قالب‌ها بدون نام تجاری', exportFormatLabel('xls').includes('XLS') && exportFormatLabel('csv') === 'CSV');

eq('تاریخ شمسی تهران (فقط تاریخ)', formatJalaliTehran('2026-12-17T12:00:00Z', false), '۱۴۰۵/۰۹/۲۶');
eq('تاریخ و ساعت شمسی تهران', formatJalaliTehran('2026-12-17T12:00:00Z', true), '۱۴۰۵/۰۹/۲۶ - ۱۵:۳۰');
ok('خروجی تاریخ فقط ارقام فارسی دارد', !/\d/.test(formatJalaliTehran('2026-12-17T12:00:00Z', true)));
eq('عبور از نیمه‌شب تهران روز بعد را نشان می‌دهد',
  formatJalaliTehran('2026-02-10T21:00:00Z', false),
  formatJalaliTehran('2026-02-11T00:00:00Z', false));
eq('ورودی تاریخ نامعتبر «—» می‌دهد', formatJalaliTehran('not-a-date'), '—');

const meta = buildReportExportMeta({
  title: 'گزارش دانشجویان فعال',
  kind: 'active-term',
  generatedAt: '2026-12-17T12:00:00Z',
  universityTitle: 'دانشگاه آزمایشی',
  rowCount: 7,
  total: 10,
  truncated: true,
});
eq('نسخه پیش‌فرض متادیتا', meta.version, REPORT_EXPORT_VERSION);
eq('ISO زمان تولید', meta.generatedAtIso, '2026-12-17T12:00:00.000Z');
eq('تاریخ تولید شمسی (تاریخ‌تنها)', meta.generatedDateJalali, '۱۴۰۵/۰۹/۲۶');
ok('تاریخ تولید شمسی همراه ساعت', meta.generatedAtJalali.includes('۱۴۰۵/۰۹/۲۶') && meta.generatedAtJalali.includes('۱۵:۳۰'));
ok('واترمارک شامل دانشگاه، عنوان، نسخه و تاریخ است',
  meta.watermarkText.includes('دانشگاه آزمایشی') && meta.watermarkText.includes('گزارش دانشجویان فعال')
  && meta.watermarkText.includes('نسخه ۱.۰') && meta.watermarkText.includes('۱۴۰۵/۰۹/۲۶'));
eq('شمارش‌ها و پرچم بریدگی',
  [meta.rowCount, meta.total, meta.truncated], [7, 10, true]);
eq('امضاهای پیش‌فرض', meta.signatureLabels, [...DEFAULT_EXPORT_SIGNERS]);
eq('امضای اختیاری خالی', buildReportExportMeta({
  title: 'گ', kind: 'k', generatedAt: '2026-12-17T12:00:00Z', rowCount: 0, signers: [],
}).signatureLabels, []);
eq('برچسب‌های امضای خالی/تکراری حذف/تمیز می‌شوند', buildReportExportMeta({
  title: 'گ', kind: 'k', generatedAt: '2026-12-17T12:00:00Z', rowCount: 0, signers: [' تهیه‌کننده ', '  ', 'تأیید'],
}).signatureLabels, ['تهیه‌کننده', 'تأیید']);
eq('زمان نامعتبر در متادیتا', (() => {
  const m = buildReportExportMeta({ title: 'گ', kind: 'k', generatedAt: 'bad-date', rowCount: 0 });
  return [m.generatedAtIso, m.generatedAtJalali, m.generatedDateJalali];
})(), ['', '—', '—']);

// ─────────────────────────────────────────────────────────────────────
console.log('\n۲) نام فایل ایمن (بدون مسیر، کاراکتر غیرمجاز و با پسوند سفید)');

const fixedDate = '2026-12-17T12:00:00Z';
const f1 = safeExportFilename('گزارش ../../etc/passwd', 'csv', fixedDate);
ok('نام فایل مسیر/نقطهٔ تکراری ندارد', !f1.includes('..') && !f1.includes('/') && !f1.includes('\\'));
ok('نام فایل فارسی را حفظ می‌کند', f1.startsWith('گزارش-etc-passwd_'));
ok('نام فایل قطعی و دارای مهر زمانی است', f1 === `گزارش-etc-passwd_20261217-120000.csv`);
eq('پسوند pdf/چاپ html است', safeExportFilename('report', 'print', fixedDate).endsWith('.html'), true);
eq('پسوند xls', safeExportFilename('report', 'xls', fixedDate).endsWith('.xls'), true);
const f2 = safeExportFilename('a:b*c?d"e<f>g|h\u0000', 'csv', fixedDate);
ok('کاراکترهای غیرمجاز و کنترلی حذف می‌شوند', !/[:*?"<>|\u0000]/.test(f2) && f2.startsWith('a-b-c-d-e-f-g-h_'));
ok('نام پایه خالی به report برمی‌گردد', safeExportFilename('', 'csv', fixedDate).startsWith('report_'));
ok('نام بلند محدود می‌شود', safeExportFilename('x'.repeat(300), 'csv', fixedDate).split('_')[0].length <= 80);
let invalidFormatThrew = false;
try { safeExportFilename('report', 'exe' as never, fixedDate); } catch { invalidFormatThrew = true; }
ok('فرمت خارج از فهرست سفید در نام فایل رد می‌شود', invalidFormatThrew);

// ─────────────────────────────────────────────────────────────────────
console.log('\n۳) انتخاب ستون‌ها با حفظ ترتیب و حذف تکراری');

const columns: ReportExportColumn[] = [
  { key: 'name', title: 'نام' },
  { key: 'code', title: 'کد دانشجویی' },
  { key: 'amount', title: 'مبلغ', format: 'MONEY' },
  { key: 'date', title: 'تاریخ', format: 'DATE' },
];
eq('ستون‌های انتخابی به ترتیب اصلی می‌آیند', selectReportColumns(columns, ['date', 'name', 'date', 'unknown']).map(c => c.key), ['name', 'date']);
eq('نبود انتخاب = همهٔ ستون‌ها', selectReportColumns(columns).map(c => c.key), ['name', 'code', 'amount', 'date']);
eq('انتخاب خالی = همهٔ ستون‌ها', selectReportColumns(columns, []).map(c => c.key), ['name', 'code', 'amount', 'date']);
eq('کلیدهای نامعتبر نتیجهٔ خالی می‌دهند (fail-closed)', selectReportColumns(columns, ['nope']), []);
eq('ستون تکراری در ورودی یک بار می‌آید', selectReportColumns([columns[0], columns[0], columns[1]], ['name']).map(c => c.key), ['name']);

// ─────────────────────────────────────────────────────────────────────
console.log('\n۴) CSV: نقل‌قول، گارد تزریق فرمول و اعداد خام');

eq('ستون عددی مقدار خام می‌دهد', [numericReportValue(-1500, 'MONEY'), numericReportValue('1403', 'YEAR'), numericReportValue('abc', 'MONEY')], ['-1500', '1403', null]);
eq('متن با فرمول با تک‌کوتیشن خنثی می‌شود', csvReportCell('=HYPERLINK("x","y")'), `"'=HYPERLINK(""x"",""y"")"`);
eq('متن با نقل‌قول دوتایی escape می‌شود', csvReportCell('سلام, "دنیا"'), `"سلام, ""دنیا"""`);
eq('عدد منفی در ستون عددی گارد فرمول نمی‌گیرد', csvReportCell(-1500, 'MONEY'), '-1500');
eq('عدد صفر-string در ستون عددی خام می‌ماند', csvReportCell('00123', 'NUMBER'), '123');
eq('مقدار عددی نامعتبر سلول خالی می‌شود', csvReportCell('abc', 'MONEY'), '""');
eq('گارد فرمول برای + و @ فعال است', [csvReportCell('+1'), csvReportCell('@cmd')], [`"'+1"`, `"'@cmd"`]);
eq('csvCellValue سازگاری: عدد خام و متن خنثی', [csvCellValue(500, 'AMOUNT'), csvCellValue('=1')], ['500', "'=1"]);

const csvRows = [
  { name: '=HYPERLINK("x","y")', amount: -1500, code: '00123', date: '2026-12-17T12:00:00Z' },
  { name: 'علی', amount: 2500000, code: '00999', date: '2026-12-18T12:00:00Z' },
];
const csv = buildReportCsv(columns, csvRows);
ok('CSV پیش‌فرض BOM دارد', csv.startsWith('\ufeff'));
ok('CSV خطوط را با CRLF جدا می‌کند', csv.split('\r\n').length === 3);
ok('هدر CSV نقل‌قول‌شده است', csv.includes('"نام","کد دانشجویی","مبلغ","تاریخ"'));
ok('فرمول متن در CSV با نقل‌قول و آپاستروف خنثی است', csv.includes(`"'=HYPERLINK(""x"",""y"")"`));
ok('هیچ سلولی با فرمول خام شروع نمی‌شود', !/,"[=+@|]/.test(csv));
ok('اعداد در CSV خام و قابل جمع‌اند',
  csv.includes('"00123",-1500,') && csv.includes('"00999",2500000,'));
ok('تاریخ در CSV شمسی است', csv.includes('۱۴۰۵/۰۹/۲۶') && !csv.includes('2026-12-17'));
const csvNoBom = buildReportCsv(columns, csvRows, { bom: false });
ok('گزینهٔ بدون BOM کار می‌کند', !csvNoBom.startsWith('\ufeff') && csvNoBom.startsWith('"نام"'));

// ─────────────────────────────────────────────────────────────────────
console.log('\n۵) صفحه‌گستردهٔ XML (SpreadsheetML بدون وابستگی)');

const xmlRows = [
  { name: 'a < b & "c" \u0000', amount: -1500, code: '=1+1', date: '2026-12-17T12:00:00Z' },
];
const xml = buildSpreadsheetXml({ columns, rows: xmlRows, meta, totals: { name: 'جمع', amount: 1000 } });
ok('XML با اعلان UTF-8 شروع می‌شود', xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
ok('ریشهٔ Workbook با فضای‌نام SpreadsheetML دارد', xml.includes('<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"'));
ok('کاربرگ و جدول ساخته می‌شوند', xml.includes('<Worksheet ss:Name="گزارش دانشجویان فعال">') && xml.includes('<Table '));
ok('متن XML escape می‌شود', xml.includes('a &lt; b &amp; &quot;c&quot;') && !xml.includes('< b &'));
ok('کاراکتر کنترلی نامعتبر حذف می‌شود', !xml.includes('\u0000'));
ok('فرمول متن در XML خنثی و escape می‌شود', xml.includes('&apos;=1+1') && !xml.includes('>=1+1<'));
ok('ستون عددی در XML عدد خام است', xml.includes('<Data ss:Type="Number">-1500</Data>'));
ok('ردیف متادیتا شامل عنوان/نسخه/واترمارک/تاریخ است',
  xml.includes('گزارش دانشجویان فعال') && xml.includes('نسخه: ۱.۰')
  && xml.includes('۱۴۰۵/۰۹/۲۶') && xml.includes(meta.watermarkText));
ok('ردیف جمع با استایل جمع ساخته می‌شود', xml.includes('ss:ID="sTotalNum"') && xml.includes('>1000</Data>'));
ok('نام برگه کاراکترهای غیرمجاز را ندارد', !/[\[\]:*?/\\]/.test((/<Worksheet ss:Name="([^"]*)"/.exec(xml) ?? [])[1] ?? ''));
const xmlNoMeta = buildSpreadsheetXml({ columns, rows: xmlRows });
ok('بدون متادیتا هدر در ردیف اول است',
  !xmlNoMeta.includes('ss:StyleID="sTitle"') && !xmlNoMeta.includes('ss:StyleID="sMeta"')
  && xmlNoMeta.includes('ss:ID="sHeader"'));

// ─────────────────────────────────────────────────────────────────────
console.log('\n۶) نمای چاپی HTML: واترمارک، نسخه، تاریخ و امضای اختیاری');

const printMeta = buildReportExportMeta({
  title: 'گزارش <ویژه> & "آزمایشی"',
  kind: 'active-term',
  version: '2.3',
  generatedAt: '2026-12-17T12:00:00Z',
  universityTitle: 'دانشگاه <آزمایشی>',
  rowCount: 1,
  total: 3,
  truncated: true,
  signers: ['تهیه‌کننده', 'مدیر'],
});
const html = buildReportPrintHtml({
  columns,
  rows: [{ name: '<img src=x onerror=alert(1)>', amount: 500, code: '0007', date: '2026-12-17T12:00:00Z' }],
  meta: printMeta,
  summary: 'خلاصهٔ <گزارش>',
});
ok('HTML مستقل با lang/dir و charset است',
  html.includes('<!DOCTYPE html>') && html.includes('lang="fa" dir="rtl"') && html.includes('<meta charset="utf-8"'));
ok('عنوان و متن HTML escape می‌شوند',
  html.includes('گزارش &lt;ویژه&gt; &amp; &quot;آزمایشی&quot;') && !html.includes('<img src=x'));
const htmlEsc = (s: string): string => s
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
ok('واترمارک در HTML هست', html.includes('class="watermark"') && html.includes(htmlEsc(printMeta.watermarkText)));
ok('نسخه و تاریخ و تعداد در متای نمای چاپی هستند',
  html.includes('نسخه: ۲.۳') && html.includes('۱۴۰۵/۰۹/۲۶') && html.includes('خروجی ناقص'));
ok('امضاهای اختیاری سفارشی رندر می‌شوند', html.includes('class="sig"') && html.includes('>تهیه‌کننده<') && html.includes('>مدیر<'));
ok('سلول عددی جهت LTR دارد', html.includes('class="num" dir="ltr"') && html.includes('>۵۰۰<'));
ok('جمع/خلاصه در نمای چاپی هست', html.includes('class="summary"') && html.includes('خلاصهٔ &lt;گزارش&gt;'));
ok('جهت کاغذ برای ستون‌های کم portrait است', html.includes('@page { size: A4 portrait;'));

const manyCols: ReportExportColumn[] = Array.from({ length: 7 }, (_, i) => ({ key: `c${i}`, title: `ستون ${i}` }));
const wideHtml = buildReportPrintHtml({ columns: manyCols, rows: [{ c0: 1, c1: 2, c2: 3, c3: 4, c4: 5, c5: 6, c6: 7 }], meta: printMeta });
ok('جهت کاغذ برای ۷ ستون به بعد landscape است', wideHtml.includes('@page { size: A4 landscape;'));

const noSignMeta = buildReportExportMeta({
  title: 'گزارش بدون امضا', kind: 'k', generatedAt: '2026-12-17T12:00:00Z',
  rowCount: 0, signers: [],
});
const noSignHtml = buildReportPrintHtml({ columns, rows: [], meta: noSignMeta });
ok('بدون امضا هیچ خط امضایی رندر نمی‌شود', !noSignHtml.includes('class="sig"') && !noSignHtml.includes('class="signatures"'));
ok('واترمارک حتی بدون امضا هست', noSignHtml.includes('class="watermark"') && noSignHtml.includes(noSignMeta.watermarkText));
const hiddenSignHtml = buildReportPrintHtml({ columns, rows: [], meta: printMeta, includeSignatures: false });
ok('includeSignatures=false امضاها را پنهان می‌کند', !hiddenSignHtml.includes('class="sig"'));

// ─────────────────────────────────────────────────────────────────────
console.log('\n۷) ممیزی غیرحساس');

eq('اکشن ممیزی REPORT_EXPORT است', REPORT_EXPORT_ACTION, 'REPORT_EXPORT');
const audit = buildReportExportAuditDetails({
  universityId: 5,
  kind: 'active-term',
  format: 'xls',
  rowCount: 12,
  total: 15,
  truncated: true,
  version: '2.0',
  columnCount: 6,
  // @ts-expect-error ورودی‌های حساس اضافی نباید وارد جزئیات شوند
  nationalCode: '1234567890',
  studentCodes: '9912345',
  q: 'علی',
});
eq('جزئیات ممیزی دقیقاً فیلدهای غیرحساس را دارد', audit, {
  universityId: 5,
  kind: 'active-term',
  format: 'xls',
  rowCount: 12,
  total: 15,
  truncated: true,
  version: '2.0',
  columnCount: 6,
});
const auditJson = JSON.stringify(audit);
ok('هیچ فیلتر/مقدار شخصی در ممیزی نیست',
  !/nationalCode|studentCodes|فیلتر|1234567890|9912345/.test(auditJson));

// ─────────────────────────────────────────────────────────────────────
console.log('\n۸) گاردهای ایستای اکشن/مسیر/کلاینت/چاپ');

const actions = read('src/app/admin/reports/actions.ts');
const route = read('src/app/api/admin/reports/export/route.ts');
const client = read('src/app/admin/reports/ReportsClient.tsx');
const printComp = read('src/components/ui/ReportPrint.tsx');
const globals = read('src/app/globals.css');
const coreSrc = read('src/lib/report-export-core.ts');
const stripComments = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

ok('هسته هیچ وابستگی npm/سرور ندارد',
  !/from\s+['"](?!\.\/)/.test(coreSrc)
  && !/server-only|next\/|react|node:/.test(coreSrc));
ok('هسته از ماژول‌های خالص نسبی استفاده می‌کند',
  /from '\.\/csv-injection'/.test(coreSrc) && /from '\.\/calendar'/.test(coreSrc) && /from '\.\/report-format'/.test(coreSrc));

const exportFn = /export async function exportReport\([\s\S]*?\n\}(?=\r?\n|$)/.exec(actions)?.[0] ?? '';
ok('exportReport نقش و مجوز گزارش را چک می‌کند',
  /requireRole\(ROLES\)/.test(exportFn) && /assertReportPermission\(kind\)/.test(exportFn));
ok('exportReport گارد fail-closed دانشگاه واقعی دارد',
  /getCurrentUniversity\(\)/.test(exportFn) && /isRealUniversityId\(uni\?\.id\)/.test(exportFn));
ok('exportReport دانشگاه را از ورودی نمی‌گیرد و دامنه را تحمیل می‌کند',
  /universityId: uni\.id/.test(exportFn));
ok('exportReport فقط قالب‌های سفیدشده را می‌پذیرد',
  /isReportExportFormat\(formatRaw\)/.test(exportFn) && /REPORT_EXPORT_FORMATS/.test(exportFn));
ok('exportReport هر سه سازندهٔ خروجی را استفاده می‌کند',
  /buildReportCsv\(/.test(exportFn) && /buildSpreadsheetXml\(/.test(exportFn) && /buildReportPrintHtml\(/.test(exportFn));
ok('exportReport نام فایل ایمن و متادیتا می‌سازد',
  /safeExportFilename\(/.test(exportFn) && /buildReportExportMeta\(/.test(exportFn));
ok('exportReport ستون‌های درخواستی را با هسته انتخاب می‌کند',
  /selectReportColumns\(/.test(exportFn));

const auditFn = /async function auditReportExport\([\s\S]*?\n\}(?=\r?\n|$)/.exec(actions)?.[0] ?? '';
ok('هر خروجی از مسیر ممیزی REPORT_EXPORT ثبت می‌شود',
  /db\.transaction\(/.test(auditFn) && /appendAudit\(tx/.test(auditFn)
  && /action: REPORT_EXPORT_ACTION/.test(auditFn) && /entityType: 'report'/.test(auditFn));
ok('ممیزی از سازندهٔ جزئیات غیرحساس استفاده می‌کند',
  /buildReportExportAuditDetails\(/.test(auditFn) && /JSON\.stringify\(details\)/.test(auditFn));
ok('ممیزی هیچ فیلتر شخصی را وارد نمی‌کند',
  !/nationalCode|studentCodes|\bq\b|filters|studentName/.test(auditFn));
ok('exportReport قبل از برگرداندن خروجی ممیزی را await می‌کند',
  /await auditReportExport\(/.test(exportFn)
  && exportFn.lastIndexOf('await auditReportExport(') < exportFn.lastIndexOf('return {'));
ok('چاپ کامل هم ممیزی می‌شود',
  /fetchReportForPrint[\s\S]*?await auditReportExport\(/.test(actions)
  && /format: 'print'/.test(actions));

ok('مسیر API نقش‌های مجاز را الزام می‌کند',
  /requireRole\(ROLES\)/.test(route) && /'ADMIN'/.test(route) && /'FINANCE_EXPERT'/.test(route) && /'EDU_EXPERT'/.test(route));
ok('مسیر API دانشگاه فعال واقعی را الزام می‌کند',
  /getCurrentUniversity\(\)/.test(route) && /isRealUniversityId\(uni\.id\)/.test(route));
ok('مسیر API فرمت نامعتبر را رد می‌کند',
  /isReportExportFormat\(formatRaw\)/.test(route) && /فرمت خروجی نامعتبر است/.test(route));
ok('مسیر API نوع گزارش را با الگوی محدود می‌پذیرد',
  /\^\[a-z\]\[a-z0-9-\]\{1,60\}\$/.test(route));
ok('مسیر API پارامتر universityId را نادیده می‌گیرد',
  /key === 'universityId'/.test(route) && /filters\.universityId = universityId/.test(route)
  && /parseFilters\(url, uni\.id\)/.test(route));
ok('مسیر API کلیدهای ستون را با الگوی سفید می‌پذیرد',
  /columnsRaw/.test(route) && /columns = \[\.\.\.new Set\(keys\)\]/.test(route));
ok('مسیر API به اکشن exportReport متصل است',
  /import \{ exportReport \} from '@\/app\/admin\/reports\/actions'/.test(route)
  && /exportReport\(kind, filters, \{/.test(route));
ok('مسیر API هدرهای no-store و nosniff دارد',
  /'Cache-Control': 'no-store'/.test(route) && /'X-Content-Type-Options': 'nosniff'/.test(route));
ok('مسیر API نام فایل امن UTF-8 و disposition مناسب دارد',
  /filename\*=UTF-8''\$\{encodeURIComponent\(result\.filename\)\}/.test(route)
  && /format === 'print' \? 'inline' : 'attachment'/.test(route));
ok('مسیر API خطای خام را به کلاینت نمی‌دهد',
  /خطای داخلی سرور/.test(route) && !/jsonError\(msg/.test(route) && !/jsonError\(e\.message/.test(route));

const clientCode = stripComments(client);
ok('کلاینت خروجی را از سرور با نام/محتوای امن می‌گیرد',
  /exportReport\(/.test(clientCode) && /result\.filename/.test(clientCode) && /result\.content/.test(clientCode));
ok('کلاینت دکمهٔ CSV قدیمی و دکمهٔ XLS جدید را دارد',
  /onClick=\{doExport\}/.test(clientCode) && /runExport\('xls'\)/.test(clientCode));
ok('کلاینت ستون‌های انتخابی را به سرور می‌فرستد',
  /columns: selectedColumnKeys/.test(clientCode) && /hiddenEffective\.has\(c\.key\)/.test(clientCode));
ok('کلاینت چاپ صفحهٔ جاری را ممیزی می‌کند', /auditReportPrintExport\(/.test(clientCode));
ok('کلاینت همچنان فقط یک ReportPrint و بدون window.print است',
  (clientCode.match(/<ReportPrint/g) ?? []).length === 1 && !/window\.print\(\)/.test(clientCode));

const printCode = stripComments(printComp);
ok('کامپوننت چاپ متادیتای واحد/واترمارک/نسخه را دارد',
  /buildReportExportMeta/.test(printCode) && /rp-watermark/.test(printCode)
  && /meta\.watermarkText/.test(printCode) && /meta\.version/.test(printCode));
ok('امضاها در کامپوننت چاپ اختیاری‌اند', /showSignatures/.test(printCode) && /signLabels\.length > 0/.test(printCode));
ok('قرارداد چاپ (تاریخ بعد از تعداد ردیف) حفظ شده',
  /تعداد ردیف‌ها/.test(printCode) && /تاریخ تهیۀ گزارش/.test(printCode)
  && printCode.indexOf('تعداد ردیف‌ها') < printCode.indexOf('تاریخ تهیۀ گزارش'));
ok('استایل واترمارک چاپی در CSS هست', /#report-print-root \.rp-watermark \{/.test(globals));

console.log(`\nنتیجه: ${pass} ✓ / ${fail} ✗`);
if (fail > 0) process.exit(1);
