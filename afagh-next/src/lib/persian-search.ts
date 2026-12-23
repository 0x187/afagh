/**
 * نرمال‌سازی جست‌وجوی فارسی/عربی — حروف دو املایی یکسان می‌شوند:
 *   ي (عربی) ↔ ی (فارسی) · ك (عربی) ↔ ک (فارسی) · ة ↔ ه · ؤ→و · ئ→ی · أ/إ/آ→ا
 * + حذف تطویل (ـ) و اعراب + نیم‌فاصله→فاصله.
 * هم سمت کاربر و هم سمت دیتابیس (REPLACE تودرتو) نرمال می‌شود تا «ي» با «ی» همدیگر را پیدا کنند.
 */

import { sql, type SQL } from 'drizzle-orm';

export function normalizeFa(s: string | null | undefined): string {
  return String(s ?? '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ی')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ـ/g, '')
    .replace(/[ً-ٰٖ]/g, '')
    .replace(/‌/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * ستون متنی را در SQL نرمال می‌کند تا ILIKE با عبارت نرمال‌شده بخورد.
 * توجه: روی ستون تابع می‌سازد (seq scan) — برای جست‌وجوی ادمین با ilike درصدی
 * که از قبل ایندکس نمی‌خورد، هزینهٔ اضافه ندارد.
 */
export function normCol(col: SQL | unknown): SQL<string> {
  const c = col as SQL;
  // ي→ی · ك→ک · ة→ه · ؤ→و · ئ→ی · أ/إ/آ→ا (باید با normalizeFa هم‌خوان باشد)
  // chr(8204) = نیم‌فاصله (ZWNJ) → فاصله: «دهقان‌خانقاهی» با «دهقان خانقاهی» بخورد.
  return sql<string>`REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(${c}, 'ي', 'ی'), 'ك', 'ک'), 'ة', 'ه'), 'ؤ', 'و'), 'ئ', 'ی'), 'أ', 'ا'), 'إ', 'ا'), 'آ', 'ا'), chr(8204), ' ')`;
}

/**
 * عبارتِ «نامِ کاملِ» نرمال‌شده برای جست‌وجو روی هر دو ستونِ نام با هم.
 * چرا: کاربر معمولاً «علی رضایی» را یک‌جا تایپ می‌کند، نه دو بار جدا؛
 * پیش‌تر هر ستون جدا سنجیده می‌شد و چنین جست‌وجویی همیشه ۰ ردیف می‌داد.
 */
export function personNameExpr(first: SQL | unknown, last: SQL | unknown): SQL<string> {
  return normCol(sql`COALESCE(${first as SQL}, '') || ' ' || COALESCE(${last as SQL}, '')`);
}

/** عبارت کاربر را به توکن‌های نرمال‌شده می‌شکند («علی   رضایی» → ['علی','رضایی']). */
export function nameTokens(raw: string | null | undefined): string[] {
  return normalizeFa(raw)
    .split(' ')
    .map(t => t.trim())
    .filter(Boolean)
    .slice(0, 6);
}

/**
 * شرطِ جست‌وجوی «نام/نام‌خانوادگی» به هر ترتیبی.
 *
 * هر توکن باید در «نامِ کاملِ» نرمال‌شده باشد — یعنی:
 *   • «رضایی»            → پسوند/میانِ نام خانوادگی را هم پیدا می‌کند (رفتار قدیمِ %).
 *   • «علی رضایی»        → نام + نام خانوادگی با هم (قبلاً ۰ ردیف).
 *   • «رضایی علی»        → ترتیب برعکس هم مهم نیست.
 *   • «دهقان خانقاهی»    → با نیم‌فاصلهٔ دادهٔ کهن هم می‌خواند.
 *
 * خروجی null یعنی عبارت خالی است و شرطی نباید اضافه شود.
 */
export function fullNameCond(
  first: SQL | unknown,
  last: SQL | unknown,
  raw: string | null | undefined,
): SQL | null {
  const toks = nameTokens(raw);
  if (!toks.length) return null;
  const full = personNameExpr(first, last);
  const parts = toks.map(t => sql`${full} ILIKE ${`%${escapeLikeChars(t)}%`} ESCAPE '\\'`);
  return sql`(${sql.join(parts, sql` AND `)})`;
}

/** الگوی LIKE درصدی از روی عبارت خام کاربر (نرمال‌شده). */
export function faLikePattern(raw: string | null | undefined): string {
  return `%${escapeLikeChars(normalizeFa(raw))}%`;
}

/**
 * فرار کاراکتر‌های خاص LIKE (\\ ٪ _) — الگو همیشه با ESCAPE '\' استفاده شود
 * تا ورودی کاربر (مثلاً «٪» یا «_») معنای wildcard نگیرد.
 */
export function escapeLikeChars(s: string | null | undefined): string {
  return String(s ?? '').replace(/[\\%_]/g, m => `\\${m}`);
}

/**
 * تطبیق زیررشته‌ای نرمال‌شده برای فیلتر‌های کلاینتی/حافظه‌ای.
 * هر دو سمت نرمال می‌شوند تا «ي» با «ی» و «ك» با «ک» بخورد.
 * ارقام فارسی/عربی هم به انگلیسی برمی‌گردند تا جست‌وجوی کد ملی/پرسنلی/دانشجویی
 * با کیبورد فارسی (مثلاً «SA۰۱۲۵…») ردیف‌های ذخیره‌شدهٔ انگلیسی (SA0125…) را پیدا کند.
 * (فقط تطبیق بیشتر؛ دادهٔ ذخیره‌شده دست‌نخورده می‌ماند.)
 */
export function faIncludes(haystack: string | null | undefined, needle: string | null | undefined): boolean {
  const n = toEnDigits(normalizeFa(needle));
  if (!n) return true;
  return toEnDigits(normalizeFa(haystack)).includes(n);
}

/**
 * تطبیقِ چندتوکنیِ نرمال‌شده — **ترتیب توکن‌ها مهم نیست**.
 * هم‌رفتار با `fullNameCond` سمت SQL، برای فیلتر‌های کلاینتی (فهرستِ آماده در مرورگر).
 * مثال: `faAllTokens('علی خضرلو', 'خضرلو علی') === true`.
 */
export function faAllTokens(
  haystack: string | null | undefined,
  needle: string | null | undefined,
): boolean {
  const toks = nameTokens(needle);
  if (!toks.length) return true;
  const hay = toEnDigits(normalizeFa(haystack));
  return toks.every(t => hay.includes(toEnDigits(t)));
}

/**
 * تبدیل ارقام فارسی (۰-۹) و عربی (٠-٩) به انگلیسی (0-9).
 * کاربرد: شناسه‌های ورود (کد ملی/پرسنلی/دانشجویی) و گذرواژه — کاربر گاهی با
 * کیبورد فارسی تایپ می‌کند و بدون این تبدیل، جست‌وجو ۰ ردیف برمی‌گرداند و
 * ورود اول شکست می‌خورد («بعضاً باید دوباره کد/رمز بزنی»).
 */
export function toEnDigits(s: string | null | undefined): string {
  return String(s ?? '')
    .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
}
