/**
 * قراردادهای ماژول آزمون آنلاین — بدون وابستگی به DB/Next.
 *
 * این فایل فقط «شکل داده» است؛ منطق در `online-exam-core.ts` و تصحیح در
 * `online-exam-grading.ts`. نگاشت انواع سؤال به مودل در
 * `docs/PLAN-online-exam-module.md` §۲٫۴ آمده است.
 */

export const EXAM_TYPES = [
  'QUIZ', 'MIDTERM', 'FINAL', 'MAKEUP', 'PLACEMENT', 'PRACTICE', 'COMPREHENSIVE', 'SKILLS',
] as const;
export type ExamType = (typeof EXAM_TYPES)[number];

export const DELIVERY_MODES = ['SCHEDULED', 'WINDOWED', 'SELF_PACED', 'TAKE_HOME'] as const;
export type DeliveryMode = (typeof DELIVERY_MODES)[number];

export const STRUCTURE_MODES = ['LINEAR', 'SHUFFLED', 'POOLED', 'SECTIONED', 'MULTI_FORM'] as const;
export type StructureMode = (typeof STRUCTURE_MODES)[number];

export const GRADING_MODES = ['AUTO', 'MANUAL', 'HYBRID'] as const;
export type GradingMode = (typeof GRADING_MODES)[number];

export const QUESTION_BEHAVIOURS = [
  'DEFERRED', 'IMMEDIATE', 'ADAPTIVE', 'ADAPTIVE_NOPENALTY', 'INTERACTIVE', 'CBM', 'MANUAL',
] as const;
export type QuestionBehaviour = (typeof QUESTION_BEHAVIOURS)[number];

export const GRADING_METHODS = ['HIGHEST', 'AVERAGE', 'FIRST', 'LAST'] as const;
export type GradingMethod = (typeof GRADING_METHODS)[number];

export const LOCKDOWN_LEVELS = ['NONE', 'BASIC', 'STRICT'] as const;
export type LockdownLevel = (typeof LOCKDOWN_LEVELS)[number];

export const RESULT_POLICIES = [
  'IMMEDIATE', 'AFTER_SUBMIT', 'AFTER_CLOSE', 'AFTER_PUBLISH', 'NEVER',
] as const;
export type ResultPolicy = (typeof RESULT_POLICIES)[number];

export const REVIEW_POLICIES = ['NONE', 'SCORE_ONLY', 'FULL'] as const;
export type ReviewPolicy = (typeof REVIEW_POLICIES)[number];

export const EXAM_STATUSES = [
  'DRAFT', 'PENDING_APPROVAL', 'PUBLISHED', 'RUNNING', 'CLOSED', 'ARCHIVED',
] as const;
export type ExamStatus = (typeof EXAM_STATUSES)[number];

export const ATTEMPT_STATUSES = [
  'CREATED', 'IN_PROGRESS', 'SUBMITTING', 'SUBMITTED', 'GRADING', 'GRADED', 'PUBLISHED', 'VOIDED',
] as const;
export type AttemptStatus = (typeof ATTEMPT_STATUSES)[number];

export const SUBMIT_REASONS = ['MANUAL', 'TIMEOUT', 'FORCED', 'PROCTOR', 'NETWORK'] as const;
export type SubmitReason = (typeof SUBMIT_REASONS)[number];

export const GRADING_STATUSES = ['UNGRADED', 'AUTO_GRADED', 'MANUAL_GRADED', 'FLAGGED'] as const;
export type GradingStatus = (typeof GRADING_STATUSES)[number];

/** انواع سؤال — ۱۶ نوع هستهٔ مودل + ۳ نوع رایج افزونه‌ای. */
export const QUESTION_TYPES = [
  'MCQ_SINGLE', 'MCQ_MULTI', 'TRUE_FALSE', 'SHORT_ANSWER', 'NUMERICAL', 'MATCHING', 'ORDERING',
  'ESSAY', 'DESCRIPTION', 'CALCULATED', 'CALC_MULTI', 'CALC_SIMPLE', 'DD_TEXT', 'DD_MARKERS',
  'DD_IMAGE', 'CLOZE', 'RANDOM_MATCHING', 'SELECT_MISSING', 'CODE', 'FORMULA',
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export type PartialCreditMode = 'ALL_OR_NOTHING' | 'PER_CORRECT' | 'PROPORTIONAL';

export type StemFormat = 'MARKDOWN' | 'HTML' | 'PLAIN';

/** گزینه/جفت/ناحیه — `label` شناسهٔ پایدار داخل snapshot است (A، B، …). */
export interface QuestionOption {
  label: string;
  body: string;
  isCorrect?: boolean;
  scoreShare?: number | null;
  matchKey?: string | null;
  feedback?: string | null;
}

export type AnswerKey =
  | { kind: 'CHOICE'; correctLabels: string[] }
  | { kind: 'NUMERIC'; accepted: number[]; tolerance: number }
  | { kind: 'TEXT'; accepted: string[]; caseSensitive?: boolean }
  | { kind: 'MATCH'; pairs: Record<string, string> }
  | { kind: 'ORDER'; order: string[] }
  | { kind: 'MANUAL' };

/** نسخهٔ قفل‌شدهٔ سؤال در لحظهٔ انتشار (در `online_exam_questions.snapshotJson`). */
export interface QuestionSnapshot {
  type: QuestionType;
  stem: string;
  stemFormat?: StemFormat;
  options?: QuestionOption[];
  answerKey?: AnswerKey | null;
  explanation?: string | null;
  partialCreditMode?: PartialCreditMode;
  /** نمرهٔ منفی هر پاسخ غلط (از بانک سؤال در لحظهٔ انتشار قفل می‌شود) */
  negativeScore?: number;
  /** تنظیمات نوع‌محور (تلورانس واحد، چند جای خالی، ناحیه‌ها، …) */
  settings?: Record<string, unknown>;
  /** تصاویر پیوستِ قفل‌شده در snapshot (کلید آرشیو امن) */
  media?: { key: string; name?: string }[];
}

/** پاسخ دانشجو — JSON ذخیره‌شده در `online_exam_attempt_questions.answerJson`. */
export type StudentAnswer =
  | { kind: 'CHOICE'; selected: string[] }
  | { kind: 'TEXT'; text: string }
  | { kind: 'NUMERIC'; value: string }
  | { kind: 'MATCH'; pairs: Record<string, string> }
  | { kind: 'ORDER'; order: string[] }
  | { kind: 'FILE'; fileId?: string; files?: { id: string; name: string }[]; text?: string }
  | { kind: 'NONE' };

/**
 * یک برش تعیین سطح — حداقل درصد لازم برای رسیدن به این سطح.
 * نمونه: `{ minPercent: 60, label: 'B1' }` یعنی از ۶۰٪ به بالا «B1».
 * فقط برای آزمون تعیین‌سطح/ورودی استفاده می‌شود و در کارنامه اثر ندارد.
 */
export interface LevelCut {
  /** ۰ تا ۱۰۰ (شامل). */
  minPercent: number;
  /** برچسب سطح (A1…C2 یا هر نام کوتاه دیگر) — حداکثر ۲۴ نویسه. */
  label: string;
}

/** نتیجهٔ تعیین سطحِ یک تلاش — همان لحظهٔ نمره‌دهی قفل می‌شود. */
export interface LevelResult {
  label: string;
  minPercent: number;
  percentage: number;
}

export interface ExamWindowInput {
  startedAt: Date;
  durationMinutes: number;
  /** پایان پنجرهٔ آزمون؛ اگر زودتر از مدت باشد، همان ملاک است. */
  endAt?: Date | null;
  /** درصد زمان اضافه (تسهیلات آموزشی) — منفی پذیرفته نمی‌شود. */
  extraTimePercent?: number;
  graceSeconds?: number;
}

export interface ExamWindow {
  /** لحظه‌ای که پاسخ‌دهی باید متوقف شود (سرور). */
  expiresAt: Date;
  /** مهلت تحمل خطای شبکه پس از expiresAt. */
  graceEndsAt: Date;
  /** سقف مطلق پنجره (اگر تعریف شده باشد). */
  hardEndAt: Date | null;
}

export interface ScoredQuestion {
  questionId: number;
  max: number;
  /** null = نیازمند تصحیح دستی */
  score: number | null;
  needsManual: boolean;
}

export interface AttemptAggregate {
  score: number;
  max: number;
  percentage: number;
  needsManual: boolean;
  /** همهٔ سؤال‌ها تصحیح خودکار شده‌اند. */
  autoComplete: boolean;
}

/** قلم‌های قابل نمایش در هر مرحلهٔ بازخورد (ماتریس review). */
export const REVIEW_ITEMS = [
  'MARKS', 'CORRECTNESS', 'CORRECT_ANSWER', 'OWN_ANSWER', 'FEEDBACK', 'GENERAL_FEEDBACK', 'OVERALL_FEEDBACK',
] as const;
export type ReviewItem = (typeof REVIEW_ITEMS)[number];

export const REVIEW_PHASES = ['during', 'immediate', 'open', 'closed'] as const;
export type ReviewPhase = (typeof REVIEW_PHASES)[number];
export type ReviewMatrix = Partial<Record<ReviewPhase, ReviewItem[]>>;
