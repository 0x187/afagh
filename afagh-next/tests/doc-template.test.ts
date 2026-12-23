import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * نگهبان «قالب اسناد» سراسری:
 *  ۱) رندرر HTML (escape/placeholder خام/ناشناخته) و جابه‌جایی QR
 *  ۲) رجیستری انواع سند + قالب‌های پیش‌فرض + منبع QR
 *  ۳) موتور ورد (mail merge): نگاشت نام فیلد، تبدیل فیلد Word، نمونه‌سازی، رندر
 *  ۴) گاردهای سطح-سورس: جدول/مهاجرت/ژورنال/گارد نقش/اتصال صدور و چاپ
 */
async function main(): Promise<void> {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const read = (p: string) => fs.readFileSync(path.join(here, '..', p), 'utf8');
  let okCount = 0;
  const ok = (cond: unknown, msg: string) => { assert.ok(cond, msg); okCount += 1; };
  const eq = (a: unknown, b: unknown, msg: string) => { assert.deepEqual(a, b, msg); okCount += 1; };

  console.log('\n— ۱) رندرر قالب —');
  const tplPath = path.join(here, '..', 'src/lib/doc-template.ts');
  const tpl = (await import(pathToFileURL(tplPath).href)) as typeof import('../src/lib/doc-template');
  const {
    renderDocTemplate, escapeHtml, missingPlaceholders, sampleDocVars, DOC_KINDS,
    DOC_KIND_BY_CODE, DEFAULT_DOC_TEMPLATES, placeholdersFor, degreeTypeToKind, isDocKind,
    DOC_PLACEHOLDER_GROUPS, groupedPlaceholders, placeholderToken,
  } = tpl;

  eq(renderDocTemplate('سلام {{fullName}}', { fullName: 'علی رضایی' }), 'سلام علی رضایی', 'placeholder ساده جای‌گذاری می‌شود');
  eq(renderDocTemplate('{{fullName}}', { fullName: '<b>علی</b>' }), '&lt;b&gt;علی&lt;/b&gt;', 'مقدار پیش‌فرض escape می‌شود');
  eq(renderDocTemplate('{{qr}}', { qr: '<svg></svg>' }, { rawKeys: ['qr'] }), '<svg></svg>', 'کلید خام (QR) بدون escape تزریق می‌شود');
  eq(renderDocTemplate('{{unknownKey}}', { fullName: 'x' }), '{{unknownKey}}', 'placeholder ناشناخته دست‌نخورده می‌ماند');
  eq(renderDocTemplate('{{fullName}}', { fullName: null }), '', 'مقدار null به خالی تبدیل می‌شود');
  eq(escapeHtml(`a&b<c>"d"'e`), 'a&amp;b&lt;c&gt;&quot;d&quot;&#39;e', 'escapeHtml همهٔ کاراکترهای حساس را می‌پوشاند');
  eq(missingPlaceholders('{{fullName}} {{nope}}', { fullName: 'x' }), ['nope'], 'placeholder ناشناخته گزارش می‌شود');

  // جابه‌جایی QR: همان تگ در بالا و پایین قالب، هر دو رندر می‌شوند
  const qrTop = renderDocTemplate('{{qr}}<p>{{fullName}}</p>', sampleDocVars('GRAD_DIPLOMA'));
  const qrBottom = renderDocTemplate('<p>{{fullName}}</p>{{qr}}', sampleDocVars('GRAD_DIPLOMA'));
  ok(qrTop.indexOf('QR') < qrTop.indexOf('نام و نام خانوادگی نمونه'), 'QR در ابتدای قالب، ابتدا چاپ می‌شود');
  ok(qrBottom.indexOf('QR') > qrBottom.indexOf('نام و نام خانوادگی نمونه'), 'QR در انتهای قالب، انتها چاپ می‌شود');

  console.log('\n— ۲) رجیستری انواع سند —');
  eq(DOC_KINDS.length, 4, 'چهار نوع سند تعریف شده است');
  ok(DOC_KINDS.some((k) => k.code === 'ENROLLMENT_CERT'), 'گواهی اشتغال به تحصیل در رجیستری هست');
  eq(degreeTypeToKind('TEMPORARY'), 'GRAD_TEMP', 'نوع مدرک موقت به GRAD_TEMP نگاشت می‌شود');
  eq(degreeTypeToKind('PERMANENT'), 'GRAD_DIPLOMA', 'دانشنامه به GRAD_DIPLOMA نگاشت می‌شود');
  eq(degreeTypeToKind('TRANSCRIPT'), 'GRAD_TRANSCRIPT', 'ریزنمرات به GRAD_TRANSCRIPT نگاشت می‌شود');
  ok(isDocKind('ENROLLMENT_CERT') && !isDocKind('SOMETHING'), 'اعتبارسنجی نوع سند درست است');

  ok(DOC_KIND_BY_CODE.ENROLLMENT_CERT.defaultQrTemplate.includes('certificateNumber'), 'منبع QR گواهی اشتغال، شمارهٔ گواهی است');
  ok(DOC_KIND_BY_CODE.GRAD_DIPLOMA.defaultQrTemplate.includes('verifyCode'), 'منبع QR دانشنامه، کد استعلام است');

  for (const k of DOC_KINDS) {
    const sample = sampleDocVars(k.code);
    const tplText = DEFAULT_DOC_TEMPLATES[k.code];
    const missing = missingPlaceholders(tplText, sample);
    eq(missing, [], `قالب پیش‌فرض ${k.code} placeholder ناشناخته ندارد (${missing.join('، ') || '—'})`);
    ok(tplText.includes('{{qr}}'), `قالب پیش‌فرض ${k.code} جای QR دارد (جابه‌جاشدنی)`);
    const html = renderDocTemplate(tplText, sample);
    ok(!/\{\{[A-Za-z0-9_]+\}\}/.test(html), `خروجی ${k.code} بدون placeholder باقی‌مانده است`);
    ok(html.includes(sample.fullName), `خروجی ${k.code} نام را نشان می‌دهد`);
  }
  ok(DEFAULT_DOC_TEMPLATES.ENROLLMENT_CERT.includes('{{termTitle}}'), 'قالب گواهی اشتغال، نیمسال را دارد');
  ok(DEFAULT_DOC_TEMPLATES.ENROLLMENT_CERT.includes('{{certificateNumber}}'), 'قالب گواهی اشتغال، شمارهٔ گواهی را دارد');
  ok(DEFAULT_DOC_TEMPLATES.GRAD_DIPLOMA.includes('ministryCode'), 'قالب دانشنامه کد صحت وزارت را دارد');
  ok(placeholdersFor('STUDENT').some((p) => p.key === 'termTitle'), 'placeholder های دانشجویی شامل نیمسال است');
  ok(!placeholdersFor('DEGREE').some((p) => p.key === 'termTitle'), 'placeholder های مدرک، فیلد دانشجویی ندارند');
  ok(DOC_PLACEHOLDER_GROUPS.length >= 5, 'کتابخانهٔ فیلدها چند دسته دارد');
  const studentGroups = groupedPlaceholders('STUDENT');
  const degreeGroups = groupedPlaceholders('DEGREE');
  ok(studentGroups.some((g) => g.group === 'اطلاعات تحصیلی' && g.items.some((p) => p.key === 'termTitle')),
    'دستهٔ تحصیلی، فیلد نیمسال دانشجو را دارد');
  ok(degreeGroups.some((g) => g.group === 'شماره و استعلام' && g.items.some((p) => p.key === 'ministryCode')),
    'دستهٔ استعلام، فیلد وزارت علوم مدرک را دارد');
  ok(!studentGroups.some((g) => g.items.some((p) => p.key === 'ministryCode')),
    'فیلد مخصوص مدرک در سند دانشجویی پیشنهاد نمیشود');
  eq(placeholderToken('qr', 'HTML'), '{{qr}}', 'تگ QR در HTML {{qr}} است');
  eq(placeholderToken('qr', 'DOCX'), '{%qr}', 'تگ QR در Word {%qr} است');
  eq(placeholderToken('fullName', 'DOCX'), '{{fullName}}', 'فیلد معمولی در Word همان تگ {{...}} است');

  console.log('\n— ۳) موتور ورد (mail merge) —');
  const docxPath = path.join(here, '..', 'src/lib/doc-docx.ts');
  const docx = (await import(pathToFileURL(docxPath).href)) as typeof import('../src/lib/doc-docx');

  eq(docx.resolveMergeField('نام'), 'fullName', 'فیلد فارسی «نام» به fullName نگاشت می‌شود');
  eq(docx.resolveMergeField('رشته تحصیلی'), 'major', 'فیلد «رشته تحصیلی» به major نگاشت می‌شود');
  eq(docx.resolveMergeField('FullName'), 'fullName', 'نام انگلیسی بدون حساسیت به بزرگی حروف');
  eq(docx.resolveMergeField('نیمسال جاری'), 'termTitle', 'فیلد «نیمسال جاری» پشتیبانی می‌شود');
  eq(docx.resolveMergeField('شماره گواهی'), 'certificateNumber', 'فیلد «شماره گواهی» پشتیبانی می‌شود');
  eq(docx.resolveMergeField('چیزناشناخته'), null, 'فیلد ناشناخته null برمی‌گرداند');

  eq(docx.replaceMergeFieldsWithTags('<w:t>«نام»</w:t>'), '<w:t>{{fullName}}</w:t>', 'متن نمایشی فیلد Word به تگ تبدیل می‌شود');
  const fldSimple = '<w:fldSimple w:instr=" MERGEFIELD StudentCode \\* MERGEFORMAT "><w:r><w:t>«StudentCode»</w:t></w:r></w:fldSimple>';
  const converted = docx.replaceMergeFieldsWithTags(fldSimple);
  ok(converted.includes('{{studentCode}}') && !converted.includes('fldSimple'), 'فیلد سادهٔ Word به تگ تبدیل و عنصر حذف می‌شود');
  eq(docx.replaceMergeFieldsWithTags('{{نام}}'), '{{fullName}}', 'تگ فارسی به کلید استاندارد تبدیل می‌شود');

  const sampleDocx = await docx.buildSampleDocx('ENROLLMENT_CERT');
  eq([sampleDocx[0], sampleDocx[1]], [0x50, 0x4b], 'نمونهٔ ورد بستهٔ zip معتبر است');
  const sampleFields = docx.scanDocxPlaceholders(sampleDocx);
  ok(sampleFields.includes('fullName') && sampleFields.includes('termTitle') && sampleFields.includes('qr'), 'فیلدها و تگ QR در نمونه شناسایی می‌شوند');

  const sampleVars = sampleDocVars('ENROLLMENT_CERT');
  const filled = docx.renderDocxTemplate(sampleDocx, sampleVars);
  eq([filled[0], filled[1]], [0x50, 0x4b], 'خروجی پرشده هم docx است');
  eq(docx.scanDocxPlaceholders(filled), [], 'در خروجی پرشده تگ باقی نمی‌ماند');
  const filled2 = docx.renderDocxTemplate(sampleDocx, { ...sampleVars, fullName: 'نام دیگر' });
  ok(!filled.equals(filled2), 'تغییر مقدار، خروجی را تغییر می‌دهد');

  // QR تصویری: PNG کوچک بسازیم و ببینیم رندر با تصویر هم سالم است
  const QRCode = (await import('qrcode')).default;
  const png = await QRCode.toBuffer('https://example.ac.ir/verify/1', { type: 'png', width: 120 });
  const withQr = docx.renderDocxTemplate(sampleDocx, sampleVars, { qrPng: png });
  eq([withQr[0], withQr[1]], [0x50, 0x4b], 'خروجی با QR تصویری هم docx معتبر است');
  ok(withQr.length > filled.length, 'تصویر QR حجم سند را افزایش می‌دهد (درج شده است)');

  console.log('\n— ۴) گاردهای سطح-سورس —');
  const schema = read('src/db/schema.ts');
  ok(/doc_template_defs = pgTable\('doc_template_defs'/.test(schema), 'جدول doc_template_defs در schema هست');
  ok(/qrSource: varchar\('qrSource'/.test(schema) && /qrUrlTemplate/.test(schema), 'منبع QR در schema تعریف شده است');
  ok(/uq_doc_template_defs_uni_code/.test(schema), 'یکتایی (دانشگاه، نوع سند) تعریف شده است');

  const migration = read('drizzle/0151_doc_template_defs.sql');
  ok(/CREATE TABLE IF NOT EXISTS "doc_template_defs"/.test(migration), 'مهاجرت 0151 جدول را می‌سازد');
  ok(/"qrSource"/.test(migration) && /"templateDocx"/.test(migration), 'مهاجرت، منبع QR و فایل ورد را دارد');
  const journal = read('drizzle/meta/_journal.json');
  ok(/"tag": "0151_doc_template_defs"/.test(journal), 'مهاجرت 0151 در ژورنال ثبت شده است');

  const actions = read('src/app/admin/documents/templates/actions.ts');
  ok(/'use server'/.test(actions) && /requireRole\(\['ADMIN', 'GRADUATEAFFAIRS'\]\)/.test(actions), 'اکشن‌های قالب گارد نقش دارند');

  const tplPage = read('src/app/admin/documents/templates/page.tsx');
  ok(/requireRole\(\['ADMIN', 'GRADUATEAFFAIRS'\]\)/.test(tplPage), 'صفحهٔ قالب اسناد گارد نقش دارد');

  const client = read('src/app/admin/documents/templates/DocTemplatesClient.tsx');
  ok(/qrSource/.test(client) && /qrUrlTemplate/.test(client), 'فرم، منبع QR و الگوی نشانی را دارد');
  ok(/\{%qr\}/.test(client), 'راهنمای جابه‌جایی QR در Word ارائه می‌شود');

  ok(/DOC_PLACEHOLDER_GROUPS/.test(client) && /groupedPlaceholders/.test(client),
    'صفحهٔ قالب، کتابخانهٔ فیلدهای دستهبندیاشته است');
  ok(/insertField/.test(client) && /placeholderToken\(p\.key, kind\)/.test(client),
    'کلیک فیلد در HTML درج و در Word کپی میشود');
  ok(/fieldQuery/.test(client), 'جستجوی فیلد در کتابخانه هست');

  const api = read('src/app/api/admin/doc-template/route.ts');
  ok(/requireRole\(ALLOWED\)/.test(api) && /'ADMIN', 'GRADUATEAFFAIRS'/.test(api), 'مسیر بارگذاری گارد نقش دارد');
  ok(/MAX_DOCX/.test(api) && /0x50/.test(api) && /scanDocxPlaceholders/.test(api), 'سقف حجم، امضای zip و استخراج فیلدها هست');

  const docxRoute = read('src/app/admin/graduation/degree-print/[id]/docx/route.ts');
  ok(/qrPngBuffer/.test(docxRoute) && /renderDocxTemplate/.test(docxRoute), 'خروجی ورد مدرک، QR تصویری را درج می‌کند');
  ok(/loadIssuedDegree/.test(docxRoute), 'گارد تعلق مدرک به دانشگاه فعال دارد');

  const studentPrint = read('src/app/admin/documents/print/[kind]/page.tsx');
  ok(/requireRole\(\['ADMIN', 'GRADUATEAFFAIRS'\]\)/.test(studentPrint), 'صفحهٔ چاپ سند دانشجویی گارد نقش دارد');
  ok(/buildDocVars/.test(studentPrint), 'صفحهٔ چاپ از لایهٔ دادهٔ مشترک استفاده می‌کند');

  const engine = read('src/lib/graduation-engine.ts');
  ok(/effectiveDocTemplate\(degreeTypeToKind/.test(engine), 'الزام کد صحت از «قالب اسناد» خوانده می‌شود');

  const modules = read('src/lib/admin-modules.tsx');
  ok(/href: '\/admin\/documents\/templates'/.test(modules), 'مدخل منوی ادمین برای «قالب اسناد» ثبت شده است');
  const navIdx = modules.indexOf("href: '/admin/documents/templates'");
  const navBlock = modules.slice(Math.max(0, navIdx - 80), navIdx + 500);
  ok(/inNav: true/.test(navBlock) && /inGrid: true/.test(navBlock), 'مدخل در منو و شبکهٔ ابزارهای ادمین دیده می‌شود');
  ok(/GRADUATEAFFAIRS/.test(navBlock), 'نقش کارشناس فارغ‌التحصیلی هم دسترسی دارد');
  ok(/documents\/print\/ENROLLMENT_CERT/.test(client), 'لینک «چاپ گواهی اشتغال به تحصیل» در صفحهٔ قالب اسناد هست');

  const grad = read('src/app/admin/graduation/GraduationClient.tsx');
  ok(/\/admin\/documents\/templates/.test(grad), 'میز فارغ‌التحصیلی به صفحهٔ قالب اسناد لینک دارد');
  ok(/\/admin\/graduation\/degree-print\/\$\{g\.id\}/.test(grad), 'هر مدرک صادرشده دکمهٔ چاپ سند دارد');

  console.log(`\n✓ doc-template guard — ${okCount} ادعا`);
}

main().catch((e) => { console.error(e); process.exit(1); });
