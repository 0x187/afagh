/**
 * ستون‌های «اختیاری/بیشتر» گزارش‌ها — دادهٔ خالص و مشترک بین سرور و کلاینت.
 *
 * چرا فایل جدا؟ کلاینت باید فهرست ستون‌های قابل‌افزودن را بداند (برای پنل
 * «ستون‌ها»)، ولی نباید ماژول‌های سرور/دیتابیس (`report-helpers` و …) به
 * باندل کلاینت کشیده شوند. این فایل فقط کلید و عنوان دارد؛ SQL هر کلید در
 * سمت سرور (همان ماژول گزارش) تعریف می‌شود.
 *
 * افزودن گزارش تازه = یک ردیف در همین نگاشت + پیاده‌سازی خواندن
 * `filters.extraCols` در همان گزارش. گزارش‌هایی که در این نگاشت نیستند
 * فهرست ستون‌های بیشتری نشان نمی‌دهند و رفتارشان دست‌نخورده است.
 */
export type ExtraColumnDef = {
  /** کلید ستون — با کلید خروجیِ کوئری/`ReportColumn` یکی است */
  key: string;
  /** عنوان فارسی برای نمایش در پنل */
  title: string;
};

export const EXTRA_COLUMNS_BY_KIND: Record<string, ExtraColumnDef[]> = {
  'active-term': [
    { key: 'nc', title: 'کد ملی' },
    { key: 'st', title: 'وضعیت تحصیلی' },
    { key: 'y', title: 'سال ورود' },
    { key: 'gender', title: 'جنسیت' },
    { key: 'mobile', title: 'موبایل' },
    { key: 'faculty', title: 'دانشکده' },
  ],
};

/** ستون‌های اختیاریِ یک گزارش (خالی = این گزارش افزودن ستون ندارد) */
export function extraColumnsFor(kind: string): ExtraColumnDef[] {
  return EXTRA_COLUMNS_BY_KIND[kind] ?? [];
}
