/**
 * هستهٔ خالص اعتبار زمانی نقش (بدون وابستگی به DB/auth/Next).
 *
 * قرارداد (مطابق migration 0182_role_validity):
 * - هر دو null/تعریف‌نشده → بدون محدودیت زمانی (رفتار پیشین، فعال).
 * - validFrom در آینده (now < validFrom) → هنوز فعال نشده.
 * - validUntil گذشته/رسیده (now >= validUntil) → منقضی/غیرفعال.
 * - بازهٔ معتبر: validFrom <= now < validUntil.
 *
 * مرز دقیق validUntil: لحظهٔ validUntil خودش «منقضی» محسوب می‌شود (now >= validUntil).
 * این هسته فقط محاسبه می‌کند؛ سیم‌کشی به requireRole/auth.ts بر عهدهٔ ایجنت اصلی است.
 */

export type RoleValidityInput = {
  validFrom?: Date | string | number | null;
  validUntil?: Date | string | number | null;
};

export type RoleExpiryStatus = 'بدون محدودیت' | 'فعال' | 'منقضی' | 'شروع‌نشده';

function toDate(value: Date | string | number | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'string' && value.trim() === '') return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** آیا بازهٔ اعتبار (در صورت وجود) نادرست است؟ (validUntil <= validFrom) */
export function hasInvalidValidityRange(role: RoleValidityInput): boolean {
  const from = toDate(role.validFrom);
  const until = toDate(role.validUntil);
  if (!from || !until) return false;
  return until.getTime() <= from.getTime();
}

/**
 * آیا نقش در لحظهٔ now فعال است؟
 * - null بودن هر دو سمت = بدون محدودیت (فعال).
 * - now < validFrom => شروع‌نشده (غیرفعال).
 * - now >= validUntil => منقضی (غیرفعال).  (مرز دقیق: خود validUntil منقضی)
 * - بازهٔ نادرست (until <= from) => غیرفعال.
 */
export function isRoleActive(role: RoleValidityInput, now: Date = new Date()): boolean {
  const from = toDate(role.validFrom);
  const until = toDate(role.validUntil);
  const nowMs = now.getTime();
  if (Number.isNaN(nowMs)) return false;

  // بازهٔ نادرست: ایمن‌گرا → غیرفعال
  if (from && until && until.getTime() <= from.getTime()) return false;

  if (from && nowMs < from.getTime()) return false;
  if (until && nowMs >= until.getTime()) return false;
  return true;
}

/** فیلتر نقش‌های فعال در لحظهٔ now (خروجی همان آرایهٔ ورودی، بدون کپیِ اشیاء). */
export function filterActiveRoles<T extends RoleValidityInput>(roles: readonly T[], now: Date = new Date()): T[] {
  return roles.filter((r) => isRoleActive(r, now));
}

/**
 * برچسب وضعیت اعتبار نقش برای نمایش.
 * اولویت: بازهٔ نادرست/منقضی → «منقضی»، شروع‌نشده → «شروع‌نشده»،
 * محدودیت دارد و فعال → «فعال»، بدون محدودیت → «بدون محدودیت».
 */
export function roleExpiryInfo(role: RoleValidityInput, now: Date = new Date()): RoleExpiryStatus {
  const from = toDate(role.validFrom);
  const until = toDate(role.validUntil);
  const nowMs = now.getTime();

  const hasLimit = from !== null || until !== null;
  if (!hasLimit) return 'بدون محدودیت';

  // بازهٔ نادرست را منقضی گزارش می‌کنیم (غیرفعال و نیازمند اصلاح)
  if (from && until && until.getTime() <= from.getTime()) return 'منقضی';

  if (from && nowMs < from.getTime()) return 'شروع‌نشده';
  if (until && nowMs >= until.getTime()) return 'منقضی';
  return 'فعال';
}
