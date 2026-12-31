/**
 * آماده‌سازی سؤال برای نمایش به دانشجو — خالص و قابل تست.
 *
 * مهم‌ترین وظیفه: **هیچ کلید پاسخی** به کلاینت نرود. snapshot کامل (با
 * answerKey/isCorrect/matchKey) فقط در DB می‌ماند؛ این‌جا نسخهٔ بی‌خطر
 * ساخته می‌شود و نقشهٔ نمایش (ترتیب گزینه‌ها، اهداف جورکردن) برمی‌گردد.
 */
import { shuffleWithSeed } from '@/lib/online-exam-core';
import type { QuestionSnapshot, StudentAnswer } from '@/lib/online-exam-types';

export interface StudentOption { label: string; body: string }
export interface StudentTarget { id: string; body: string }

export interface StudentQuestion {
  id: number;
  order: number;
  type: string;
  stem: string;
  stemFormat?: string;
  score: number;
  options: StudentOption[];
  targets?: StudentTarget[];
  media?: { key: string; name?: string }[];
}

export interface RenderMap {
  optionOrder?: string[];
  targets?: StudentTarget[];
  /** targetId → متن راست (برای تبدیل پاسخ دانشجو در زمان تصحیح) */
  targetKey?: Record<string, string>;
}

export interface PrepareOptions {
  shuffleOptions: boolean;
  seed: string;
}

/** نقشهٔ نمایش همین تلاش: ترتیب گزینه‌ها و اهداف جورکردن. */
export function buildRenderMap(snapshot: QuestionSnapshot, opts: PrepareOptions): RenderMap {
  const labels = (snapshot.options ?? []).map(o => o.label);

  if (snapshot.type === 'MATCHING') {
    const rights = [...new Set((snapshot.options ?? []).map(o => o.matchKey ?? '').filter(Boolean))];
    const shuffled = shuffleWithSeed(rights, `${opts.seed}:targets`);
    const targets = shuffled.map((body, i) => ({ id: `T${i + 1}`, body }));
    const targetKey: Record<string, string> = {};
    targets.forEach(t => { targetKey[t.id] = t.body; });
    return {
      optionOrder: opts.shuffleOptions ? shuffleWithSeed(labels, `${opts.seed}:opts`) : labels,
      targets,
      targetKey,
    };
  }

  if (snapshot.type === 'ORDERING') {
    // ترتیب درست هرگز به این شکل نمایش داده نمی‌شود؛ همیشه به‌هم‌ریخته است.
    return { optionOrder: shuffleWithSeed(labels, `${opts.seed}:order`) };
  }

  if (snapshot.type === 'MCQ_SINGLE' || snapshot.type === 'MCQ_MULTI' || snapshot.type === 'TRUE_FALSE') {
    return { optionOrder: opts.shuffleOptions ? shuffleWithSeed(labels, `${opts.seed}:opts`) : labels };
  }

  return {};
}

/** نسخهٔ بی‌خطر سؤال برای کلاینت — بدون isCorrect/matchKey/answerKey/explanation. */
export function sanitizeQuestion(snapshot: QuestionSnapshot, render: RenderMap): Omit<StudentQuestion, 'id' | 'order' | 'score'> {
  const byLabel = new Map((snapshot.options ?? []).map(o => [o.label, o.body]));
  const order = render.optionOrder ?? (snapshot.options ?? []).map(o => o.label);
  const options: StudentOption[] = order
    .map(label => ({ label, body: byLabel.get(label) ?? '' }))
    .filter(o => o.body !== '');

  return {
    type: snapshot.type,
    stem: snapshot.stem,
    stemFormat: snapshot.stemFormat,
    options,
    ...(snapshot.media?.length ? { media: snapshot.media } : {}),
    ...(snapshot.type === 'MATCHING' && render.targets ? { targets: render.targets } : {}),
  };
}

/** پاسخ خالی/بی‌اثر؟ (برای شمارش «پاسخ‌داده‌شده» و ارسال) */
export function isAnswerEmpty(answer: StudentAnswer | null | undefined): boolean {
  if (!answer) return true;
  switch (answer.kind) {
    case 'CHOICE': return answer.selected.length === 0;
    case 'TEXT': return answer.text.trim() === '';
    case 'NUMERIC': return answer.value.trim() === '';
    case 'MATCH': return Object.values(answer.pairs).every(v => !v);
    case 'ORDER': return answer.order.length === 0;
    case 'FILE': {
      const f = answer as { fileId?: string; files?: { id: string; name: string }[]; text?: string };
      const hasFiles = (f.files?.length ?? 0) > 0 || Boolean(f.fileId);
      const hasText = Boolean(f.text && f.text.trim());
      return !hasFiles && !hasText;
    }
    default: return true;
  }
}

const MAX_TEXT = 20_000;

/** اعتبارسنجی سبک شکل پاسخ و سقف حجم (دفاع اول در برابر payload مخرب). */
export function isValidAnswerShape(answer: unknown): answer is StudentAnswer {
  if (!answer || typeof answer !== 'object') return false;
  const a = answer as Record<string, unknown>;
  switch (a.kind) {
    case 'CHOICE':
      return Array.isArray(a.selected) && a.selected.length <= 20 && a.selected.every(x => typeof x === 'string' && x.length <= 20);
    case 'TEXT':
      return typeof a.text === 'string' && a.text.length <= MAX_TEXT;
    case 'NUMERIC':
      return typeof a.value === 'string' && a.value.length <= 64;
    case 'MATCH': {
      if (!a.pairs || typeof a.pairs !== 'object') return false;
      const entries = Object.entries(a.pairs as Record<string, unknown>);
      return entries.length <= 50 && entries.every(([k, v]) => k.length <= 20 && typeof v === 'string' && v.length <= 200);
    }
    case 'ORDER':
      return Array.isArray(a.order) && a.order.length <= 100 && a.order.every(x => typeof x === 'string' && x.length <= 20);
    case 'FILE': {
      if (typeof a.text === 'string' && a.text.length > MAX_TEXT) return false;
      if (typeof a.fileId === 'string') return a.fileId.length <= 200;
      if (Array.isArray(a.files)) {
        return a.files.length <= 5 && a.files.every(f => {
          if (!f || typeof f !== 'object') return false;
          const o = f as Record<string, unknown>;
          return typeof o.id === 'string' && o.id.length <= 200
            && typeof o.name === 'string' && o.name.length <= 200;
        });
      }
      return typeof a.text === 'string';
    }
    case 'NONE':
      return true;
    default:
      return false;
  }
}

/**
 * تبدیل پاسخ جورکردن از «شناسهٔ هدف» به «متن راست» پیش از تصحیح.
 * دانشجو T2 می‌فرستد؛ کلید با متن راست مقایسه می‌شود.
 */
export function resolveMatchAnswer(
  answer: StudentAnswer | null | undefined,
  render: RenderMap,
): StudentAnswer | null {
  if (!answer || answer.kind !== 'MATCH') return answer ?? null;
  const map = render.targetKey ?? {};
  const pairs: Record<string, string> = {};
  for (const [left, targetId] of Object.entries(answer.pairs)) {
    pairs[left] = map[targetId] ?? targetId;
  }
  return { kind: 'MATCH', pairs };
}


/**
 * آیا نمرهٔ این تلاش به دانشجو نشان داده می‌شود؟ (سیاست resultPolicy)
 *   IMMEDIATE / AFTER_SUBMIT → به‌محض ثبت
 *   AFTER_CLOSE             → پس از بسته‌شدن آزمون یا انتشار نتیجه
 *   AFTER_PUBLISH           → فقط پس از انتشار نتیجه توسط استاد
 *   NEVER                   → هرگز (فقط کارنامه)
 */
export function isResultVisible(
  policy: string,
  examStatus: string,
  attemptStatus: string,
  submittedAt: Date | null,
): boolean {
  if (!submittedAt) return false;
  const graded = attemptStatus === 'GRADED' || attemptStatus === 'PUBLISHED';
  switch (policy) {
    case 'IMMEDIATE':
    case 'AFTER_SUBMIT':
      return true;
    case 'AFTER_CLOSE':
      return examStatus === 'CLOSED' || attemptStatus === 'PUBLISHED';
    case 'AFTER_PUBLISH':
      return attemptStatus === 'PUBLISHED';
    case 'NEVER':
      return false;
    default:
      return false;
  }
}
