/**
 * هستهٔ خالص بانک سؤال و تخصیص فرم ارزشیابی.
 * بدون وابستگی به DB/Next؛ قابل استفاده در UI و تست واحد.
 */

import {
  EVALUATION_FORM_DEFS,
  type EvaluationFormTarget,
} from './evaluation-response-core';

/** انواع سؤال پشتیبانی‌شده در بانک سؤال. */
export const QUESTION_TYPES = ['SINGLE_CHOICE', 'TEXT', 'SCALE'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  SINGLE_CHOICE: 'چندگزینه‌ای',
  TEXT: 'متنی',
  SCALE: 'طیفی وزن‌دار',
};

/** وضعیت انتشار فرم. */
export const PUBLICATION_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'] as const;
export type PublicationStatus = (typeof PUBLICATION_STATUSES)[number];

export const PUBLICATION_STATUS_LABELS: Record<PublicationStatus, string> = {
  DRAFT: 'پیش‌نویس',
  PUBLISHED: 'منتشرشده',
  ARCHIVED: 'بایگانی‌شده',
};

export const FORM_MIN_QUESTIONS = 1;
export const FORM_MAX_QUESTIONS = 50;
export const OPTION_MIN_COUNT = 2;
export const OPTION_MAX_COUNT = 10;

export type QuestionOptionInput = {
  label: string;
  scoreValue: number;
};

export type QuestionInput = {
  questionText: string;
  questionType: QuestionType | string;
  weight: number;
  orderIndex?: number | null;
  axisLabel?: string | null;
  options?: QuestionOptionInput[];
};

export type FormInput = {
  title: string;
  targetType: EvaluationFormTarget | string;
  status?: PublicationStatus | string;
  questions: QuestionInput[];
};

export type AssignmentInput = {
  formId: number;
  targetType: EvaluationFormTarget | string;
  departmentId?: number | null;
  courseType?: string | null;
};

export type ValidationResult =
  | { ok: true; errors: [] }
  | { ok: false; errors: string[] };

export const EVALUATION_TARGET_TYPES: readonly EvaluationFormTarget[] =
  EVALUATION_FORM_DEFS.map((d) => d.targetType);

export const EVALUATION_TARGET_LABELS: Record<EvaluationFormTarget, string> = {
  PROFESSOR: 'استاد',
  CLASSROOM: 'کلاس/فضای آموزشی',
};

export function isQuestionType(value: unknown): value is QuestionType {
  return typeof value === 'string' && (QUESTION_TYPES as readonly string[]).includes(value);
}

export function isPublicationStatus(value: unknown): value is PublicationStatus {
  return typeof value === 'string' && (PUBLICATION_STATUSES as readonly string[]).includes(value);
}

export function isEvaluationTargetType(value: unknown): value is EvaluationFormTarget {
  return typeof value === 'string' && (EVALUATION_TARGET_TYPES as readonly string[]).includes(value);
}

export function normalizeText(value: unknown): string {
  return String(value ?? '').trim().replace(/\s+/g, ' ');
}

function isPositiveNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function normalizeQuestion(input: QuestionInput): QuestionInput {
  const questionType = isQuestionType(input.questionType) ? input.questionType : String(input.questionType ?? '').trim();
  const options = Array.isArray(input.options)
    ? input.options.map((o) => ({ label: normalizeText(o.label), scoreValue: Number(o.scoreValue) }))
    : undefined;
  return {
    questionText: normalizeText(input.questionText),
    questionType,
    weight: Number(input.weight),
    orderIndex: input.orderIndex == null ? null : Number(input.orderIndex),
    axisLabel: input.axisLabel == null ? null : normalizeText(input.axisLabel),
    ...(options ? { options } : {}),
  };
}

export function validateQuestion(input: QuestionInput, index = 0): ValidationResult {
  const errors: string[] = [];
  const q = normalizeQuestion(input);
  const row = index + 1;

  if (!q.questionText) errors.push(`متن سؤال ردیف ${row} خالی است.`);
  if (q.questionText.length > 500) errors.push(`متن سؤال ردیف ${row} بیش از حد مجاز است.`);
  if (!isQuestionType(q.questionType)) {
    errors.push(`نوع سؤال ردیف ${row} نامعتبر است.`);
  }
  if (!isPositiveNumber(q.weight)) {
    errors.push(`وزن سؤال ردیف ${row} باید عددی مثبت باشد.`);
  }
  if (q.weight > 100) {
    errors.push(`وزن سؤال ردیف ${row} بیش از حد مجاز است.`);
  }
  if (q.orderIndex != null && (!Number.isInteger(q.orderIndex) || q.orderIndex < 0)) {
    errors.push(`ترتیب سؤال ردیف ${row} نامعتبر است.`);
  }

  const needsOptions = q.questionType === 'SINGLE_CHOICE' || q.questionType === 'SCALE';
  const options = q.options ?? [];
  if (needsOptions) {
    if (options.length < OPTION_MIN_COUNT) {
      errors.push(`سؤال ردیف ${row} باید حداقل ${OPTION_MIN_COUNT} گزینه داشته باشد.`);
    }
    if (options.length > OPTION_MAX_COUNT) {
      errors.push(`سؤال ردیف ${row} حداکثر ${OPTION_MAX_COUNT} گزینه می‌تواند داشته باشد.`);
    }
    const seenLabels = new Set<string>();
    const seenScores = new Set<number>();
    for (const opt of options) {
      const label = normalizeText(opt.label);
      if (!label) {
        errors.push(`برچسب گزینه در سؤال ردیف ${row} خالی است.`);
        continue;
      }
      const key = label.toLowerCase();
      if (seenLabels.has(key)) errors.push(`گزینه تکراری در سؤال ردیف ${row} وجود دارد.`);
      seenLabels.add(key);
      if (!isFiniteNumber(opt.scoreValue)) {
        errors.push(`امتیاز گزینه در سؤال ردیف ${row} نامعتبر است.`);
      } else {
        if (seenScores.has(opt.scoreValue)) errors.push(`امتیاز تکراری در گزینه‌های سؤال ردیف ${row} وجود دارد.`);
        seenScores.add(opt.scoreValue);
      }
    }
  } else if (q.questionType === 'TEXT') {
    if (options.length > 0) {
      errors.push(`سؤال متنی ردیف ${row} نباید گزینه داشته باشد.`);
    }
  }

  return errors.length === 0 ? { ok: true, errors: [] } : { ok: false, errors };
}

export function validateForm(input: FormInput): ValidationResult {
  const errors: string[] = [];
  const title = normalizeText(input.title);
  if (!title) errors.push('عنوان فرم الزامی است.');
  if (title.length > 150) errors.push('عنوان فرم بیش از حد مجاز است.');

  if (!isEvaluationTargetType(input.targetType)) {
    errors.push('هدف فرم نامعتبر است.');
  }

  if (input.status != null && !isPublicationStatus(input.status)) {
    errors.push('وضعیت انتشار نامعتبر است.');
  }

  const questions = Array.isArray(input.questions) ? input.questions : [];
  if (questions.length < FORM_MIN_QUESTIONS) {
    errors.push(`فرم باید حداقل ${FORM_MIN_QUESTIONS} سؤال داشته باشد.`);
  }
  if (questions.length > FORM_MAX_QUESTIONS) {
    errors.push(`فرم حداکثر ${FORM_MAX_QUESTIONS} سؤال می‌تواند داشته باشد.`);
  }

  const seenQuestionText = new Set<string>();
  questions.forEach((q, i) => {
    const res = validateQuestion(q, i);
    if (!res.ok) errors.push(...res.errors);
    const normalized = normalizeText(q.questionText).toLowerCase();
    if (normalized) {
      if (seenQuestionText.has(normalized)) {
        errors.push(`متن سؤال تکراری است: «${normalizeText(q.questionText)}».`);
      }
      seenQuestionText.add(normalized);
    }
  });

  return errors.length === 0 ? { ok: true, errors: [] } : { ok: false, errors };
}

export function validateAssignment(input: AssignmentInput): ValidationResult {
  const errors: string[] = [];
  if (!Number.isInteger(input.formId) || input.formId <= 0) {
    errors.push('شناسه فرم نامعتبر است.');
  }
  if (!isEvaluationTargetType(input.targetType)) {
    errors.push('هدف تخصیص نامعتبر است.');
  }
  if (input.departmentId != null && (!Number.isInteger(input.departmentId) || input.departmentId <= 0)) {
    errors.push('شناسه گروه آموزشی نامعتبر است.');
  }
  const courseType = input.courseType == null ? '' : normalizeText(input.courseType);
  if (courseType.length > 50) {
    errors.push('نوع درس بیش از حد مجاز است.');
  }
  return errors.length === 0 ? { ok: true, errors: [] } : { ok: false, errors };
}

export function canPublishForm(input: FormInput): ValidationResult {
  const base = validateForm({ ...input, status: 'PUBLISHED' });
  if (!base.ok) return base;
  // انتشار فقط وقتی مجاز است که حداقل یک سؤال قابل پاسخ داشته باشد.
  const questions = input.questions ?? [];
  const hasAnswerable = questions.some((q) => isQuestionType(q.questionType));
  if (!hasAnswerable) return { ok: false, errors: ['برای انتشار فرم، حداقل یک سؤال معتبر لازم است.'] };
  return { ok: true, errors: [] };
}

export function computeFormStatus(args: {
  storedStatus?: string | null;
  assignmentCount?: number;
}): PublicationStatus {
  if (isPublicationStatus(args.storedStatus)) return args.storedStatus;
  // بدون ستون وضعیت در پایگاه داده، وضعیت از روی تخصیص استنباط می‌شود.
  return (args.assignmentCount ?? 0) > 0 ? 'PUBLISHED' : 'DRAFT';
}

export function targetLabel(target: string): string {
  if (isEvaluationTargetType(target)) return EVALUATION_TARGET_LABELS[target];
  return 'نامشخص';
}

export function questionTypeLabel(type: string): string {
  if (isQuestionType(type)) return QUESTION_TYPE_LABELS[type];
  return 'نامشخص';
}

export function publicationStatusLabel(status: string): string {
  if (isPublicationStatus(status)) return PUBLICATION_STATUS_LABELS[status];
  return 'نامشخص';
}
