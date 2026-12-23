/**
 * قالب ورد (mail merge) برای «قالب اسناد».
 *
 * چرا Word: کارمندان آموزش با Word راحت‌ترند. مدیر فایل .docx را با فیلدهای
 * `{{fullName}}` یا فیلد ادغام Word «نام» می‌سازد و آپلود می‌کند؛ سامانه همان
 * فایل را با دادهٔ واقعی پر می‌کند.
 *
 * QR: با تگ `{{%qr}}` هر جای سند (بالا/پایین/کنار امضا) جابه‌جا می‌شود؛ موتور
 * تصویر، PNG تولیدشده از «نشانی تنظیم‌شده» را همان‌جا می‌نشاند. `{{qrUrl}}`
 * نسخهٔ متنی نشانی است.
 *
 * ⚠ سینتکس: ماژول تصویر تگ را از **درون** جداکنندهٔ `{{ }}` می‌خواند و
 * فقط وقتی می‌کشد که مقدارش در داده truthy باشد؛ پس `{{%qr}}` درست است و
 * `{%qr}` (که پیش‌تر در راهنما نوشته شده بود) هرگز رندر نمی‌شد.
 *
 * محدودیت: اگر Word یک فیلد را بین چند run بشکند، تبدیل گیلومه اثر نمی‌کند؛
 * از `{{fullName}}` استفاده شود (docxtemplater تگ‌های شکسته را می‌فهمد).
 */
import PizZip from 'pizzip';
import Docxtemplater from 'docxtemplater';
import ImageModule from 'docxtemplater-image-module-free';
import { AlignmentType, Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import { DOC_KIND_BY_CODE, type DocKindCode } from '@/lib/doc-template';

/** نام‌های مستعار فیلدهای Word (فارسی و انگلیسی). */
export const DOCX_FIELD_ALIASES: readonly { key: string; aliases: readonly string[] }[] = [
  { key: 'universityName', aliases: ['نام دانشگاه', 'دانشگاه', 'universityname'] },
  { key: 'docTitle', aliases: ['عنوان مدرک', 'عنوان سند', 'doctitle'] },
  { key: 'fullName', aliases: ['نام و نام خانوادگی', 'نام کامل', 'نام', 'fullname', 'name'] },
  { key: 'nationalCodeMasked', aliases: ['کد ملی', 'nationalcodemasked', 'nationalcode'] },
  { key: 'studentCode', aliases: ['شماره دانشجویی', 'شماره دانشجو', 'studentcode'] },
  { key: 'major', aliases: ['رشته تحصیلی', 'رشته', 'major'] },
  { key: 'degree', aliases: ['مقطع تحصیلی', 'مقطع', 'degree'] },
  { key: 'gpa', aliases: ['معدل کل', 'معدل', 'gpa'] },
  { key: 'passedUnits', aliases: ['واحد گذرانده', 'واحدهای گذرانده', 'passedunits'] },
  { key: 'entryYear', aliases: ['سال ورود', 'ورودی', 'entryyear'] },
  { key: 'termTitle', aliases: ['نیمسال جاری', 'نیمسال', 'ترم', 'termtitle'] },
  { key: 'statusTitle', aliases: ['وضعیت تحصیلی', 'وضعیت', 'statustitle'] },
  { key: 'certificateNumber', aliases: ['شماره گواهی', 'شماره گواهینامه', 'certificatenumber'] },
  { key: 'serialNo', aliases: ['شماره سریال', 'سریال مدرک', 'سریال', 'serialno'] },
  { key: 'verifyCode', aliases: ['کد استعلام', 'کد رهگیری', 'verifycode'] },
  { key: 'ministryCode', aliases: ['کد صحت وزارت علوم', 'کد صحت', 'ministrycode'] },
  { key: 'issuedAtJalali', aliases: ['تاریخ صدور', 'issuedatjalali'] },
  { key: 'verifyUrl', aliases: ['نشانی استعلام', 'verifyurl'] },
  { key: 'qrUrl', aliases: ['نشانی QR', 'qurl', 'qrurl'] },
  { key: 'signer1', aliases: ['امضاکننده ۱', 'امضا ۱', 'signer1'] },
  { key: 'signer2', aliases: ['امضاکننده ۲', 'امضا ۲', 'signer2'] },
  { key: 'signer3', aliases: ['امضاکننده ۳', 'امضا ۳', 'signer3'] },
  { key: 'todayJalali', aliases: ['تاریخ امروز', 'todayjalali'] },
] as const;

export function normalizeFieldName(raw: string): string {
  return String(raw ?? '')
    .replace(/[\s\u200c\u200e\u200f_\-.]+/g, '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[«»"]/g, '')
    .toLowerCase();
}

const ALIAS_MAP: Map<string, string> = (() => {
  const m = new Map<string, string>();
  for (const { key, aliases } of DOCX_FIELD_ALIASES) {
    m.set(normalizeFieldName(key), key);
    for (const a of aliases) m.set(normalizeFieldName(a), key);
  }
  return m;
})();

export function resolveMergeField(raw: string): string | null {
  const n = normalizeFieldName(raw);
  if (!n) return null;
  return ALIAS_MAP.get(n) ?? null;
}

const tagRun = (key: string) => `<w:r><w:t xml:space="preserve">{{${key}}}</w:t></w:r>`;

function resolveInstr(instr: string): string | null {
  const m = /MERGEFIELD\s+"?([^"\\\s]+)"?/i.exec(instr);
  return m ? resolveMergeField(m[1]) : null;
}

/** تبدیل فیلدهای ادغام Word به تگ در XML سند؛ فیلد ناشناخته دست‌نخورده می‌ماند. */
export function replaceMergeFieldsWithTags(xml: string): string {
  let out = String(xml ?? '');
  out = out.replace(/<w:fldSimple\b[^>]*w:instr="([^"]*)"[^>]*>[\s\S]*?<\/w:fldSimple>/g, (whole, instr: string) => {
    const key = resolveInstr(instr);
    return key ? tagRun(key) : whole;
  });
  out = out.replace(/«([^«»]{1,60})»/g, (whole, label: string) => {
    const key = resolveMergeField(label);
    return key ? `{{${key}}}` : whole;
  });
  out = out.replace(/\{\{\s*([^{}]{1,60}?)\s*\}\}/g, (whole, label: string) => {
    const key = resolveMergeField(label);
    return key ? `{{${key}}}` : whole;
  });
  return out;
}

const DOCX_PART_RE = /^word\/(document|header\d*|footer\d*)\.xml$/;

export function scanDocxPlaceholders(buffer: Buffer): string[] {
  const zip = new PizZip(buffer);
  const keys = new Set<string>();
  for (const name of Object.keys(zip.files)) {
    if (!DOCX_PART_RE.test(name)) continue;
    const entry = zip.file(name);
    if (!entry || entry.dir) continue;
    const xml = replaceMergeFieldsWithTags(entry.asText());
    for (const m of xml.matchAll(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g)) keys.add(m[1]);
    for (const m of xml.matchAll(/\{%\s*([A-Za-z0-9_]+)\s*\}/g)) keys.add(m[1]);
  }
  return Array.from(keys).sort();
}

function escapeXml(value: unknown): string {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** حذف تگ‌های تصویری وقتی PNG نداریم (به‌جای شکستن رندر). */
function stripImageTags(buffer: Buffer): Buffer {
  const zip = new PizZip(buffer);
  for (const name of Object.keys(zip.files)) {
    if (!DOCX_PART_RE.test(name)) continue;
    const entry = zip.file(name);
    if (!entry || entry.dir) continue;
    zip.file(
      name,
      entry
        .asText()
        // سینتکس درست: {{%qr}} — و شکل قدیمیِ {%qr} هم برای قالب‌های موجود پاک می‌شود
        .replace(/\{\{%\s*[A-Za-z0-9_]+\s*\}\}/g, '')
        .replace(/\{%\s*[A-Za-z0-9_]+\s*\}/g, ''),
    );
  }
  return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' }) as Buffer;
}

/**
 * پرکردن قالب ورد.
 * @param qrPng اگر داده شود، `{{%qr}}` با تصویر QR جایگزین می‌شود؛ وگرنه تگ حذف می‌شود.
 */
export function renderDocxTemplate(
  buffer: Buffer,
  vars: Record<string, string>,
  opts: { qrPng?: Buffer } = {},
): Buffer {
  let zip: PizZip;
  try {
    zip = new PizZip(buffer);
  } catch {
    throw new Error('فایل ورد قالب باز نشد — مطمئن شوید فایل .docx سالم است (نه .doc).');
  }

  for (const name of Object.keys(zip.files)) {
    if (!DOCX_PART_RE.test(name)) continue;
    const entry = zip.file(name);
    if (!entry || entry.dir) continue;
    zip.file(name, replaceMergeFieldsWithTags(entry.asText()));
  }

  const modules = [];
  if (opts.qrPng) {
    modules.push(new ImageModule({
      centered: false,
      fileType: 'docx',
      getImage: () => opts.qrPng as Buffer,
      getSize: () => [80, 80],
    }));
  }

  let doc: Docxtemplater;
  try {
    doc = new Docxtemplater(zip, {
      delimiters: { start: '{{', end: '}}' },
      paragraphLoop: true,
      linebreaks: true,
      nullGetter: () => '',
      modules,
    });
  } catch (e) {
    throw new Error(`ساختار قالب ورد معتبر نیست: ${e instanceof Error ? e.message : 'خطای نامشخص'}`);
  }

  const safe: Record<string, string> = {};
  for (const [k, v] of Object.entries(vars)) safe[k] = escapeXml(v);
  // ماژول تصویر فقط وقتی تگ `{{%qr}}` را می‌کشد که مقدارش در داده truthy باشد؛
  // پیش‌تر این کلید هرگز پاس نمی‌شد و QR در سند چاپ نمی‌شد (تگ خام می‌ماند).
  if (opts.qrPng) safe.qr = '1';

  try {
    doc.render(safe);
  } catch (e) {
    throw new Error(`پرکردن قالب ورد ناموفق بود: ${e instanceof Error ? e.message : 'خطای نامشخص'}`);
  }

  const out = doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' }) as Buffer;
  return opts.qrPng ? out : stripImageTags(out);
}

/** فایل نمونهٔ ورد برای شروع کار کارمند (راهنما + فیلدهای اصلی). */
export async function buildSampleDocx(kind: DocKindCode = 'GRAD_DIPLOMA'): Promise<Buffer> {
  const meta = DOC_KIND_BY_CODE[kind];
  const isStudent = meta?.dataSource === 'STUDENT';
  const doc = new Document({
    sections: [{
      children: [
        new Paragraph({
          heading: HeadingLevel.HEADING_1,
          alignment: AlignmentType.CENTER,
          children: [new TextRun({ text: `قالب سند: ${meta?.title ?? 'سند رسمی'}`, bold: true })],
        }),
        new Paragraph({
          alignment: AlignmentType.CENTER,
          children: [new TextRun({ text: 'این فایل نمونه است؛ متن، چیدمان و محل QR را در Word آزادانه تغییر دهید.', size: 20 })],
        }),
        new Paragraph({ children: [new TextRun({ text: ' ' })] }),
        new Paragraph({
          children: [
            new TextRun({ text: 'فیلدها: ', bold: true }),
            new TextRun({ text: 'به‌صورت {{نام فیلد}} بنویسید یا Insert → Field → MergeField با همان نام. ' }),
            new TextRun({ text: 'QR: ', bold: true }),
            new TextRun({ text: 'تگ {{%qr}} را هرجا بگذارید، تصویر QR همان‌جا چاپ می‌شود. ' }),
            new TextRun({ text: 'نسخهٔ متنی نشانی: {{qrUrl}}' }),
          ],
        }),
        new Paragraph({ children: [new TextRun({ text: ' ' })] }),
        new Paragraph({
          children: [
            new TextRun({ text: 'بدین‌وسیله گواهی می‌شود ', size: 24 }),
            new TextRun({ text: '{{fullName}}', bold: true, size: 24 }),
            new TextRun({ text: ' با شمارهٔ دانشجویی ', size: 24 }),
            new TextRun({ text: '{{studentCode}}', bold: true, size: 24 }),
            new TextRun({ text: ' در رشتهٔ ', size: 24 }),
            new TextRun({ text: '{{major}}', bold: true, size: 24 }),
            new TextRun({ text: ' مقطع ', size: 24 }),
            new TextRun({ text: '{{degree}}', bold: true, size: 24 }),
            new TextRun({ text: isStudent ? ' در نیمسال ' : ' با معدل ', size: 24 }),
            new TextRun({ text: isStudent ? '{{termTitle}}' : '{{gpa}}', bold: true, size: 24 }),
            new TextRun({ text: isStudent ? ' مشغول به تحصیل است.' : ' دورهٔ تحصیلی را به پایان رسانده است.', size: 24 }),
          ],
        }),
        new Paragraph({ children: [new TextRun({ text: ' ' })] }),
        new Paragraph({
          children: [
            new TextRun({ text: isStudent ? 'شمارهٔ گواهی: ' : 'سریال: ', bold: true }),
            new TextRun({ text: isStudent ? '{{certificateNumber}}' : '{{serialNo}}', bold: true }),
            new TextRun({ text: '    تاریخ: ', bold: true }),
            new TextRun({ text: '{{issuedAtJalali}}', bold: true }),
          ],
        }),
        new Paragraph({ children: [new TextRun({ text: ' ' })] }),
        new Paragraph({
          children: [
            new TextRun({ text: '{{%qr}}', bold: true }),
            new TextRun({ text: '            ' }),
            new TextRun({ text: '{{signer1}}', bold: true }),
            new TextRun({ text: '      ' }),
            new TextRun({ text: '{{signer2}}', bold: true }),
            new TextRun({ text: '      ' }),
            new TextRun({ text: '{{signer3}}', bold: true }),
          ],
        }),
        new Paragraph({
          children: [new TextRun({ text: 'فهرست کامل فیلدها در صفحهٔ «قالب اسناد» سامانه آمده است.', italics: true, size: 18 })],
        }),
      ],
    }],
  });
  return Packer.toBuffer(doc);
}
