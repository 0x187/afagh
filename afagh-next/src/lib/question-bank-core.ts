/**
 * ═══════════════════════════════════════════════════════════════════════
 *  اعتبارسنجی و نرمالسازیٔ سؤالِ بانک — هستهٔ خالص (بدون DB / بدون Next)
 *
 *  پیش از این داخل `app/admin/question-bank/actions.ts` بود و چون فایل
 *  «use server» فقط اکشنِ async صادر میکند، قابلِ استفاده در مسیرِ
 *  «ایجاد سؤال داخل آزمون» نبود. جداسازی آن را قابلِ تست و همگانی کرد:
 *  هر جا سؤالی وارد بانک میشود، Same قواعدِ نوع/گزینه/کلید اعمال میشود.
 * ═══════════════════════════════════════════════════════════════════════
 */
import type { AnswerKey, QuestionType } from './online-exam-types';

export const BANK_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
export const BANK_TYPES: QuestionType[] = [
  'MCQ_SINGLE', 'MCQ_MULTI', 'TRUE_FALSE', 'SHORT_ANSWER', 'NUMERICAL', 'MATCHING', 'ORDERING',
  'ESSAY', 'DESCRIPTION',
];

export interface BankOptionInput {
  body: string;
  isCorrect?: boolean;
  matchKey?: string | null;
}

export interface BankQuestionInput {
  id?: number;
  courseId?: number | null;
  type: QuestionType;
  stem: string;
  score: number;
  negativeScore?: number;
  difficulty?: number | null;
  topicTags?: string | null;
  explanation?: string | null;
  status?: 'DRAFT' | 'APPROVED' | 'RETIRED';
  options?: BankOptionInput[];
  answerKey?: AnswerKey | null;
  mediaJson?: unknown;
}

export type NormalizedBankQuestion = {
  ok: true;
  type: QuestionType;
  options: { label: string; body: string; isCorrect: boolean; matchKey: string | null }[];
  key: AnswerKey | null;
} | { ok: false; error: string };

/**
 * اعتبارسنجی و ساخت کلید نهایی — هیچ کلیدی از کلاینت بیبررسی ذخیره نمیشود.
 * (منتقلشده از question-bank/actions.ts بدون تغییر رفتار)
 */
export function normalizeBankQuestion(input: BankQuestionInput): NormalizedBankQuestion {
  const type = input.type;
  if (!BANK_TYPES.includes(type)) return { ok: false, error: 'نوع سؤال پشتیبانی نمی‌شود.' };
  const stem = (input.stem ?? '').trim();
  if (stem.length < 3) return { ok: false, error: 'صورت سؤال باید حداقل ۳ نویسه باشد.' };
  if (stem.length > 5000) return { ok: false, error: 'صورت سؤال بیش از ۵۰۰۰ نویسه است.' };

  const score = Number(input.score);
  if (!Number.isFinite(score) || score < 0 || score > 1000) return { ok: false, error: 'بارم نامعتبر است.' };
  const negative = Math.max(0, Number(input.negativeScore ?? 0) || 0);
  void negative; // همان رفتارِ قبل: منفی سازی پاک میشود و ذخیره نمیشود

  const rawOptions = (input.options ?? [])
    .map(o => ({ body: String(o.body ?? '').trim(), isCorrect: Boolean(o.isCorrect), matchKey: (o.matchKey ?? '').trim() || null }))
    .filter(o => o.body !== '');
  if (rawOptions.length > 8) return { ok: false, error: 'حداکثر ۸ گزینه مجاز است.' };

  if (type === 'MCQ_SINGLE' || type === 'MCQ_MULTI') {
    if (rawOptions.length < 2) return { ok: false, error: 'حداقل دو گزینه لازم است.' };
    const correct = rawOptions.filter(o => o.isCorrect).length;
    if (correct === 0) return { ok: false, error: 'حداقل یک گزینه باید درست باشد.' };
    if (type === 'MCQ_SINGLE' && correct !== 1) return { ok: false, error: 'سؤال تکپاسخ فقط یک گزینهٔ درست دارد.' };
    const options = rawOptions.map((o, i) => ({ label: BANK_LETTERS[i] as string, body: o.body, isCorrect: o.isCorrect, matchKey: null }));
    return {
      ok: true, type, options,
      key: { kind: 'CHOICE', correctLabels: options.filter(o => o.isCorrect).map(o => o.label) },
    };
  }

  if (type === 'TRUE_FALSE') {
    const raw = input.answerKey;
    const truth = Boolean(raw && raw.kind === 'CHOICE' && raw.correctLabels.includes('TRUE'));
    const options = [
      { label: 'TRUE', body: 'درست', isCorrect: truth, matchKey: null },
      { label: 'FALSE', body: 'غلط', isCorrect: !truth, matchKey: null },
    ];
    return { ok: true, type, options, key: { kind: 'CHOICE', correctLabels: [truth ? 'TRUE' : 'FALSE'] } };
  }

  if (type === 'SHORT_ANSWER' || type === 'RANDOM_MATCHING') {
    const raw = input.answerKey;
    const accepted = raw && raw.kind === 'TEXT' ? raw.accepted.map(a => String(a).trim()).filter(Boolean) : [];
    if (accepted.length === 0) return { ok: false, error: 'حداقل یک پاسخ قابلقبول وارد کنید.' };
    return { ok: true, type, options: [], key: { kind: 'TEXT', accepted } };
  }

  if (type === 'NUMERICAL') {
    const raw = input.answerKey;
    const accepted = raw && raw.kind === 'NUMERIC'
      ? raw.accepted.map(Number).filter(n => Number.isFinite(n))
      : [];
    if (accepted.length === 0) return { ok: false, error: 'حداقل یک مقدار عددی درست وارد کنید.' };
    const tolerance = raw && raw.kind === 'NUMERIC' ? Math.max(0, Number(raw.tolerance) || 0) : 0;
    return { ok: true, type, options: [], key: { kind: 'NUMERIC', accepted, tolerance } };
  }

  if (type === 'MATCHING') {
    if (rawOptions.length < 2) return { ok: false, error: 'حداقل دو جفت لازم است.' };
    if (rawOptions.some(o => !o.matchKey)) return { ok: false, error: 'برای هر مورد، پاسخ متناظر را وارد کنید.' };
    const options = rawOptions.map((o, i) => ({
      label: BANK_LETTERS[i] as string, body: o.body, isCorrect: false, matchKey: o.matchKey as string,
    }));
    const pairs: Record<string, string> = {};
    options.forEach(o => { pairs[o.label] = o.matchKey as string; });
    return { ok: true, type, options, key: { kind: 'MATCH', pairs } };
  }

  if (type === 'ORDERING') {
    if (rawOptions.length < 2) return { ok: false, error: 'حداقل دو مورد برای مرتبسازی لازم است.' };
    const options = rawOptions.map((o, i) => ({ label: BANK_LETTERS[i] as string, body: o.body, isCorrect: false, matchKey: null }));
    return { ok: true, type, options, key: { kind: 'ORDER', order: options.map(o => o.label) } };
  }

  if (type === 'ESSAY') return { ok: true, type, options: [], key: { kind: 'MANUAL' } };

  return { ok: true, type, options: [], key: null };
}
