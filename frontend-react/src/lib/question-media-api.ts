// ═══ Question-bank media (parity cluster 6) ═══
// Professor-only image upload (jpg/png/webp ≤2MB, magic-byte checked on the
// server); keys live in the archive as exam-media/<staffId>/<uuid>.<ext> and
// are served back through the app, never as external links.

export type QuestionMediaItem = { key: string; name?: string };

export const MAX_QUESTION_MEDIA_ITEMS = 8;

export function questionMediaUrl(key: string): string {
  return `/api/v2/exam/media-file?key=${encodeURIComponent(key)}`;
}

export async function uploadQuestionImage(file: File): Promise<QuestionMediaItem> {
  const form = new FormData();
  form.set('file', file);
  const res = await fetch('/api/v2/admin/question-bank/media', {
    method: 'POST',
    credentials: 'same-origin',
    body: form,
  });
  const payload = (await res.json().catch(() => null)) as
    | { ok?: boolean; error?: string; key?: string; name?: string }
    | null;
  if (!res.ok || !payload?.ok || !payload.key) {
    throw new Error(payload?.error ?? `بارگذاری تصویر ناموفق بود (${res.status})`);
  }
  return { key: payload.key, name: payload.name };
}
