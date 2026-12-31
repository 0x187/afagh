/**
 * اعتبارسنجی تصاویر پیوستِ بانک سؤال (mediaJson) و قفل آن‌ها در snapshot.
 * کلیدها فقط از آرشیو امن اپ (`/api/exam/file`) سرو می‌شوند؛ لینک خارجی پذیرفته نمی‌شود.
 */
export const MEDIA_KEY_RE = /^exam-media\/(\d+)\/[A-Za-z0-9._-]+\.(jpg|jpeg|png|webp)$/;

export interface QuestionMediaItem {
  key: string;
  name?: string;
}

export function normalizeQuestionMedia(raw: unknown): QuestionMediaItem[] {
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : (raw as { items?: unknown }).items;
  if (!Array.isArray(list)) return [];
  const out: QuestionMediaItem[] = [];
  for (const x of list.slice(0, 8)) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    const key = typeof o.key === 'string' ? o.key : '';
    if (!MEDIA_KEY_RE.test(key)) continue;
    out.push({ key, name: typeof o.name === 'string' ? o.name.slice(0, 160) : undefined });
  }
  return out;
}
