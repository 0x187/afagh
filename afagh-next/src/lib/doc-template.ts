/**
 * «قالب اسناد» — رندرر سراسری سند برای انواع مختلف (نه فقط مدرک پایانی).
 *
 * چرا سراسری: هر سند رسمی (گواهی اشتغال به تحصیل، گواهی موقت، دانشنامه،
 * ریزنمرات) می‌تواند قالب مستقل خودش را داشته باشد و مدیر بتواند قالب جدید
 * طراحی/آپلود کند، بدون تغییر کد.
 *
 * سه سازوکار:
 *  • قالب HTML با placeholder (`{{fullName}}`).
 *  • قالب ورد (mail merge) با `{{field}}` یا فیلد ادغام Word «نام».
 *  • QR: محلش با `{{qr}}` (HTML) یا `{%qr}` (Word) تعیین می‌شود — یعنی
 *    جابه‌جایی‌اش کاملاً در دست طراح قالب است؛ منبعش از تنظیم هر قالب می‌آید
 *    (`qrSource`: AUTO | CUSTOM | NONE).
 *
 * این ماژول بدون `server-only` است تا پیش‌نمایش کلاینت و رندر سرور یک خروجی
 * بدهند؛ ساخت دادهٔ واقعی و QR در `doc-template-server.ts` است.
 */

export type DocKindCode = 'ENROLLMENT_CERT' | 'GRAD_TEMP' | 'GRAD_DIPLOMA' | 'GRAD_TRANSCRIPT';

export type DocKindMeta = {
  code: DocKindCode;
  title: string;
  group: 'آموزشی' | 'فارغ‌التحصیلی';
  /** منبع دادهٔ سند */
  dataSource: 'STUDENT' | 'DEGREE';
  hint: string;
  /** منبع پیش‌فرض QR (قابل تغییر در تعریف) */
  defaultQrSource: QrSource;
  /** الگوی پیش‌فرض نشانی QR — با placeholder ها */
  defaultQrTemplate: string;
};

export type QrSource = 'AUTO' | 'CUSTOM' | 'NONE';

export const DOC_KINDS: readonly DocKindMeta[] = [
  {
    code: 'ENROLLMENT_CERT', title: 'گواهی اشتغال به تحصیل', group: 'آموزشی', dataSource: 'STUDENT',
    hint: 'برای ارائه به مراجع (بانک، نظام وظیفه، …) — داده از پروندهٔ دانشجو و نیمسال جاری.',
    defaultQrSource: 'AUTO',
    defaultQrTemplate: '/verify-certificate/{{certificateNumber}}',
  },
  {
    code: 'GRAD_TEMP', title: 'گواهینامهٔ موقت پایان تحصیلات', group: 'فارغ‌التحصیلی', dataSource: 'DEGREE',
    hint: 'پس از تسویه و تأیید پرونده؛ جایگزین دانشنامه نیست.',
    defaultQrSource: 'AUTO',
    defaultQrTemplate: '/verify-degree/{{verifyCode}}',
  },
  {
    code: 'GRAD_DIPLOMA', title: 'دانشنامهٔ رسمی', group: 'فارغ‌التحصیلی', dataSource: 'DEGREE',
    hint: 'سند نهایی فارغ‌التحصیلی؛ نیازمند کد صحت وزارت علوم.',
    defaultQrSource: 'AUTO',
    defaultQrTemplate: '/verify-degree/{{verifyCode}}',
  },
  {
    code: 'GRAD_TRANSCRIPT', title: 'ریزنمرات رسمی', group: 'فارغ‌التحصیلی', dataSource: 'DEGREE',
    hint: 'خلاصهٔ سوابق تحصیلی برای ارائه به مراجع.',
    defaultQrSource: 'AUTO',
    defaultQrTemplate: '/verify-degree/{{verifyCode}}',
  },
] as const;

export const DOC_KIND_BY_CODE: Record<DocKindCode, DocKindMeta> = DOC_KINDS.reduce((acc, k) => {
  acc[k.code] = k;
  return acc;
}, {} as Record<DocKindCode, DocKindMeta>);

/** نگاشت نوع مدرکِ issued_degrees به نوع سند قالب. */
export function degreeTypeToKind(t: string): DocKindCode {
  if (t === 'TEMPORARY') return 'GRAD_TEMP';
  if (t === 'TRANSCRIPT') return 'GRAD_TRANSCRIPT';
  return 'GRAD_DIPLOMA';
}

export function isDocKind(v: unknown): v is DocKindCode {
  return typeof v === 'string' && DOC_KINDS.some((k) => k.code === v);
}

export type DocTemplateRow = {
  id: number;
  code: string;
  title: string;
  templateKind: 'HTML' | 'DOCX';
  hasDocx: boolean;
  docxFileName: string | null;
  docxSize: number | null;
  docxUpdatedAt: string | null;
  templateHtml: string;
  orientation: 'portrait' | 'landscape';
  paperSize: string;
  requiresMinistryCode: boolean;
  qrSource: QrSource;
  qrUrlTemplate: string | null;
  isActive: boolean;
  sortOrder: number;
  universityId: number | null;
  updatedAt: string | null;
};

export type DocTemplateView = {
  kind: DocKindCode;
  label: string;
  hint: string;
  dataSource: 'STUDENT' | 'DEGREE';
  def: DocTemplateRow | null;
  effectiveTemplate: string;
  effectiveKind: 'HTML' | 'DOCX';
  hasDocx: boolean;
  effectiveOrientation: 'portrait' | 'landscape';
  requiresMinistryCode: boolean;
  qrSource: QrSource;
  qrUrlTemplate: string;
  isDefault: boolean;
};

/** دستهبندی فیلد‌ها برای «کتابخانهٔ فیلد» در صفحهٔ طراحی قالب. */
export const DOC_PLACEHOLDER_GROUPS = [
  'عمومی و سربرگ',
  'هویت و ارتباط',
  'اطلاعات تحصیلی',
  'شماره و استعلام',
  'QR و نشانی',
  'تاریخ و امضا',
] as const;

export type DocPlaceholderGroup = (typeof DOC_PLACEHOLDER_GROUPS)[number];

/** فیلد همراه با دستهٔ نمایشیاش در صفحهٔ طراحی قالب. */
export type DocPlaceholder = {
  key: string;
  label: string;
  note?: string;
  only?: 'STUDENT' | 'DEGREE';
  group: DocPlaceholderGroup;
};

/** نگاشت کلید فیلد به دستهٔ نمایشیاش در صفحهٔ قالب. */
export const DOC_PLACEHOLDER_GROUP_BY_KEY: Record<string, DocPlaceholderGroup> = {
  universityName: 'عمومی و سربرگ',
  universityLogo: 'عمومی و سربرگ',
  docTitle: 'عمومی و سربرگ',
  fullName: 'هویت و ارتباط',
  nationalCodeMasked: 'هویت و ارتباط',
  studentCode: 'هویت و ارتباط',
  major: 'اطلاعات تحصیلی',
  degree: 'اطلاعات تحصیلی',
  entryYear: 'اطلاعات تحصیلی',
  gpa: 'اطلاعات تحصیلی',
  passedUnits: 'اطلاعات تحصیلی',
  termTitle: 'اطلاعات تحصیلی',
  statusTitle: 'اطلاعات تحصیلی',
  certificateNumber: 'شماره و استعلام',
  serialNo: 'شماره و استعلام',
  verifyCode: 'شماره و استعلام',
  ministryCode: 'شماره و استعلام',
  qr: 'QR و نشانی',
  qrUrl: 'QR و نشانی',
  verifyUrl: 'QR و نشانی',
  issuedAtJalali: 'تاریخ و امضا',
  todayJalali: 'تاریخ و امضا',
  signer1: 'تاریخ و امضا',
  signer2: 'تاریخ و امضا',
  signer3: 'تاریخ و امضا',
};

/** placeholder های مشترک + اختصاصی هر منبع داده. */
export const DOC_PLACEHOLDERS: readonly { key: string; label: string; note?: string; only?: 'STUDENT' | 'DEGREE' }[] = [
  { key: 'universityName', label: 'نام دانشگاه' },
  { key: 'universityLogo', label: 'نشانی آرم دانشگاه', note: 'در src تصویر' },
  { key: 'docTitle', label: 'عنوان سند' },
  { key: 'fullName', label: 'نام و نام خانوادگی' },
  { key: 'nationalCodeMasked', label: 'کد ملی (ماسک‌شده)' },
  { key: 'studentCode', label: 'شمارهٔ دانشجویی' },
  { key: 'major', label: 'رشته' },
  { key: 'degree', label: 'مقطع' },
  { key: 'entryYear', label: 'سال ورود' },
  { key: 'gpa', label: 'معدل' },
  { key: 'passedUnits', label: 'واحد گذرانده' },
  { key: 'termTitle', label: 'نیمسال جاری', only: 'STUDENT' },
  { key: 'statusTitle', label: 'وضعیت تحصیلی', only: 'STUDENT' },
  { key: 'certificateNumber', label: 'شمارهٔ گواهی', only: 'STUDENT' },
  { key: 'serialNo', label: 'شمارهٔ سریال', only: 'DEGREE' },
  { key: 'verifyCode', label: 'کد استعلام', only: 'DEGREE' },
  { key: 'ministryCode', label: 'کد صحت وزارت علوم', only: 'DEGREE' },
  { key: 'qr', label: 'تصویر QR', note: 'HTML: {{qr}} · Word: {%qr} — هرجا بگذارید همان‌جا چاپ می‌شود' },
  { key: 'qrUrl', label: 'نشانی داخل QR' },
  { key: 'verifyUrl', label: 'نشانی استعلام (متنی)' },
  { key: 'issuedAtJalali', label: 'تاریخ صدور (شمسی)' },
  { key: 'todayJalali', label: 'تاریخ امروز (شمسی)' },
  { key: 'signer1', label: 'امضاکنندهٔ ۱' },
  { key: 'signer2', label: 'امضاکنندهٔ ۲' },
  { key: 'signer3', label: 'امضاکنندهٔ ۳' },
] as const;

export function placeholdersFor(dataSource: 'STUDENT' | 'DEGREE') {
  return DOC_PLACEHOLDERS
    .filter((p) => !p.only || p.only === dataSource)
    .map((p) => ({
      ...p,
      group: DOC_PLACEHOLDER_GROUP_BY_KEY[p.key] ?? 'عمومی و سربرگ',
    }));
}

/** فیلد‌های منبع دادهٔ فعلی، دستهبه دسته و به ترتیب تعریفشده. */
export function groupedPlaceholders(dataSource: 'STUDENT' | 'DEGREE') {
  const items = placeholdersFor(dataSource);
  return DOC_PLACEHOLDER_GROUPS
    .map((group) => ({ group, items: items.filter((p) => p.group === group) }))
    .filter((entry) => entry.items.length > 0);
}

/** تگ درج فیلد بسته به نوع قالب؛ QR در ورد `{%qr}` و در HTML `{{qr}}` است. */
export function placeholderToken(key: string, templateKind: 'HTML' | 'DOCX'): string {
  return key === 'qr' && templateKind === 'DOCX' ? '{%qr}' : `{{${key}}}`;
}

const PLACEHOLDER_RE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderDocTemplate(
  template: string,
  vars: Record<string, string | number | null | undefined>,
  opts: { rawKeys?: readonly string[] } = {},
): string {
  const raw = new Set(opts.rawKeys ?? ['qr']);
  return String(template ?? '').replace(PLACEHOLDER_RE, (whole, key: string) => {
    if (!Object.prototype.hasOwnProperty.call(vars, key)) return whole;
    const value = vars[key];
    if (value === null || value === undefined) return '';
    return raw.has(key) ? String(value) : escapeHtml(value);
  });
}

export function missingPlaceholders(template: string, vars: Record<string, unknown>): string[] {
  const seen = new Set<string>();
  for (const m of String(template ?? '').matchAll(PLACEHOLDER_RE)) {
    if (!Object.prototype.hasOwnProperty.call(vars, m[1])) seen.add(m[1]);
  }
  return Array.from(seen).sort();
}

// ── اسکلت مشترک قالب‌های HTML ──────────────────────────────────────────
const HEAD = (titleExpr = '{{docTitle}}') => `
<div style="text-align:center;line-height:1.9">
  <div style="display:flex;justify-content:space-between;align-items:flex-start;font-size:11px;color:#111">
    <div style="font-weight:700">باسمه تعالی</div>
    <div style="font-weight:700">تاریخ: {{todayJalali}}</div>
  </div>
  <div style="margin-top:6px;display:flex;align-items:center;justify-content:center;gap:10px">
    <img src="{{universityLogo}}" alt="" style="height:46px;width:46px;object-fit:contain" onerror="this.style.visibility='hidden'" />
    <div>
      <div style="font-size:12px;font-weight:800">{{universityName}}</div>
      <div style="font-size:10px;color:#444">معاونت آموزشی و تحصیلات تکمیلی</div>
    </div>
  </div>
  <div style="margin-top:10px;border-top:2px solid #111;border-bottom:1px solid #111;padding:4px 0;font-size:15px;font-weight:900">${titleExpr}</div>
</div>`;

const FOOT = `
<div style="margin-top:14px;display:flex;justify-content:space-between;align-items:flex-end;gap:8px;font-size:9px;color:#333">
  <div style="width:22mm;height:22mm;border:1px solid #bbb;display:flex;align-items:center;justify-content:center;background:#fff">{{qr}}</div>
  <div style="flex:1;text-align:center;line-height:1.9">
    <div>استعلام اصالت: <span dir="ltr" style="font-family:Tahoma">{{verifyUrl}}</span></div>
    <div>تاریخ صدور: {{issuedAtJalali}}</div>
  </div>
  <div style="width:22mm"></div>
</div>`;

const SIGNS = `
<table style="width:100%;margin-top:16px;border-collapse:collapse;font-size:10px;text-align:center">
  <tr>
    <td style="width:33%;padding:4px">امضاکنندهٔ ۱<br /><b>{{signer1}}</b><br /><span style="color:#666">مهر و امضا</span></td>
    <td style="width:33%;padding:4px">امضاکنندهٔ ۲<br /><b>{{signer2}}</b><br /><span style="color:#666">مهر و امضا</span></td>
    <td style="width:33%;padding:4px">امضاکنندهٔ ۳<br /><b>{{signer3}}</b><br /><span style="color:#666">مهر و امضا</span></td>
  </tr>
</table>`;

const WRAP = (inner: string) => `
<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;color:#111;border:2px solid #111;padding:10px 12px;min-height:170mm;display:flex;flex-direction:column;justify-content:space-between;background:#fff">
  <div>${inner}</div>
  ${FOOT}
</div>`;

const STUDENT_ROWS = `
<table style="width:100%;border-collapse:collapse;margin-top:10px;font-size:11px">
  <tr>
    <td style="border:1px solid #999;padding:5px 7px;width:22%;background:#f6f6f6;font-weight:700">نام و نام خانوادگی</td>
    <td style="border:1px solid #999;padding:5px 7px">{{fullName}}</td>
    <td style="border:1px solid #999;padding:5px 7px;width:16%;background:#f6f6f6;font-weight:700">کد ملی</td>
    <td style="border:1px solid #999;padding:5px 7px;width:20%" dir="ltr">{{nationalCodeMasked}}</td>
  </tr>
  <tr>
    <td style="border:1px solid #999;padding:5px 7px;background:#f6f6f6;font-weight:700">شمارهٔ دانشجویی</td>
    <td style="border:1px solid #999;padding:5px 7px" dir="ltr">{{studentCode}}</td>
    <td style="border:1px solid #999;padding:5px 7px;background:#f6f6f6;font-weight:700">سال ورود</td>
    <td style="border:1px solid #999;padding:5px 7px" dir="ltr">{{entryYear}}</td>
  </tr>
  <tr>
    <td style="border:1px solid #999;padding:5px 7px;background:#f6f6f6;font-weight:700">رشته</td>
    <td style="border:1px solid #999;padding:5px 7px">{{major}}</td>
    <td style="border:1px solid #999;padding:5px 7px;background:#f6f6f6;font-weight:700">مقطع</td>
    <td style="border:1px solid #999;padding:5px 7px">{{degree}}</td>
  </tr>
  <tr>
    <td style="border:1px solid #999;padding:5px 7px;background:#f6f6f6;font-weight:700">نیمسال جاری</td>
    <td style="border:1px solid #999;padding:5px 7px">{{termTitle}}</td>
    <td style="border:1px solid #999;padding:5px 7px;background:#f6f6f6;font-weight:700">وضعیت</td>
    <td style="border:1px solid #999;padding:5px 7px">{{statusTitle}}</td>
  </tr>
</table>`;

const DEGREE_ROWS = `
<table style="width:100%;border-collapse:collapse;margin-top:10px;font-size:11px">
  <tr>
    <td style="border:1px solid #999;padding:5px 7px;width:22%;background:#f6f6f6;font-weight:700">نام و نام خانوادگی</td>
    <td style="border:1px solid #999;padding:5px 7px">{{fullName}}</td>
    <td style="border:1px solid #999;padding:5px 7px;width:16%;background:#f6f6f6;font-weight:700">کد ملی</td>
    <td style="border:1px solid #999;padding:5px 7px;width:20%" dir="ltr">{{nationalCodeMasked}}</td>
  </tr>
  <tr>
    <td style="border:1px solid #999;padding:5px 7px;background:#f6f6f6;font-weight:700">شمارهٔ دانشجویی</td>
    <td style="border:1px solid #999;padding:5px 7px" dir="ltr">{{studentCode}}</td>
    <td style="border:1px solid #999;padding:5px 7px;background:#f6f6f6;font-weight:700">سال ورود</td>
    <td style="border:1px solid #999;padding:5px 7px" dir="ltr">{{entryYear}}</td>
  </tr>
  <tr>
    <td style="border:1px solid #999;padding:5px 7px;background:#f6f6f6;font-weight:700">رشته</td>
    <td style="border:1px solid #999;padding:5px 7px">{{major}}</td>
    <td style="border:1px solid #999;padding:5px 7px;background:#f6f6f6;font-weight:700">مقطع</td>
    <td style="border:1px solid #999;padding:5px 7px">{{degree}}</td>
  </tr>
  <tr>
    <td style="border:1px solid #999;padding:5px 7px;background:#f6f6f6;font-weight:700">معدل کل</td>
    <td style="border:1px solid #999;padding:5px 7px">{{gpa}}</td>
    <td style="border:1px solid #999;padding:5px 7px;background:#f6f6f6;font-weight:700">واحد گذرانده</td>
    <td style="border:1px solid #999;padding:5px 7px">{{passedUnits}}</td>
  </tr>
</table>`;

const ENROLL_BODY = `
<p style="margin:12px 0 0;font-size:11.5px;line-height:2;text-align:justify">
  بدین‌وسیله گواهی می‌شود نامبرده در نیمسال <b>{{termTitle}}</b> در این دانشگاه در رشتهٔ
  <b>{{major}}</b> مقطع <b>{{degree}}</b> مشغول به تحصیل است و از نظر آموزشی منعی برای ادامهٔ
  تحصیل وی وجود ندارد. این گواهی صرفاً برای ارائه به مراجع ذی‌ربط صادر شده و ارزش مدرک تحصیلی ندارد.
</p>
<div style="margin-top:8px;font-size:10px;border:1px dashed #666;padding:5px 7px">
  شمارهٔ گواهی: <b dir="ltr" style="font-family:Tahoma">{{certificateNumber}}</b>
</div>`;

const TEMP_BODY = `
<p style="margin:12px 0 0;font-size:11.5px;line-height:2;text-align:justify">
  بدین‌وسیله گواهی می‌شود نامبرده با احراز شرایط آموزشی، دورهٔ تحصیلی خود را با موفقیت به پایان
  رسانده است. این گواهینامه صرفاً جهت ارائه به مراجع ذی‌ربط صادر شده و جایگزین دانشنامهٔ رسمی نیست.
</p>`;

const DIPLOMA_BODY = `
<p style="margin:12px 0 0;font-size:11.5px;line-height:2;text-align:justify">
  بدین‌وسیله گواهی می‌شود نامبرده با رعایت مقررات آموزشی و پس از احراز کلیهٔ شرایط، دورهٔ تحصیلی
  خود را با موفقیت به پایان رسانده و دانشنامهٔ رسمی وی صادر گردیده است.
</p>
<div style="margin-top:8px;font-size:10px;border:1px dashed #666;padding:5px 7px">
  کد صحت وزارت علوم (سجاد): <b dir="ltr" style="font-family:Tahoma">{{ministryCode}}</b>
</div>`;

const TRANSCRIPT_BODY = `
<p style="margin:12px 0 0;font-size:11.5px;line-height:2;text-align:justify">
  بدین‌وسیله گواهی می‌شود خلاصهٔ سوابق تحصیلی نامبرده به شرح زیر است. ریز نمرات تفصیلی دروس در
  پیوست همین سند ارائه می‌شود.
</p>`;

export const DEFAULT_DOC_TEMPLATES: Record<DocKindCode, string> = {
  ENROLLMENT_CERT: WRAP(`${HEAD('{{docTitle}}')}${STUDENT_ROWS}${ENROLL_BODY}${SIGNS}`),
  GRAD_TEMP: WRAP(`${HEAD('{{docTitle}}')}${DEGREE_ROWS}${TEMP_BODY}${SIGNS}`),
  GRAD_DIPLOMA: WRAP(`${HEAD('{{docTitle}}')}${DEGREE_ROWS}${DIPLOMA_BODY}${SIGNS}`),
  GRAD_TRANSCRIPT: WRAP(`${HEAD('{{docTitle}}')}${DEGREE_ROWS}${TRANSCRIPT_BODY}${SIGNS}`),
};

export function defaultTemplateFor(kind: DocKindCode): string {
  return DEFAULT_DOC_TEMPLATES[kind] ?? DEFAULT_DOC_TEMPLATES.GRAD_DIPLOMA;
}

/** دادهٔ نمونه برای پیش‌نمایش فرم تعریف (بدون سرور). */
export function sampleDocVars(kind: DocKindCode): Record<string, string> {
  const meta = DOC_KIND_BY_CODE[kind];
  return {
    universityName: 'دانشگاه آفاق',
    universityLogo: '',
    docTitle: meta?.title ?? 'سند رسمی',
    fullName: 'نام و نام خانوادگی نمونه',
    nationalCodeMasked: '۰۰۱****۱۲۳',
    studentCode: '۴۰۱۲۳۴۵۶',
    major: 'مهندسی کامپیوتر',
    degree: 'کارشناسی پیوسته',
    entryYear: '۱۴۰۰',
    gpa: '۱۷٫۲۵',
    passedUnits: '۱۴۰',
    termTitle: 'نیمسال دوم ۱۴۰۵-۱۴۰۴',
    statusTitle: 'مشغول به تحصیل',
    certificateNumber: 'CERT-1405-0001',
    serialNo: 'AF-P2026-0001',
    verifyCode: 'A1B2C3D4E5F60718293A4B5C6D7E8F90',
    ministryCode: '۱۲۳۴۵۶۷۸۹',
    qrUrl: 'https://example.ac.ir/verify/0000',
    verifyUrl: 'https://example.ac.ir/verify/0000',
    issuedAtJalali: '۱۴۰۵/۰۹/۱۰',
    todayJalali: '۱۴۰۵/۰۹/۱۰',
    qr: '<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;font-size:8px;color:#555;border:1px dashed #999">QR</div>',
    signer1: 'مدیر آموزش',
    signer2: 'معاون آموزشی',
    signer3: 'رئیس دانشگاه',
  };
}
