/**
 * هستهٔ خالص ماژول آزمون آنلاین — بدون DB، بدون Next.
 *
 * چرا خالص: همان منطقی که پول و نمره را تعیین می‌کند باید بدون دیتابیس و
 * بدون مرورگر قابل تست باشد (الگوی `exam-core.ts`). هر تغییر این‌جا باید
 * با `tests/online-exam-core.test.ts` قفل شود.
 *
 * قواعد ثابت:
 *   · زمان فقط از سرور؛ `computeExamWindow` تنها مرجع `expiresAt` است.
 *   · تصادفی‌سازی با seed قطعی است تا ترتیب هر تلاش بازتولیدپذیر بماند.
 *   · نمرهٔ منفی فقط وقتی اعمال می‌شود که پاسخ داده شده باشد.
 *   · نمرهٔ کل هرگز منفی گزارش نمی‌شود (کف صفر).
 */
import type {
  AttemptAggregate, AttemptStatus, ExamWindow, ExamWindowInput, GradingMethod,
  PartialCreditMode, ReviewItem, ReviewMatrix, ReviewPhase, ScoredQuestion,
} from '@/lib/online-exam-types';

// ─────────────────────────── زمان ───────────────────────────

/**
 * پنجرهٔ یک تلاش: `min(start + duration×extra, exam.endAt)`.
 * grace فقط برای تحمل قطعی شبکه است و هرگز به «زمان پاسخ‌دهی» اضافه نمی‌شود.
 */
export function computeExamWindow(input: ExamWindowInput): ExamWindow {
  const extra = Math.max(0, input.extraTimePercent ?? 0);
  const durationMs = Math.max(0, input.durationMinutes) * 60_000 * (1 + extra / 100);
  const softEnd = new Date(input.startedAt.getTime() + durationMs);
  const hardEnd = input.endAt ?? null;
  const expiresAt = hardEnd && hardEnd.getTime() < softEnd.getTime() ? hardEnd : softEnd;
  const grace = Math.max(0, input.graceSeconds ?? 0);
  return {
    expiresAt,
    graceEndsAt: new Date(expiresAt.getTime() + grace * 1000),
    hardEndAt: hardEnd,
  };
}

/** سقف مجاز درصد زمان اضافه (تسهیلات آموزشی). */
export const MAX_EXTRA_TIME_PERCENT = 100;

/**
 * درصد زمان اضافه را به بازهٔ مجاز ۰..۱۰۰ صحیح محدود می‌کند.
 * ورودی نامعتبر/منفی/NaN ⇒ ۰ (هیچ‌گاه زمان آزمون را افزایش نمی‌دهد).
 */
export function clampExtraTimePercent(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(MAX_EXTRA_TIME_PERCENT, Math.floor(n));
}

/** میلی‌ثانیهٔ باقی‌مانده تا پایان پاسخ‌دهی (نه grace). */
export function remainingMs(now: Date, window: Pick<ExamWindow, 'expiresAt'>): number {
  return Math.max(0, window.expiresAt.getTime() - now.getTime());
}

/** آیا در مهلت تحمل شبکه هستیم؟ (پاسخ‌های پس از این لحظه رد می‌شوند) */
export function isAnswerAccepted(now: Date, window: Pick<ExamWindow, 'graceEndsAt'>): boolean {
  return now.getTime() <= window.graceEndsAt.getTime();
}

// ─────────────────────── تصادفی‌سازی قطعی ───────────────────────

/** FNV-1a 32-bit — برای تبدیل seed رشته‌ای به عدد. */
export function hashSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** PRNG کوچک و قطعی (mulberry32). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher–Yates با seed — همان seed ⇒ همان ترتیب. */
export function shuffleWithSeed<T>(items: readonly T[], seed: string): T[] {
  const rnd = mulberry32(hashSeed(seed));
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const a = out[i] as T;
    const b = out[j] as T;
    out[i] = b;
    out[j] = a;
  }
  return out;
}

// ─────────────────── نرمال‌سازی پاسخ فارسی ───────────────────

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/**
 * نرمال‌سازی برای مقایسهٔ پاسخ کوتاه/عددی:
 * ی و ک عربی، همزه‌ها، اعراب، کشیده، نیم‌فاصله، ارقام فارسی/عربی،
 * نشانه‌های نگارشی و فاصله‌های تکراری.
 */
export function normalizeAnswerText(input: string | null | undefined): string {
  if (!input) return '';
  return input
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[ۀة]/g, 'ه')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ی')
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[\u200c\u200e\u200f\u202a-\u202e\ufeff]/g, ' ')
    .replace(/[۰-۹]/g, d => String(FA_DIGITS.indexOf(d)))
    .replace(/[٠-٩]/g, d => String(AR_DIGITS.indexOf(d)))
    .replace(/[.,،؛;:!?؟"'«»()\[\]{}]/g, ' ')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** عدد را از ورودی فارسی/عربی/هزارگان جدا می‌کند؛ NaN ⇒ null. */
export function parseNumericAnswer(raw: string | number | null | undefined): number | null {
  if (raw == null) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const cleaned = raw
    .replace(/[۰-۹]/g, d => String(FA_DIGITS.indexOf(d)))
    .replace(/[٠-٩]/g, d => String(AR_DIGITS.indexOf(d)))
    .replace(/[٬,]/g, '')
    .replace(/٫/g, '.')
    .replace(/\s+/g, '')
    .trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

// ─────────────────────────── تصحیح ───────────────────────────

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

const sameSet = (a: readonly string[], b: readonly string[]): boolean => {
  if (a.length !== b.length) return false;
  const sa = [...a].sort();
  const sb = [...b].sort();
  return sa.every((v, i) => v === sb[i]);
};

export interface ChoiceScoreInput {
  multiple: boolean;
  correctLabels: readonly string[];
  selected: readonly string[];
  score: number;
  negativeScore?: number;
  partialCreditMode?: PartialCreditMode;
}

/**
 * چندگزینه‌ای. سه حالت چندپاسخ:
 *   ALL_OR_NOTHING → مجموعهٔ دقیق
 *   PER_CORRECT    → نسبت گزینه‌های درست انتخاب‌شده (بدون جریمهٔ غلط)
 *   PROPORTIONAL   → (درست − غلط) / تعداد درست، کف صفر
 */
export function scoreChoice(input: ChoiceScoreInput): { score: number; correct: boolean | null } {
  const score = Math.max(0, input.score);
  const negative = Math.max(0, input.negativeScore ?? 0);
  const selected = [...new Set(input.selected)];
  if (selected.length === 0) return { score: 0, correct: null };

  if (!input.multiple) {
    const ok = selected.length === 1 && input.correctLabels.includes(selected[0] as string);
    return { score: ok ? round2(score) : round2(-negative), correct: ok };
  }

  const correct = new Set(input.correctLabels);
  const correctPicked = selected.filter(s => correct.has(s)).length;
  const wrongPicked = selected.length - correctPicked;
  const total = correct.size;
  if (total === 0) return { score: 0, correct: null };

  const mode = input.partialCreditMode ?? 'PROPORTIONAL';
  const ratio = mode === 'ALL_OR_NOTHING'
    ? (sameSet(selected, input.correctLabels) ? 1 : 0)
    : mode === 'PER_CORRECT'
      ? correctPicked / total
      : clamp01((correctPicked - wrongPicked) / total);

  if (ratio === 1) return { score: round2(score), correct: true };
  if (ratio === 0 && negative > 0) return { score: round2(-negative), correct: false };
  // حالت نسبی با نمرهٔ منفی: هر گزینهٔ غلط انتخاب‌شده متناسب با سهمش جریمه می‌دهد،
  // نه فقط وقتی نسبت دقیقاً صفر شود.
  if (mode === 'PROPORTIONAL' && negative > 0 && wrongPicked > 0) {
    const penalty = negative * (wrongPicked / total);
    return { score: round2(Math.max(-negative, score * ratio - penalty)), correct: false };
  }
  return { score: round2(score * ratio), correct: false };
}

/** درست/غلط — پاسخ خالی نمرهٔ منفی نمی‌گیرد. */
export function scoreTrueFalse(input: {
  correct: boolean;
  answer: boolean | string | null | undefined;
  score: number;
  negativeScore?: number;
}): { score: number; correct: boolean | null } {
  const raw = input.answer;
  if (raw == null || raw === '') return { score: 0, correct: null };
  const normalized = typeof raw === 'boolean' ? raw : normalizeAnswerText(String(raw));
  const answered = typeof normalized === 'boolean'
    ? normalized
    : ['true', '1', 'درست', 'صحیح', 'بله'].includes(normalized);
  const ok = answered === input.correct;
  const score = Math.max(0, input.score);
  const negative = Math.max(0, input.negativeScore ?? 0);
  return { score: ok ? round2(score) : round2(-negative), correct: ok };
}

/** عددی با تلورانس؛ ورودی فارسی/هزارگان پذیرفته می‌شود. */
export function scoreNumeric(input: {
  accepted: readonly number[];
  tolerance: number;
  answer: string | number | null | undefined;
  score: number;
  negativeScore?: number;
}): { score: number; correct: boolean | null } {
  const value = parseNumericAnswer(input.answer);
  if (value == null) return { score: 0, correct: null };
  const tol = Math.max(0, input.tolerance);
  const ok = input.accepted.some(a => Math.abs(a - value) <= tol + 1e-9);
  const score = Math.max(0, input.score);
  const negative = Math.max(0, input.negativeScore ?? 0);
  return { score: ok ? round2(score) : round2(-negative), correct: ok };
}

/**
 * پاسخ کوتاه: تطبیق نرمال‌شده با پشتیبانی `*` (هر رشته‌ای).
 * مثال: «متد*» هم «متدولوژی» را می‌گیرد هم «متد».
 */
export function scoreShortAnswer(input: {
  accepted: readonly string[];
  answer: string | null | undefined;
  score: number;
  caseSensitive?: boolean;
  negativeScore?: number;
}): { score: number; correct: boolean | null } {
  const prep = (s: string) => (input.caseSensitive ? s.trim() : normalizeAnswerText(s));
  const given = prep(input.answer ?? '');
  if (!given) return { score: 0, correct: null };

  const toRegex = (pattern: string): RegExp => {
    const escaped = prep(pattern).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\*/g, '.*');
    return new RegExp(`^${escaped}$`, 'u');
  };

  const ok = input.accepted.some(a => toRegex(a).test(given));
  const score = Math.max(0, input.score);
  const negative = Math.max(0, input.negativeScore ?? 0);
  return { score: ok ? round2(score) : round2(-negative), correct: ok };
}

/** جورکردن — نمرهٔ جزئی به نسبت جفت‌های درست. */
export function scoreMatching(input: {
  pairs: Readonly<Record<string, string>>;
  answer: Readonly<Record<string, string>> | null | undefined;
  score: number;
  negativeScore?: number;
}): { score: number; correct: boolean | null } {
  const keys = Object.keys(input.pairs);
  if (keys.length === 0) return { score: 0, correct: null };
  const answer = input.answer ?? {};
  const answered = keys.filter(k => (answer[k] ?? '') !== '').length;
  if (answered === 0) return { score: 0, correct: null };

  const hits = keys.filter(k => normalizeAnswerText(answer[k]) === normalizeAnswerText(input.pairs[k])).length;
  const ratio = hits / keys.length;
  const score = Math.max(0, input.score);
  const negative = Math.max(0, input.negativeScore ?? 0);
  const finalScore = negative > 0
    ? Math.max(-negative, score * ratio - negative * (1 - ratio))
    : score * ratio;
  return { score: round2(finalScore), correct: ratio === 1 };
}

/** مرتب‌سازی — نمرهٔ جزئی به نسبت جایگاه‌های درست. */
export function scoreOrdering(input: {
  order: readonly string[];
  answer: readonly string[] | null | undefined;
  score: number;
  negativeScore?: number;
}): { score: number; correct: boolean | null } {
  const total = input.order.length;
  if (total === 0) return { score: 0, correct: null };
  const answer = input.answer ?? [];
  if (answer.length === 0) return { score: 0, correct: null };

  let hits = 0;
  for (let i = 0; i < total; i++) if (answer[i] === input.order[i]) hits++;
  const ratio = hits / total;
  const score = Math.max(0, input.score);
  const negative = Math.max(0, input.negativeScore ?? 0);
  const finalScore = negative > 0
    ? Math.max(-negative, score * ratio - negative * (1 - ratio))
    : score * ratio;
  return { score: round2(finalScore), correct: ratio === 1 };
}

// ─────────────────────── جمع نمرهٔ تلاش ───────────────────────

/** جمع نمرهٔ یک تلاش؛ سؤال دستی، کل را «ناتمام» نگه می‌دارد. */
export function aggregateAttempt(items: readonly ScoredQuestion[]): AttemptAggregate {
  let score = 0;
  let max = 0;
  let needsManual = false;
  for (const q of items) {
    max += q.max;
    if (q.score == null || q.needsManual) needsManual = true;
    else score += q.score;
  }
  const total = round2(Math.max(0, score));
  const maximum = round2(max);
  return {
    score: total,
    max: maximum,
    percentage: maximum > 0 ? round2((total / maximum) * 100) : 0,
    needsManual,
    autoComplete: !needsManual,
  };
}

/** روش نمرهٔ چند تلاش (مودل): بالاترین/میانگین/اولین/آخرین. */
export function pickAttemptScore(
  method: GradingMethod,
  scores: readonly (number | null | undefined)[],
): number | null {
  const valid = scores.filter((s): s is number => typeof s === 'number' && Number.isFinite(s));
  if (valid.length === 0) return null;
  if (method === 'HIGHEST') return round2(Math.max(...valid));
  if (method === 'AVERAGE') return round2(valid.reduce((a, b) => a + b, 0) / valid.length);
  if (method === 'FIRST') return round2(valid[0] as number);
  return round2(valid[valid.length - 1] as number);
}

// ─────────────────────── ماشین حالت تلاش ───────────────────────

const TRANSITIONS: Readonly<Record<AttemptStatus, readonly AttemptStatus[]>> = {
  CREATED: ['IN_PROGRESS', 'VOIDED'],
  // ارسالِ خودکارِ بدون سؤال دستی مستقیماً IN_PROGRESS → GRADED می‌رود (submitCore).
  IN_PROGRESS: ['SUBMITTING', 'SUBMITTED', 'GRADED', 'VOIDED'],
  SUBMITTING: ['SUBMITTED', 'IN_PROGRESS', 'VOIDED'],
  SUBMITTED: ['GRADING', 'GRADED', 'VOIDED'],
  GRADING: ['GRADED', 'VOIDED'],
  GRADED: ['PUBLISHED', 'VOIDED'],
  PUBLISHED: [],
  VOIDED: [],
};

export function canTransition(from: AttemptStatus, to: AttemptStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** تلاش قابل ویرایش است؟ (تنها IN_PROGRESS) */
export function isAttemptEditable(status: AttemptStatus): boolean {
  return status === 'IN_PROGRESS';
}

/** وضعیت‌های پایانی — دیگر هیچ اکشنی نمی‌پذیرند. */
export function isTerminalStatus(status: AttemptStatus): boolean {
  return status === 'PUBLISHED' || status === 'VOIDED';
}

// ─────────────────────── ماتریس بازخورد ───────────────────────

/**
 * آیا قلم مشخصی از بازخورد در این مرحله قابل نمایش است؟
 * نبودِ ماتریس ⇒ هیچ‌چیز (fail-closed)؛ سیاست پیش‌فرض در لایهٔ نمایش است.
 */
export function isReviewVisible(
  matrix: ReviewMatrix | null | undefined,
  phase: ReviewPhase,
  item: ReviewItem,
): boolean {
  if (!matrix) return false;
  return (matrix[phase] ?? []).includes(item);
}

/**
 * مرحلهٔ بازخورد برای برگهٔ بازبینی دانشجو:
 *   immediate → پس از ارسال تا پایان پنجرهٔ آزمون (endAt)
 *   open      → پس از پایان پنجره تا بسته‌شدن آزمون
 *   closed    → پس از بسته‌شدن/آرشیو شدن آزمون
 */
export function reviewPhaseOf(input: {
  examStatus: string;
  endAt: Date | string | null;
  now?: Date | number;
}): 'immediate' | 'open' | 'closed' {
  const nowT = input.now instanceof Date
    ? input.now.getTime()
    : (typeof input.now === 'number' ? input.now : Date.now());
  if (input.examStatus === 'CLOSED' || input.examStatus === 'ARCHIVED') return 'closed';
  if (input.endAt != null && nowT >= new Date(input.endAt).getTime()) return 'open';
  return 'immediate';
}
