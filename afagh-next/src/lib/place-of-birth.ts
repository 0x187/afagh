import { normalizeFa } from './persian-search';

const UNKNOWN_BIRTH_VALUES = new Set(['', '-', '—', 'نامشخص', 'نامعلوم']);

function cleanPlace(value: string | null | undefined): string {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!text || UNKNOWN_BIRTH_VALUES.has(normalizeFa(text))) return '';
  return text;
}

/**
 * نمایش محل تولد در پرونده و کارنامه.
 *
 * ریشهٔ باگ واقعی: `users.placeOfBirth` در مهاجرت قدیمی از قالب
 * «استان - شهر» ساخته می‌شد و وقتی شهر تولد خالی بود، محل صدور به‌جای شهر
 * می‌نشست؛ نتیجه رشته‌هایی مثل «آذربایجان غربی - تهران» بود. دادهٔ
 * ساختاریافتهٔ خودِ دانشجو (`students.birthProvince` / `birthCity`) منبع
 * دقیق‌تری است و باید بر مقدار legacy کاربر اولویت داشته باشد. اگر استان و
 * شهر یکی باشند فقط یک‌بار نمایش داده می‌شود.
 */
export function placeOfBirthDisplay(
  province: string | null | undefined,
  city: string | null | undefined,
  fallback?: string | null,
): string {
  const p = cleanPlace(province);
  const c = cleanPlace(city);
  if (p && c) return normalizeFa(p) === normalizeFa(c) ? c : `${p} - ${c}`;
  if (c) return c;
  if (p) return p;
  return cleanPlace(fallback);
}
