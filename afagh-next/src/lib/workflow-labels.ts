/**
 * برچسب‌های فارسیِ مشترکِ گردش کار درخواست‌ها.
 *
 * دو نمایش‌دهنده (پرتال دانشجو و کارتابل ادمین) همان `request_step_logs` و همان
 * `formData` را نشان می‌دهند؛ این ماژول قرارداد نمایش را یکجا نگه می‌دارد تا
 * کدِ اقدام/کلید فرمِ انگلیسی خام در رابط کاربری چاپ نشود.
 */

/** کدهای اقدام ثبت‌شده در لاگ مراحل (`request_step_logs.action`) */
export const STEP_ACTION_LABEL: Record<string, string> = {
  SUBMIT: 'ثبت درخواست',
  APPROVE: 'تأیید مرحله',
  REJECT: 'رد درخواست',
  RETURN: 'بازگشت جهت اصلاح',
  RETURN_FOR_REVISION: 'بازگشت جهت اصلاح',
  ESCALATE: 'ارجاع به مرحلهٔ بالاتر',
  ASSIGN: 'واگذاری مرحله',
  CANCEL: 'لغو توسط دانشجو',
  AUTO_APPROVE: 'تأیید خودکار (مهلت سپری‌شده)',
  AUTO_REJECT: 'رد خودکار (مهلت سپری‌شده)',
};

/**
 * برچسب فارسی اقدام؛ کدِ ناشناخته هرگز خام نمایش داده نمی‌شود.
 * خالی ⇒ «اقدام» (همان پیش‌رفتِ پیشین).
 */
export function stepActionLabel(action?: string | null): string {
  const key = String(action ?? '').trim();
  if (!key) return 'اقدام';
  return STEP_ACTION_LABEL[key] ?? STEP_ACTION_LABEL[key.toUpperCase()] ?? 'اقدام ثبت‌شده';
}

type SchemaField = {
  key?: unknown;
  label?: unknown;
  type?: unknown;
  options?: { value?: unknown; label?: unknown }[] | undefined;
};

function findField(schema: unknown, key: string): SchemaField | null {
  if (!Array.isArray(schema)) return null;
  for (const f of schema) {
    if (f && typeof f === 'object' && (f as SchemaField).key === key) return f as SchemaField;
  }
  return null;
}

/** کدِ اقدام/گزینهٔ انتخابیِ انگلیسی (مثل `MILITARY`) — فقط برای رشته‌های کدی */
const CODE_RE = /^[A-Z][A-Z0-9_]*$/;

/** برچسب فارسی کلید فرم درخواست بر اساس `formSchema` فرآیند؛ ناشناخته ⇒ «فیلد فرم» */
export function formDataLabel(schema: unknown, key: string): string {
  const field = findField(schema, key);
  const label = field && typeof field.label === 'string' ? field.label.trim() : '';
  return label || 'فیلد فرم';
}

/**
 * مقدار فرم درخواست برای نمایش:
 *  - `select` ⇒ برچسب فارسیِ گزینهٔ مطابق با `options` schema؛
 *  - پیوست (شیء دارای `name`) ⇒ «پیوست: نام‌فایل»؛
 *  - کدِ انگلیسیِ بدون برچسب شناخته‌شده ⇒ «—» (نمایش کد خام ممنوع)؛
 *  - بقیهٔ مقادیر (متن ورودی کاربر/عدد) همان‌طور که هستند.
 */
export function formDataValueLabel(schema: unknown, key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  const field = findField(schema, key);

  if (typeof value === 'object') {
    const withName = value as { name?: unknown };
    if (typeof withName.name === 'string' && withName.name.trim()) return `پیوست: ${withName.name.trim()}`;
    try {
      return JSON.stringify(value);
    } catch {
      return '—';
    }
  }

  const raw = String(value);
  if (field && Array.isArray(field.options)) {
    const match = field.options.find((o) => o && String(o.value) === raw);
    const label = match && typeof match.label === 'string' ? match.label.trim() : '';
    if (label) return label;
    if (CODE_RE.test(raw)) return '—'; // گزینهٔ کدیِ خارج از schema فعلی
    return raw;
  }
  if (!field && CODE_RE.test(raw)) return '—';
  return raw;
}
