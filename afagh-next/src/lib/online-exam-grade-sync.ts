/**
 * هم‌گام‌سازی نمرهٔ آزمون آنلاین با کارنامه (gradeSyncMode).
 *
 * سه حالت:
 *   • REPORT_ONLY  — فقط گزارش/نمرهٔ پیشنهادی در online_exam_grade_syncs ثبت
 *                    می‌شود؛ هیچ نوشتنی روی enrollments انجام نمی‌شود (پیش‌فرض).
 *   • MANUAL_APPLY — پس از انتشار، ردیف‌ها PENDING می‌مانند و نقش مجاز
 *                    مدیریتی با دکمهٔ «اعمال در کارنامه» آن‌ها را APPLIED می‌کند.
 *   • AUTO         — هنگام انتشار، جزء نمره مستقیماً در enrollments نوشته و
 *                    gradeValue از همهٔ اجزا بازمحاسبه می‌شود (APPLIED).
 *
 * قواعد ایمنی:
 *   • نگاشت جزء آزمون → ستون کارنامه ثابت و محدود است (هیچ نام ستونی از ورودی نمی‌آید).
 *   • نمرهٔ قطعی‌شده (gradeStatus=FINALIZED) هرگز بازنویسی نمی‌شود.
 *   • نمرهٔ ۲۰ مقیاس آزمون به سهم همان جزء در بارم پیش‌فرض (DEFAULT_RUBRIC)
 *     تبدیل می‌شود؛ مثلاً ۱۰۰٪ در میان‌ترم با بارم ۵ → ۵.
 *   • خروجی نهایی همیشه DRAFT است و هر تغییر در grade_change_log ثبت می‌شود.
 */
import {
  calculateFinalFromComponents,
  DEFAULT_RUBRIC,
  rubricFieldMax,
  type ComponentScoreField,
  type ComponentScores,
} from '@/app/professor/grades/grades-core';

export const GRADE_SYNC_MODES = ['REPORT_ONLY', 'MANUAL_APPLY', 'AUTO'] as const;
export type GradeSyncMode = typeof GRADE_SYNC_MODES[number];

export const GRADE_SYNC_LABELS: Record<GradeSyncMode, string> = {
  REPORT_ONLY: 'فقط گزارش (بدون تغییر کارنامه)',
  MANUAL_APPLY: 'اعمال دستی در کارنامه (پس از تأیید مدیر)',
  AUTO: 'اعمال خودکار در کارنامه هنگام انتشار',
};

/** جزء کارنامه‌ای که این آزمون تغذیه می‌کند. */
export type TranscriptComponent = 'MIDTERM' | 'FINAL' | 'HOMEWORK' | 'PARTICIPATION' | 'PRACTICAL';

export const COMPONENT_FIELD_MAP: Record<TranscriptComponent, ComponentScoreField> = {
  MIDTERM: 'midtermScore',
  FINAL: 'finalExamScore',
  HOMEWORK: 'homeworkScore',
  PARTICIPATION: 'participationScore',
  PRACTICAL: 'practicalScore',
};

/** مقدار خام gradeComponent → ستون کارنامه؛ هر مقدار ناشناخته/`NONE` ⇒ null. */
export function componentFieldFor(component: string | null | undefined): ComponentScoreField | null {
  const key = String(component ?? '').trim().toUpperCase();
  return (COMPONENT_FIELD_MAP as Record<string, ComponentScoreField>)[key] ?? null;
}

export function normalizeGradeSyncMode(raw: unknown): GradeSyncMode {
  const key = String(raw ?? '').trim().toUpperCase();
  return (GRADE_SYNC_MODES as readonly string[]).includes(key) ? (key as GradeSyncMode) : 'REPORT_ONLY';
}

/** وضعیت ردیف online_exam_grade_syncs پس از انتشار، بر اساس حالت هم‌گام‌سازی. */
export function syncStatusForPublish(
  mode: GradeSyncMode,
  component: string | null | undefined,
): 'REPORT_ONLY' | 'PENDING' | 'APPLIED' {
  if (mode === 'REPORT_ONLY' || !componentFieldFor(component)) return 'REPORT_ONLY';
  return mode === 'AUTO' ? 'APPLIED' : 'PENDING';
}

export interface EnrollmentGradeState {
  gradeValue: string | number | null;
  gradeStatus: string | null;
  midtermScore?: string | number | null;
  finalExamScore?: string | number | null;
  homeworkScore?: string | number | null;
  participationScore?: string | number | null;
  practicalScore?: string | number | null;
}

export type ApplyExamScoreResult =
  | {
      ok: true;
      field: ComponentScoreField;
      /** مقدار تبدیل‌شدهٔ جزء در مقیاس بارم آن (مثلاً ۵ از ۲۰ برای میان‌ترم). */
      fieldValue: string;
      previousGrade: string | null;
      newGradeValue: string;
    }
  | { ok: false; error: string };

const numOrUndefined = (v: string | number | null | undefined): number | undefined => {
  if (v === null || v === undefined || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * اعمال نمرهٔ آزمون (مقیاس ۲۰) روی یک جزء کارنامه و بازمحاسبهٔ نمرهٔ نهایی.
 * تابع خالص — هیچ دسترسی DB ندارد و تست واحد مستقیم دارد.
 */
export function applyExamScoreToEnrollment(
  state: EnrollmentGradeState,
  component: string | null | undefined,
  score20: number | null | undefined,
): ApplyExamScoreResult {
  const field = componentFieldFor(component);
  if (!field) return { ok: false, error: 'جزء کارنامه برای این آزمون تعیین نشده است (gradeComponent=NONE).' };
  if (String(state.gradeStatus ?? '').toUpperCase() === 'FINALIZED') {
    return { ok: false, error: 'نمرهٔ این دانشجو قطعی شده است؛ تغییر خودکار مجاز نیست.' };
  }
  if (score20 == null) return { ok: false, error: 'نمرهٔ آزمون موجود نیست.' };
  const score = Number(score20);
  if (!Number.isFinite(score) || score < 0 || score > 20) {
    return { ok: false, error: 'نمرهٔ آزمون خارج از بازهٔ ۰ تا ۲۰ است.' };
  }
  const max = rubricFieldMax(field, DEFAULT_RUBRIC);
  if (max <= 0) return { ok: false, error: 'بارم این جزء صفر است؛ اعمال نمره ممکن نیست.' };
  const fieldValue = round2((score / 20) * max);

  const components: ComponentScores = {
    midtermScore: numOrUndefined(state.midtermScore),
    finalExamScore: numOrUndefined(state.finalExamScore),
    homeworkScore: numOrUndefined(state.homeworkScore),
    participationScore: numOrUndefined(state.participationScore),
    practicalScore: numOrUndefined(state.practicalScore),
  };
  components[field] = fieldValue;

  const finalValue = calculateFinalFromComponents(components, { rubric: DEFAULT_RUBRIC });
  return {
    ok: true,
    field,
    fieldValue: String(fieldValue),
    previousGrade: state.gradeValue == null ? null : String(state.gradeValue),
    newGradeValue: String(Number(finalValue.toFixed(2))),
  };
}
