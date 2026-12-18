/**
 * هستهٔ خالص «فرم‌های چاپی ثبت‌نام / تعهد / تأییدیه» (P2-02) — بدون DB/Next.
 *
 * قراردادها:
 *  • سه نوع فرم: REGISTRATION (ثبت‌نام)، COMMITMENT (تعهد)، CONFIRMATION (تأییدیه).
 *  • دو نسخهٔ کپی: OFFICIAL (رسمی، مقادیر کامل) و UNOFFICIAL (غیررسمی؛
 *    کد ملی، موبایل، نشانی و شمارهٔ شناسنامه ماسک می‌شوند).
 *  • هر تولید، نسخهٔ قالب (PRINT_FORM_VERSION) و زمان تولید (ISO + برچسب
 *    شمسی تهران) دارد و روی فرم چاپ می‌شود؛ جزئیات ممیزی فقط غیرحساس است.
 */
import { faDigits, formatJalaliDate, formatJalaliDateTime } from './calendar';
import { maskBirthCert, maskMobile, maskNationalCode } from './pii-mask';

export const PRINT_FORM_VERSION = '1.0';
export const PRINT_FORM_GENERATED_ACTION = 'PRINT_FORM_GENERATED';
export const PRINT_FORM_ENTITY_TYPE = 'print_form';
export const PRINT_FORM_APPLICANT_ENTITY_TYPE = 'applicant_print_form';

/** نقش‌های مجاز برای تولید فرم چاپی (گیت صفحه و اکشن سرور یکی است). */
export const PRINT_FORM_ROLES: readonly string[] = ['ADMIN', 'EDU_EXPERT', 'GRADUATEAFFAIRS'];

export type PrintFormKind = 'REGISTRATION' | 'COMMITMENT' | 'CONFIRMATION';
export type PrintCopyKind = 'OFFICIAL' | 'UNOFFICIAL';

export const PRINT_FORM_KINDS: readonly PrintFormKind[] = ['REGISTRATION', 'COMMITMENT', 'CONFIRMATION'];
export const PRINT_COPY_KINDS: readonly PrintCopyKind[] = ['OFFICIAL', 'UNOFFICIAL'];

export type PrintFormKindMeta = {
  code: PrintFormKind;
  title: string;
  hint: string;
  intro: string;
  clauses: readonly string[];
  signatureLabels: readonly string[];
};

export const PRINT_FORM_KIND_META: Record<PrintFormKind, PrintFormKindMeta> = {
  REGISTRATION: {
    code: 'REGISTRATION',
    title: 'فرم ثبت‌نام دانشجو',
    hint: 'ثبت و تأیید اطلاعات ثبت‌نام دانشجو در دانشگاه.',
    intro: 'این فرم برای ثبت و تأیید اطلاعات ثبت‌نام دانشجو در دانشگاه صادر می‌شود.',
    clauses: [
      'صحت اطلاعات هویتی و تحصیلی درج‌شده در این فرم را تأیید می‌کنم.',
      'متعهد می‌شوم مقررات آموزشی و انضباطی دانشگاه را رعایت کنم.',
      'متعهد می‌شوم شهریه و هزینه‌های قانونی را در مهلت مقرر پرداخت کنم.',
    ],
    signatureLabels: ['دانشجو', 'کارشناس آموزش', 'مدیر آموزش'],
  },
  COMMITMENT: {
    code: 'COMMITMENT',
    title: 'فرم تعهد دانشجو',
    hint: 'ثبت تعهد دانشجو نسبت به مقررات و ضوابط دانشگاه.',
    intro: 'این فرم برای ثبت تعهد دانشجو نسبت به مقررات و ضوابط دانشگاه صادر می‌شود.',
    clauses: [
      'متعهد می‌شوم مقررات آموزشی، انضباطی و مالی دانشگاه را رعایت کنم.',
      'مسئولیت صحت اطلاعات ارائه‌شده به دانشگاه را می‌پذیرم.',
      'متعهد می‌شوم در حفظ اموال و امکانات دانشگاه کوشا باشم و خسارت‌های احتمالی را طبق مقررات جبران کنم.',
    ],
    signatureLabels: ['دانشجو', 'کارشناس آموزش', 'مدیر آموزش'],
  },
  CONFIRMATION: {
    code: 'CONFIRMATION',
    title: 'فرم تأییدیهٔ اطلاعات دانشجو',
    hint: 'تأیید اطلاعات تحصیلی دانشجو بر اساس پروندهٔ دانشگاه.',
    intro: 'بدین‌وسیله صحت اطلاعات تحصیلی دانشجو در پروندهٔ دانشگاه تأیید می‌شود.',
    clauses: [
      'اطلاعات مندرج در این تأییدیه بر اساس پروندهٔ دانشجو در دانشگاه است.',
      'این تأییدیه صرفاً برای ارائه به مراجع ذی‌ربط صادر شده و جایگزین مدرک تحصیلی نیست.',
    ],
    signatureLabels: ['دانشجو', 'کارشناس آموزش', 'مدیر آموزش'],
  },
};

export function isPrintFormKind(v: unknown): v is PrintFormKind {
  return typeof v === 'string' && (PRINT_FORM_KINDS as readonly string[]).includes(v);
}

export function isPrintCopyKind(v: unknown): v is PrintCopyKind {
  return typeof v === 'string' && (PRINT_COPY_KINDS as readonly string[]).includes(v);
}

/** نرمال‌سازی نسخهٔ کپی: خالی/نامعتبر ⇒ OFFICIAL فقط برای مقدار پیش‌فرض UI؛ اعتبارسنجی صریح در validatePrintFormInput است. */
export function normalizePrintCopyKind(v: unknown): PrintCopyKind {
  return v === 'UNOFFICIAL' ? 'UNOFFICIAL' : 'OFFICIAL';
}

export function printFormCopyLabel(copy: PrintCopyKind): string {
  return copy === 'UNOFFICIAL' ? 'نسخهٔ غیررسمی (ماسک‌شده)' : 'نسخهٔ رسمی';
}

export function printFormMetaByKind(kind: PrintFormKind): PrintFormKindMeta {
  return PRINT_FORM_KIND_META[kind];
}

// ── تعریف فیلدها ──────────────────────────────────────────────────────────

export type PrintFormFieldDef = {
  key: string;
  label: string;
  sensitive: boolean;
  required: boolean;
};

const FIELD_DEFS: Record<string, PrintFormFieldDef> = {
  fullName: { key: 'fullName', label: 'نام و نام خانوادگی', sensitive: false, required: true },
  fatherName: { key: 'fatherName', label: 'نام پدر', sensitive: false, required: false },
  nationalCode: { key: 'nationalCode', label: 'کد ملی', sensitive: true, required: false },
  birthCertNo: { key: 'birthCertNo', label: 'شمارهٔ شناسنامه', sensitive: true, required: false },
  birthCertSeries: { key: 'birthCertSeries', label: 'سری شناسنامه', sensitive: true, required: false },
  mobile: { key: 'mobile', label: 'تلفن همراه', sensitive: true, required: false },
  email: { key: 'email', label: 'پست الکترونیکی', sensitive: true, required: false },
  address: { key: 'address', label: 'نشانی', sensitive: true, required: false },
  postalCode: { key: 'postalCode', label: 'کد پستی', sensitive: true, required: false },
  studentCode: { key: 'studentCode', label: 'شمارهٔ دانشجویی', sensitive: false, required: true },
  major: { key: 'major', label: 'رشته', sensitive: false, required: true },
  degree: { key: 'degree', label: 'مقطع', sensitive: false, required: false },
  entryYear: { key: 'entryYear', label: 'سال ورود', sensitive: false, required: false },
  termTitle: { key: 'termTitle', label: 'نیمسال جاری', sensitive: false, required: false },
  statusTitle: { key: 'statusTitle', label: 'وضعیت تحصیلی', sensitive: false, required: false },
};

const FIELD_KEYS_BY_KIND: Record<PrintFormKind, readonly string[]> = {
  REGISTRATION: [
    'fullName', 'fatherName', 'nationalCode', 'birthCertNo', 'birthCertSeries',
    'mobile', 'email', 'address', 'postalCode', 'studentCode', 'major', 'degree', 'entryYear',
  ],
  COMMITMENT: [
    'fullName', 'nationalCode', 'mobile', 'address', 'studentCode',
    'major', 'degree', 'termTitle', 'statusTitle',
  ],
  CONFIRMATION: [
    'fullName', 'nationalCode', 'studentCode', 'major', 'degree', 'entryYear', 'termTitle', 'statusTitle',
  ],
};

/** کلیدهای حساس — در نسخهٔ غیررسمی هرگز به‌صورت کامل چاپ نمی‌شوند. */
export const PRINT_FORM_SENSITIVE_KEYS: readonly string[] = [
  'nationalCode', 'birthCertNo', 'birthCertSeries', 'mobile', 'email', 'address', 'postalCode',
];

export function isPrintFormSensitiveKey(key: string): boolean {
  return PRINT_FORM_SENSITIVE_KEYS.includes(String(key ?? ''));
}

export function printFormFields(kind: PrintFormKind): PrintFormFieldDef[] {
  const keys = FIELD_KEYS_BY_KIND[kind] ?? FIELD_KEYS_BY_KIND.REGISTRATION;
  return keys.map((key) => FIELD_DEFS[key]).filter((f): f is PrintFormFieldDef => Boolean(f));
}

// ── دادهٔ دانشجو و ماسک ───────────────────────────────────────────────────

export type PrintFormStudentInput = {
  id?: number | null;
  universityId?: number | null;
  firstName?: string | null;
  lastName?: string | null;
  fullName?: string | null;
  fatherName?: string | null;
  nationalCode?: string | null;
  birthCertNo?: string | null;
  birthCertSeries?: string | null;
  mobile?: string | null;
  email?: string | null;
  address?: string | null;
  postalCode?: string | null;
  studentCode?: string | null;
  major?: string | null;
  degree?: string | null;
  entryYear?: string | number | null;
  termTitle?: string | null;
  statusTitle?: string | null;
};

function cleanText(value: unknown, maxLength = 300): string {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

export function printFormStudentFullName(student: PrintFormStudentInput | null | undefined): string {
  if (!student) return '';
  const full = cleanText(student.fullName, 160);
  if (full) return full;
  return cleanText(`${student.firstName ?? ''} ${student.lastName ?? ''}`, 160);
}

/** ماسک محلی نشانی/پست الکترونیکی برای نسخهٔ غیررسمی (خروجی هرگز متن اصلی را ندارد). */
export function maskPrintFormAddress(value: unknown): string {
  const s = String(value ?? '').trim();
  if (!s) return '';
  return '********';
}

export function maskPrintFormSensitiveValue(key: string, value: unknown): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  switch (key) {
    case 'nationalCode':
      return maskNationalCode(raw);
    case 'mobile':
      return maskMobile(raw);
    case 'birthCertNo':
    case 'birthCertSeries':
      return maskBirthCert(raw);
    case 'address':
    case 'email':
      return maskPrintFormAddress(raw);
    case 'postalCode':
      return maskNationalCode(raw);
    default:
      return isPrintFormSensitiveKey(key) ? maskPrintFormAddress(raw) : raw;
  }
}

/** مقدار نمایشی یک فیلد: رسمی = کامل، غیررسمی = ماسک برای فیلدهای حساس. */
export function printFormDisplayValue(key: string, value: unknown, copy: PrintCopyKind): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '—';
  if (copy === 'UNOFFICIAL' && isPrintFormSensitiveKey(key)) {
    const masked = maskPrintFormSensitiveValue(key, raw);
    return masked || '—';
  }
  return raw;
}

function studentFieldValue(student: PrintFormStudentInput, key: string): string {
  if (key === 'fullName') return printFormStudentFullName(student);
  const v = (student as unknown as Record<string, unknown>)[key];
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

export type PrintFormRow = {
  key: string;
  label: string;
  value: string;
  sensitive: boolean;
};

/** ردیف‌های فرم به ترتیب تعریف فیلدها، با مقدار نمایشی متناسب با نسخهٔ کپی. */
export function buildPrintFormRows(input: {
  kind: PrintFormKind;
  copy: PrintCopyKind;
  student: PrintFormStudentInput;
}): PrintFormRow[] {
  const fields = printFormFields(input.kind);
  return fields.map((f) => ({
    key: f.key,
    label: f.label,
    value: printFormDisplayValue(f.key, studentFieldValue(input.student, f.key), input.copy),
    sensitive: f.sensitive,
  }));
}

// ── اعتبارسنجی ─────────────────────────────────────────────────────────────

export type PrintFormValidation = {
  ok: boolean;
  errors: string[];
  kind: PrintFormKind | null;
  copy: PrintCopyKind | null;
};

export function validatePrintFormInput(input: {
  kind?: unknown;
  copy?: unknown;
  student?: PrintFormStudentInput | null;
}): PrintFormValidation {
  const errors: string[] = [];

  let kind: PrintFormKind | null = null;
  if (isPrintFormKind(input.kind)) kind = input.kind;
  else errors.push('نوع فرم نامعتبر است.');

  let copy: PrintCopyKind | null = null;
  const copyRaw = input.copy;
  if (copyRaw === undefined || copyRaw === null || copyRaw === '') copy = 'OFFICIAL';
  else if (isPrintCopyKind(copyRaw)) copy = copyRaw;
  else errors.push('نوع نسخهٔ کپی نامعتبر است.');

  const student = input.student ?? null;
  if (!student) {
    errors.push('دانشجو انتخاب نشده است.');
  } else {
    if (!printFormStudentFullName(student)) errors.push('نام و نام خانوادگی دانشجو الزامی است.');
    if (!cleanText(student.studentCode, 40)) errors.push('شمارهٔ دانشجویی الزامی است.');
    if (!cleanText(student.major, 160)) errors.push('رشتهٔ تحصیلی الزامی است.');
    if (copy === 'OFFICIAL' && !cleanText(student.nationalCode, 40)) {
      errors.push('کد ملی برای نسخهٔ رسمی الزامی است.');
    }
  }

  return { ok: errors.length === 0 && kind !== null && copy !== null, errors, kind, copy };
}

// ── متادیتای تولید: نسخه، زمان، واترمارک، نام فایل ───────────────────────

export type PrintFormMeta = {
  kind: PrintFormKind;
  title: string;
  copy: PrintCopyKind;
  copyLabel: string;
  version: string;
  generatedAtIso: string;
  generatedAtJalali: string;
  generatedDateJalali: string;
  watermarkText: string;
  universityTitle: string;
  signatureLabels: string[];
  filename: string;
};

function toValidDate(input: Date | string | number | undefined): Date | null {
  const d = input === undefined ? new Date() : input instanceof Date ? input : new Date(input);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** نام فایل ایمن و بدون دادهٔ شخصی: فقط نوع فرم، نسخهٔ کپی و مهر زمانی. */
export function safePrintFormFilename(
  kind: PrintFormKind,
  copy: PrintCopyKind,
  generatedAt?: Date | string | number,
): string {
  const kindPart = String(kind ?? 'REGISTRATION').toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'registration';
  const copyPart = copy === 'UNOFFICIAL' ? 'unofficial' : 'official';
  const d = toValidDate(generatedAt);
  const stamp = d
    ? d.toISOString().replace(/\.\d{3}Z$/, '').replace(/[-:]/g, '').replace('T', '-')
    : 'nodate';
  return `${kindPart}-${copyPart}_${stamp}.html`;
}

export function buildPrintFormMeta(input: {
  kind: PrintFormKind;
  copy: PrintCopyKind;
  universityTitle?: string | null;
  generatedAt?: Date | string | number;
  version?: string;
  /** undefined = برچسب‌های پیش‌فرض نوع فرم؛ آرایهٔ غیرخالی = همان‌ها */
  signers?: readonly string[] | null;
}): PrintFormMeta {
  const meta = PRINT_FORM_KIND_META[input.kind] ?? PRINT_FORM_KIND_META.REGISTRATION;
  const version = cleanText(input.version, 40) || PRINT_FORM_VERSION;
  const date = toValidDate(input.generatedAt);
  const generatedAtIso = date ? date.toISOString() : '';
  const generatedDateJalali = date ? formatJalaliDate(date) : '—';
  const generatedAtJalali = date ? formatJalaliDateTime(date) : '—';
  const universityTitle = cleanText(input.universityTitle, 160) || 'دانشگاه';
  const copyLabel = printFormCopyLabel(input.copy);
  const rawSigners = input.signers && input.signers.length ? input.signers : meta.signatureLabels;
  const signatureLabels = rawSigners.map((s) => cleanText(s, 80)).filter(Boolean);
  const watermarkText =
    input.copy === 'UNOFFICIAL'
      ? `${universityTitle} — ${meta.title} — ${copyLabel} — نسخه ${faDigits(version)} — ${generatedDateJalali}`
      : `${universityTitle} — ${meta.title} — نسخه ${faDigits(version)} — ${generatedDateJalali}`;

  return {
    kind: input.kind,
    title: meta.title,
    copy: input.copy,
    copyLabel,
    version,
    generatedAtIso,
    generatedAtJalali,
    generatedDateJalali,
    watermarkText,
    universityTitle,
    signatureLabels,
    filename: safePrintFormFilename(input.kind, input.copy, date ?? input.generatedAt),
  };
}

export function getPrintFormClauses(kind: PrintFormKind): string[] {
  return [...(PRINT_FORM_KIND_META[kind]?.clauses ?? [])];
}

export function getPrintFormSignatureLabels(
  kind: PrintFormKind,
  signers?: readonly string[] | null,
): string[] {
  if (signers && signers.length) {
    const cleaned = signers.map((s) => cleanText(s, 80)).filter(Boolean);
    if (cleaned.length) return cleaned;
  }
  return [...(PRINT_FORM_KIND_META[kind]?.signatureLabels ?? [])];
}

// ── جزئیات ممیزی غیرحساس ───────────────────────────────────────────────────

export type PrintFormAuditDetails = {
  universityId: number;
  kind: string;
  copy: string;
  studentId: number | null;
  version: string;
  generatedAtIso: string;
};

function auditPositiveInt(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

function auditNullableId(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : null;
}

/**
 * جزئیات ممیزی تولید فرم — فقط دامنهٔ دانشگاه، نوع/نسخهٔ کپی، شناسهٔ داخلی
 * دانشجو، نسخهٔ قالب و زمان تولید. هیچ مقدار هویتی (نام، کد ملی، موبایل،
 * نشانی، شمارهٔ شناسنامه یا شمارهٔ دانشجویی) وارد این خروجی نمی‌شود.
 */
export function buildPrintFormAuditDetails(input: {
  universityId?: unknown;
  kind?: unknown;
  copy?: unknown;
  studentId?: unknown;
  version?: unknown;
  generatedAtIso?: unknown;
}): PrintFormAuditDetails {
  const kind = isPrintFormKind(input.kind) ? input.kind : cleanText(input.kind, 40) || 'REGISTRATION';
  const copy = isPrintCopyKind(input.copy) ? input.copy : normalizePrintCopyKind(input.copy);
  const isoRaw = String(input.generatedAtIso ?? '').trim();
  const parsed = isoRaw ? new Date(isoRaw) : null;
  const generatedAtIso = parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : '';
  return {
    universityId: auditPositiveInt(input.universityId),
    kind,
    copy,
    studentId: auditNullableId(input.studentId),
    version: cleanText(input.version, 40) || PRINT_FORM_VERSION,
    generatedAtIso,
  };
}
