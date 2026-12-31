/**
 * تصحیح پاسخ‌های آزمون آنلاین — خالص و قابل تست.
 *
 * هر نوع سؤال یک «کلید» دارد که در snapshot قفل شده است. این فایل کلید را
 * به پاسخ دانشجو وصل می‌کند و نمرهٔ سؤال را می‌دهد؛ هیچ دانشی از DB ندارد.
 *
 * انواعی که هنوز پیاده نشده‌اند (Calculated/Drag&Drop/Cloze/Code/STACK)
 * صریحاً `needsManual: true` برمی‌گردانند تا هیچ‌وقت بی‌صدا صفر نشوند.
 */
import {
  scoreChoice, scoreMatching, scoreNumeric, scoreOrdering, scoreShortAnswer, scoreTrueFalse,
} from '@/lib/online-exam-core';
import type {
  AnswerKey, QuestionSnapshot, ScoredQuestion, StudentAnswer,
} from '@/lib/online-exam-types';

export interface GradeResult {
  /** null = نیازمند تصحیح دستی */
  score: number | null;
  needsManual: boolean;
  correct: boolean | null;
}

export interface GradeQuestionInput {
  snapshot: QuestionSnapshot;
  answer: StudentAnswer | null | undefined;
  maxScore: number;
}

const manual = (): GradeResult => ({ score: null, needsManual: true, correct: null });
const zero = (): GradeResult => ({ score: 0, needsManual: false, correct: null });

function choiceLabels(answer: StudentAnswer | null | undefined): string[] {
  if (!answer) return [];
  if (answer.kind === 'CHOICE') return answer.selected;
  if (answer.kind === 'TEXT' && answer.text.trim()) return [answer.text.trim()];
  return [];
}

function textOf(answer: StudentAnswer | null | undefined): string {
  if (!answer) return '';
  if (answer.kind === 'TEXT') return answer.text;
  if (answer.kind === 'NUMERIC') return answer.value;
  return '';
}

function keyOf(snapshot: QuestionSnapshot): AnswerKey | null {
  return snapshot.answerKey ?? null;
}

const negativeOf = (snapshot: QuestionSnapshot): number =>
  Math.max(0, Number(snapshot.negativeScore ?? 0) || 0);

/** تصحیح یک سؤال. */
export function gradeQuestion(input: GradeQuestionInput): GradeResult {
  const { snapshot, answer, maxScore } = input;
  const key = keyOf(snapshot);
  const negative = negativeOf(snapshot);

  switch (snapshot.type) {
    case 'MCQ_SINGLE':
    case 'MCQ_MULTI': {
      if (!key || key.kind !== 'CHOICE') return manual();
      const selected = choiceLabels(answer);
      if (selected.length === 0) return zero();
      const r = scoreChoice({
        multiple: snapshot.type === 'MCQ_MULTI',
        correctLabels: key.correctLabels,
        selected,
        score: maxScore,
        negativeScore: negative,
        partialCreditMode: snapshot.partialCreditMode ?? 'PROPORTIONAL',
      });
      return { score: r.score, needsManual: false, correct: r.correct };
    }

    case 'TRUE_FALSE': {
      if (!key || key.kind !== 'CHOICE') return manual();
      const truth = key.correctLabels.includes('TRUE');
      const raw = choiceLabels(answer)[0] ?? null;
      if (raw == null) return zero();
      const r = scoreTrueFalse({ correct: truth, answer: raw, score: maxScore, negativeScore: negative });
      return { score: r.score, needsManual: false, correct: r.correct };
    }

    case 'SHORT_ANSWER':
    case 'RANDOM_MATCHING': {
      if (!key || key.kind !== 'TEXT') return manual();
      const value = textOf(answer);
      if (!value.trim()) return zero();
      const r = scoreShortAnswer({
        accepted: key.accepted,
        answer: value,
        score: maxScore,
        caseSensitive: key.caseSensitive ?? false,
        negativeScore: negative,
      });
      return { score: r.score, needsManual: false, correct: r.correct };
    }

    case 'NUMERICAL': {
      if (!key || key.kind !== 'NUMERIC') return manual();
      const value = textOf(answer);
      if (!value.trim()) return zero();
      const r = scoreNumeric({
        accepted: key.accepted, tolerance: key.tolerance, answer: value, score: maxScore,
        negativeScore: negative,
      });
      return { score: r.score, needsManual: false, correct: r.correct };
    }

    case 'MATCHING': {
      if (!key || key.kind !== 'MATCH') return manual();
      if (!answer || answer.kind !== 'MATCH') return zero();
      const r = scoreMatching({ pairs: key.pairs, answer: answer.pairs, score: maxScore, negativeScore: negative });
      return { score: r.score, needsManual: false, correct: r.correct };
    }

    case 'ORDERING': {
      if (!key || key.kind !== 'ORDER') return manual();
      if (!answer || answer.kind !== 'ORDER') return zero();
      const r = scoreOrdering({ order: key.order, answer: answer.order, score: maxScore, negativeScore: negative });
      return { score: r.score, needsManual: false, correct: r.correct };
    }

    case 'ESSAY':
      return manual();

    case 'DESCRIPTION':
      return { score: 0, needsManual: false, correct: null };

    // انواع فاز ۲/۳: تا پیاده‌سازی، هرگز بی‌صدا صفر نمی‌شوند.
    case 'CALCULATED':
    case 'CALC_MULTI':
    case 'CALC_SIMPLE':
    case 'DD_TEXT':
    case 'DD_MARKERS':
    case 'DD_IMAGE':
    case 'CLOZE':
    case 'SELECT_MISSING':
    case 'CODE':
    case 'FORMULA':
      return manual();

    default:
      return manual();
  }
}

export interface AttemptQuestionRef {
  questionId: number;
  snapshot: QuestionSnapshot;
  maxScore: number;
}

export interface GradeAttemptResult {
  items: (ScoredQuestion & { correct: boolean | null })[];
  score: number;
  max: number;
  percentage: number;
  needsManual: boolean;
  autoComplete: boolean;
}

/**
 * تصحیح کل تلاش. سؤال بی‌پاسخِ عینی صفر می‌گیرد، ولی سؤال تشریحیِ بی‌پاسخ
 * همچنان «نیازمند تصحیح» است (ممکن است استاد نمرهٔ صفر بدهد، نه سیستم).
 */
export function gradeAttempt(
  questions: readonly AttemptQuestionRef[],
  answers: ReadonlyMap<number, StudentAnswer | null | undefined>,
): GradeAttemptResult {
  const items = questions.map(q => {
    const isDescription = q.snapshot.type === 'DESCRIPTION';
    const g = gradeQuestion({ snapshot: q.snapshot, answer: answers.get(q.questionId), maxScore: q.maxScore });
    // سؤال «توضیح» نمره ندارد و نباید به مخرج نمره (max) اضافه شود.
    return { questionId: q.questionId, max: isDescription ? 0 : q.maxScore, score: isDescription ? 0 : g.score, needsManual: isDescription ? false : g.needsManual, correct: g.correct };
  });

  let score = 0;
  let max = 0;
  let needsManual = false;
  for (const it of items) {
    max += it.max;
    if (it.score == null || it.needsManual) needsManual = true;
    else score += it.score;
  }
  const total = Math.round((Math.max(0, score) + Number.EPSILON) * 100) / 100;
  const maximum = Math.round((max + Number.EPSILON) * 100) / 100;
  return {
    items,
    score: total,
    max: maximum,
    percentage: maximum > 0 ? Math.round(((total / maximum) * 100 + Number.EPSILON) * 100) / 100 : 0,
    needsManual,
    autoComplete: !needsManual,
  };
}
