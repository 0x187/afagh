/**
 * هستهٔ خالص «جستجوی پیشرفتهٔ یکپارچه» (دانشجو / درس / استاد).
 *
 * این ماژول هیچ وابستگی‌ای به دیتابیس یا Next.js ندارد و فقط پارس/اعتبارسنجی
 * فیلترها، نرمال‌سازی کد، ساخت الگوی LIKE امن و محدودیت‌های صفحه‌بندی را انجام
 * می‌دهد؛ کوئری‌های مقید به دانشگاه در خود صفحه ساخته می‌شوند.
 */

import { escapeLikeChars, normalizeFa, toEnDigits } from './persian-search';

export const ADVANCED_SEARCH_ENTITIES = ['student', 'course', 'professor'] as const;
export type AdvancedSearchEntity = (typeof ADVANCED_SEARCH_ENTITIES)[number];

export const PAGE_SIZE = 50;
/** سقف سختِ نتایج هر صفحه — هیچ ورودی کاربری نمی‌تواند از آن بیشتر کند. */
export const MAX_RESULTS = 100;
export const MAX_PAGE = 100;
export const MAX_QUERY_LENGTH = 80;
export const MAX_NAME_LENGTH = 100;
export const MAX_CODE_LENGTH = 30;
export const MAX_NATIONAL_ID_LENGTH = 10;
/** نام کوکی HttpOnly فیلتر کد ملی (مقدار خام در URL نگه داشته نمی‌شود). */
export const SEARCH_NID_FILTER_COOKIE = 'afagh_search_nid_filter';
const MAX_DB_ID = 2_147_483_647;

export const STUDENT_STATUS_VALUES = [
  'ACTIVE',
  'GRADUATED',
  'SUSPENDED',
  'WITHDRAWN',
  'EXPELLED',
  'TRANSFERRED',
  'NO_SHOW',
  'DECEASED',
] as const;

export const STUDENT_STATUS_OPTIONS: readonly { value: string; label: string }[] = [
  { value: 'ACTIVE', label: 'در حال تحصیل' },
  { value: 'GRADUATED', label: 'فارغ‌التحصیل' },
  { value: 'SUSPENDED', label: 'محروم از تحصیل' },
  { value: 'WITHDRAWN', label: 'انصراف' },
  { value: 'EXPELLED', label: 'اخراج' },
  { value: 'TRANSFERRED', label: 'انتقالی / میهمان' },
  { value: 'NO_SHOW', label: 'عدم مراجعه' },
  { value: 'DECEASED', label: 'فوت' },
];

export const COURSE_STATUS_OPTIONS: readonly { value: string; label: string }[] = [
  { value: 'ACTIVE', label: 'فعال' },
  { value: 'INACTIVE', label: 'غیرفعال' },
];

export const PROFESSOR_STATUS_OPTIONS: readonly { value: string; label: string }[] = [
  { value: 'ACTIVE', label: 'فعال' },
  { value: 'INACTIVE', label: 'غیرفعال' },
];

export const ENTITY_LABELS: Record<AdvancedSearchEntity, string> = {
  student: 'دانشجو',
  course: 'درس',
  professor: 'استاد',
};

export type AdvancedSearchParamsInput = Record<string, string | string[] | undefined>;

export type AdvancedSearchFilters = {
  entity: AdvancedSearchEntity;
  q: string;
  name: string;
  code: string;
  /** ورودی عددی خام کد ملی (در URL قرار نمی‌گیرد؛ از کوکی HttpOnly خوانده می‌شود). */
  nationalId: string;
  facultyId: number | null;
  majorId: number | null;
  degreeId: number | null;
  termId: number | null;
  status: string;
  page: number;
};

export type AdvancedSearchPlan = AdvancedSearchFilters & {
  limit: number;
  offset: number;
  qNamePattern: string | null;
  qCodePattern: string | null;
  qNationalIdPattern: string | null;
  namePattern: string | null;
  codePattern: string | null;
  nationalIdPattern: string | null;
};

function firstRaw(input: AdvancedSearchParamsInput | URLSearchParams, key: string): string {
  if (typeof URLSearchParams !== 'undefined' && input instanceof URLSearchParams) {
    return input.get(key) ?? '';
  }
  const v = (input as AdvancedSearchParamsInput)[key];
  if (Array.isArray(v)) return typeof v[0] === 'string' ? v[0] : '';
  return typeof v === 'string' ? v : '';
}

/** پاک‌سازی متن آزاد: حذف کاراکترهای کنترلی، یکسان‌سازی فاصله و برش طول. */
export function cleanSearchText(raw: unknown, maxLength: number): string {
  const limit = Math.max(0, Math.min(Number.isFinite(maxLength) ? Math.floor(maxLength) : 0, 500));
  return String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit);
}

/**
 * نرمال‌سازی کد (دانشجویی/درس/پرسنلی): ارقام فارسی/عربی → لاتین، حذف فاصله و
 * کاراکترهای کنترلی، و برش طول. کاراکترهای wildcard حذف نمی‌شوند بلکه هنگام
 * ساخت الگوی LIKE با `escapeLikeChars` خنثی می‌شوند.
 */
export function normalizeSearchCode(raw: unknown): string {
  return toEnDigits(String(raw ?? ''))
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .replace(/\s+/g, '')
    .slice(0, MAX_CODE_LENGTH);
}

/** فقط ارقام کد ملی (ارقام فارسی/عربی هم تبدیل می‌شوند)؛ حداکثر ۱۰ رقم. */
export function normalizeNationalIdInput(raw: unknown): string {
  return toEnDigits(String(raw ?? ''))
    .replace(/\D+/g, '')
    .slice(0, MAX_NATIONAL_ID_LENGTH);
}

/** الگوی LIKE درصدی امن برای نام/عنوان (نرمال‌شدهٔ فارسی)؛ ورودی خالی → null. */
export function buildNamePattern(raw: unknown): string | null {
  const normalized = normalizeFa(cleanSearchText(raw, MAX_NAME_LENGTH));
  if (!normalized) return null;
  return `%${escapeLikeChars(normalized)}%`;
}

/** الگوی LIKE درصدی امن برای کد؛ ورودی خالی → null. */
export function buildCodePattern(raw: unknown): string | null {
  const code = normalizeSearchCode(raw);
  if (!code) return null;
  return `%${escapeLikeChars(code)}%`;
}

/** الگوی LIKE درصدی امن برای کد ملی؛ ورودی بدون رقم → null. */
export function buildNationalIdPattern(raw: unknown): string | null {
  const digits = normalizeNationalIdInput(raw);
  if (!digits) return null;
  return `%${escapeLikeChars(digits)}%`;
}

/** شناسهٔ عددی مثبت و در محدودهٔ int دیتابیس؛ هر چیز دیگر → null. */
export function parsePositiveId(raw: unknown): number | null {
  const s = toEnDigits(String(raw ?? '').trim());
  if (!/^\d{1,10}$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n > 0 && n <= MAX_DB_ID ? n : null;
}

export function normalizeSearchEntity(raw: unknown): AdvancedSearchEntity {
  const v = String(raw ?? '').trim().toLowerCase();
  return (ADVANCED_SEARCH_ENTITIES as readonly string[]).includes(v)
    ? (v as AdvancedSearchEntity)
    : 'student';
}

export function statusOptionsFor(entity: AdvancedSearchEntity): readonly { value: string; label: string }[] {
  if (entity === 'course') return COURSE_STATUS_OPTIONS;
  if (entity === 'professor') return PROFESSOR_STATUS_OPTIONS;
  return STUDENT_STATUS_OPTIONS;
}

/** وضعیت فقط از میان مقادیر مجاز همان موجودیت پذیرفته می‌شود؛ نامعتبر → ALL. */
export function normalizeSearchStatus(entity: AdvancedSearchEntity, raw: unknown): string {
  const v = String(raw ?? '').trim().toUpperCase();
  if (v === 'ALL' || !v) return 'ALL';
  return statusOptionsFor(entity).some(o => o.value === v) ? v : 'ALL';
}

/** سقف صفحه‌بندی: پیش‌فرض ۵۰، حداقل ۱، حداکثر ۱۰۰. */
export function clampResultLimit(raw: unknown): number {
  const s = toEnDigits(String(raw ?? '').trim());
  if (!s) return PAGE_SIZE;
  const n = Number(s);
  if (!Number.isFinite(n)) return PAGE_SIZE;
  return Math.max(1, Math.min(MAX_RESULTS, Math.floor(n)));
}

export function clampSearchPage(raw: unknown): number {
  const n = Number(toEnDigits(String(raw ?? '').trim()));
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(MAX_PAGE, Math.floor(n));
}

export function buildPagination(pageRaw: unknown, limitRaw: unknown = PAGE_SIZE): {
  page: number;
  limit: number;
  offset: number;
} {
  const page = clampSearchPage(pageRaw);
  const limit = clampResultLimit(limitRaw);
  return { page, limit, offset: (page - 1) * limit };
}

/** پارس و اعتبارسنجی همهٔ فیلترهای GET (به‌همراه مقدار کد ملی که از کوکی می‌آید). */
export function parseAdvancedSearchParams(
  input: AdvancedSearchParamsInput | URLSearchParams,
): AdvancedSearchFilters {
  const entity = normalizeSearchEntity(firstRaw(input, 'entity'));
  const rawPage = firstRaw(input, 'page');
  return {
    entity,
    q: cleanSearchText(firstRaw(input, 'q'), MAX_QUERY_LENGTH),
    name: cleanSearchText(normalizeFa(firstRaw(input, 'name')), MAX_NAME_LENGTH),
    code: normalizeSearchCode(firstRaw(input, 'code')),
    nationalId: normalizeNationalIdInput(firstRaw(input, 'nationalId')),
    facultyId: parsePositiveId(firstRaw(input, 'faculty')),
    majorId: entity === 'student' ? parsePositiveId(firstRaw(input, 'major')) : null,
    degreeId: entity === 'student' || entity === 'course' ? parsePositiveId(firstRaw(input, 'degree')) : null,
    termId: entity === 'course' ? parsePositiveId(firstRaw(input, 'term')) : null,
    status: normalizeSearchStatus(entity, firstRaw(input, 'status')),
    page: clampSearchPage(rawPage),
  };
}

/** آیا عبارت جستجو می‌تواند با کد/شماره مطابقت داشته باشد؟ (حداقل یک رقم یا حرف لاتین) */
function hasCodeChars(raw: string): boolean {
  return /[0-9A-Za-z]/.test(toEnDigits(raw));
}

/** آیا عبارت فقط از ارقام/جداکننده‌ها تشکیل شده است؟ (برای جستجوی کد ملی) */
function isNumericQuery(raw: string): boolean {
  const s = toEnDigits(raw).trim();
  return s.length > 0 && /^[0-9\s-]+$/.test(s);
}

/** برنامهٔ کامل جست‌وجو: فیلترهای پاک‌شده + الگوهای امن LIKE + صفحه‌بندی محدود. */
export function buildAdvancedSearchPlan(
  input: AdvancedSearchParamsInput | URLSearchParams,
  limitRaw: unknown = PAGE_SIZE,
): AdvancedSearchPlan {
  const filters = parseAdvancedSearchParams(input);
  const { page, limit, offset } = buildPagination(filters.page, limitRaw);
  return {
    ...filters,
    page,
    limit,
    offset,
    qNamePattern: buildNamePattern(filters.q),
    qCodePattern: hasCodeChars(filters.q) ? buildCodePattern(filters.q) : null,
    qNationalIdPattern: isNumericQuery(filters.q) ? buildNationalIdPattern(filters.q) : null,
    namePattern: buildNamePattern(filters.name),
    codePattern: buildCodePattern(filters.code),
    nationalIdPattern: buildNationalIdPattern(filters.nationalId),
  };
}
