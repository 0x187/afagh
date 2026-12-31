/**
 * برچسب‌های فارسی گزینه‌ها در رابط کاربری (الف، ب، ج، د، ه، و، ز، ح)
 * در برابر کلیدهای کاننیک A..H که در بانک و تصحیح ذخیره می‌شوند.
 *
 * ذخیرهٔ داخلی همچنان A..H است تا سؤال‌های قدیمی و موتور تصحیح دست‌نخورده بمانند؛
 * تنها نمایش و ورودی استاد به حروف فارسی تبدیل می‌شود و هر دو فرمت پذیرفته می‌شود.
 */
import { norm } from '@/lib/migration/normalize';

export const PERSIAN_OPTION_LETTERS = ['الف', 'ب', 'ج', 'د', 'ه', 'و', 'ز', 'ح'] as const;
export const CANONICAL_OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;
/** حداکثر تعداد گزینه در موتور طرح سؤال و قالب (الف تا ح). */
export const MAX_AUTHORING_OPTIONS = 8;

const TOKEN_TO_INDEX: Record<string, number> = {
  a: 0, b: 1, c: 2, d: 3, e: 4, f: 5, g: 6, h: 7,
  'الف': 0, 'آ': 0, 'أ': 0, 'إ': 0, 'ا': 0, 'ب': 1, 'ج': 2, 'د': 3,
  'ه': 4, 'هـ': 4, 'و': 5, 'ز': 6, 'ح': 7,
  '1': 0, '2': 1, '3': 2, '4': 3, '5': 4, '6': 5, '7': 6, '8': 7,
};

/** «الف» / «هـ» / «A» / «۱» → 0..7؛ نامعتبر → -1 */
export function canonicalOptionIndex(token: string): number {
  // پرانتز/براکت/نقطه/خط‌تیره/ط (ـ) انتهایی حذف می‌شوند تا «الف)» و «جـ» هم شناسه شوند
  const t = norm(token).toLowerCase().replace(/[.\s()[\]ـ]/g, '');
  return TOKEN_TO_INDEX[t] ?? -1;
}

/** کلید کاننیک بانک → حرف فارسی برای نمایش (TRUE/FALSE و … دست‌نخورده می‌ماند) */
export function optionLabelFa(label: string): string {
  const i = CANONICAL_OPTION_LETTERS.indexOf(label.trim().toUpperCase() as typeof CANONICAL_OPTION_LETTERS[number]);
  return i >= 0 ? (PERSIAN_OPTION_LETTERS[i] ?? label) : label;
}

/** اندیس صفرمبنا → حرف فارسی گزینه */
export function optionLabelByIndexFa(index: number): string {
  return PERSIAN_OPTION_LETTERS[index] ?? String(index + 1);
}

/** جداکننده‌های کلید: کاما/ویرگول/میان‌خط عمودی/سمی‌کالن/اسلش + « و » عطفی («الف و ب») */
function splitAnswerKeyTokens(input: string): string[] {
  return input.split(/[,|،;/]+/)
    .flatMap(t => t.split(/\s+و\s+/))
    .map(x => x.trim())
    .filter(Boolean);
}

/** ورودی استاد («الف,ب»، «الف و ب»، «A,B» یا «1,2») → کلید کاننیک «A,B»؛ توکن نامعتبر بی‌صدا حذف و تکرار یک‌بار می‌آید */
export function parseAnswerKeyToCanonical(input: string): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of splitAnswerKeyTokens(input)) {
    const i = canonicalOptionIndex(t);
    if (i < 0) continue;
    const letter = CANONICAL_OPTION_LETTERS[i] as string;
    if (seen.has(letter)) continue;
    seen.add(letter);
    out.push(letter);
  }
  return out.join(',');
}

/** پارس سخت‌گیرانهٔ کلید با پیام خطای صریح برای حرف نامعتبر */
export type ParsedAnswerKey =
  | { ok: true; key: string }
  | { ok: false; error: string };

export function parseAnswerKeyStrict(input: string): ParsedAnswerKey {
  const tokens = splitAnswerKeyTokens(input);
  if (tokens.length === 0) return { ok: false, error: 'کلید خالی است؛ مثلاً الف یا الف,ب.' };
  const unknown = tokens.find(t => canonicalOptionIndex(t) < 0);
  if (unknown) {
    return { ok: false, error: `حرف نامعتبر «${unknown}» در کلید؛ حروف مجاز گزینه‌ها: الف تا ح.` };
  }
  return { ok: true, key: parseAnswerKeyToCanonical(input) };
}

/** کلید کاننیک («A,B» یا ['A','B']) → نمایش فارسی «الف,ب» */
export function formatAnswerKeyFa(key: string | readonly string[]): string {
  const parts = Array.isArray(key) ? key : String(key).split(/[,|،;]+/);
  return parts.map(x => optionLabelFa(x.trim())).filter(Boolean).join(',');
}
