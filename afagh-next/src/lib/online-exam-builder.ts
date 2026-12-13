/**
 * سازندهٔ آزمون آنلاین — منطق خالص و قابل تست.
 *
 * سه کار حساس این‌جاست:
 *   ① اعتبارسنجی تنظیمات (زمان، مدت، بارم، ماتریس بازخورد)
 *   ② ساخت snapshot تغییرناپذیر از سؤال بانک در لحظهٔ انتشار
 *   ③ انتخاب سؤال از استخر با seed قطعی (بازتولیدپذیر برای بازبینی)
 *
 * هیچ وابستگی به DB/Next ندارد؛ `online-exam-actions` فقط نتیجه را می‌نویسد.
 */
import { shuffleWithSeed } from '@/lib/online-exam-core';
import { parseLevelCuts } from '@/lib/online-exam-levels';
import { toGregorian, toJalali } from '@/lib/calendar';
import type {
  AnswerKey, DeliveryMode, ExamType, GradingMethod, GradingMode, LevelCut, LockdownLevel,
  QuestionBehaviour, QuestionOption, QuestionSnapshot, QuestionType, ResultPolicy,
  ReviewItem, ReviewMatrix, ReviewPhase, StructureMode,
} from '@/lib/online-exam-types';

// ─────────────────────── تاریخ شمسی ───────────────────────

const FA = '۰۱۲۳۴۵۶۷۸۹';
const AR = '٠١٢٣٤٥٦٧٨٩';
const pad2 = (n: number) => String(n).padStart(2, '0');

/** «۱۴۰۵/۱۰/۲۰ ۰۹:۰۰» یا «1405-10-20 09:00» → Date (به وقت تهران، UTC+03:30). */
export function parseJalaliDateTime(input: string | null | undefined): Date | null {
  if (!input) return null;
  const s = input
    .replace(/[۰-۹]/g, d => String(FA.indexOf(d)))
    .replace(/[٠-٩]/g, d => String(AR.indexOf(d)))
    .replace(/[.\\-]/g, '/')
    .replace(/\s+/g, ' ')
    .trim();
  const m = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?$/);
  if (!m) return null;
  const jy = Number(m[1]);
  const jm = Number(m[2]);
  const jd = Number(m[3]);
  const hh = m[4] ? Number(m[4]) : 0;
  const mm = m[5] ? Number(m[5]) : 0;
  if (jy < 1300 || jy > 1500 || jm < 1 || jm > 12 || jd < 1 || jd > 31 || hh > 23 || mm > 59) return null;
  const g = toGregorian(jy, jm, jd);
  // تهران UTC+03:30 (بدون ساعت تابستانی از ۲۰۲۲)
  return new Date(Date.UTC(g.gy, g.gm - 1, g.gd, hh - 3, mm - 30));
}

/**
 * «1405/10/20 09:00» → { date: '1405/10/20', time: '09:00' }
 * برای جداکردن two فیلدِ تاریخ و ساعت در UI (قراردادِ سمتِ سرور همان رشتهٔ
 * ترکیبی است؛ فقط نمایش و ورودی جدا میشود).
 */
export function splitJalaliDateTime(input: string | null | undefined): { date: string; time: string } {
  const s = String(input ?? '').trim();
  if (!s) return { date: '', time: '' };
  const parts = s.split(/\s+/);
  return { date: parts[0] ?? '', time: parts.slice(1).join(' ') };
}

/** Date → «1405/10/20 09:00» (برای مقدار input و نمایش یکدست). */
export function formatJalaliInput(input: Date | null | undefined): string {
  if (!input) return '';
  const t = new Date(input.getTime() + 3.5 * 3600_000); // به وقت تهران
  const j = toJalali(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  return `${j.jy}/${pad2(j.jm)}/${pad2(j.jd)} ${pad2(t.getUTCHours())}:${pad2(t.getUTCMinutes())}`;
}

// ─────────────────────── تنظیمات ───────────────────────

export interface ExamSettingsInput {
  title: string;
  examType: ExamType;
  deliveryMode: DeliveryMode;
  structureMode: StructureMode;
  gradingMode: GradingMode;
  questionBehaviour: QuestionBehaviour;
  gradingMethod: GradingMethod;
  startAtText: string;
  endAtText: string;
  durationMinutes: number;
  graceSeconds: number;
  attemptsAllowed: number;
  passScore: number | null;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  questionsPerPage: number;
  allowBackwardNav: boolean;
  allowReviewBeforeSubmit: boolean;
  lockdownLevel: LockdownLevel;
  webcamRequired: boolean;
  resultPolicy: ResultPolicy;
  reviewPolicy: string;
  gradeComponent: string;
  requireEduApproval: boolean;
  reviewMatrix: ReviewMatrix;
  /** برش‌های تعیین سطح (اختیاری) — در کارنامه اثر ندارد. */
  levelCuts: LevelCut[];
}

export interface ExamSettingsResult {
  ok: boolean;
  errors: string[];
  startAt: Date | null;
  endAt: Date | null;
  /** برش‌های پاک‌سازی‌شده — همین مقدار باید ذخیره شود (نه ورودی خام). */
  levelCuts: LevelCut[];
}

export function validateExamSettings(input: ExamSettingsInput): ExamSettingsResult {
  const errors: string[] = [];
  const title = (input.title ?? '').trim();
  if (title.length < 3) errors.push('عنوان آزمون باید حداقل ۳ نویسه باشد.');
  if (title.length > 200) errors.push('عنوان آزمون بیش از ۲۰۰ نویسه است.');

  const duration = Number(input.durationMinutes);
  if (!Number.isFinite(duration) || duration < 1 || duration > 600) errors.push('مدت آزمون باید بین ۱ تا ۶۰۰ دقیقه باشد.');
  const grace = Number(input.graceSeconds);
  if (!Number.isFinite(grace) || grace < 0 || grace > 600) errors.push('مهلت تحمل شبکه باید بین ۰ تا ۶۰۰ ثانیه باشد.');
  const attempts = Number(input.attemptsAllowed);
  if (!Number.isFinite(attempts) || attempts < 1 || attempts > 20) errors.push('تعداد تلاش باید بین ۱ تا ۲۰ باشد.');
  const perPage = Number(input.questionsPerPage);
  if (!Number.isFinite(perPage) || perPage < 1 || perPage > 50) errors.push('تعداد سؤال در هر صفحه باید بین ۱ تا ۵۰ باشد.');
  if (input.passScore != null && (Number(input.passScore) < 0 || Number(input.passScore) > 20)) {
    errors.push('نمرهٔ قبولی باید بین ۰ تا ۲۰ باشد.');
  }

  const startAt = parseJalaliDateTime(input.startAtText);
  const endAt = parseJalaliDateTime(input.endAtText);
  if (input.startAtText.trim() && !startAt) errors.push('زمان شروع نامعتبر است (نمونه: 1405/10/20 09:00).');
  if (input.endAtText.trim() && !endAt) errors.push('زمان پایان نامعتبر است (نمونه: 1405/10/20 11:00).');
  if (startAt && endAt && startAt.getTime() >= endAt.getTime()) errors.push('زمان پایان باید بعد از شروع باشد.');
  if (startAt && endAt) {
    const windowMin = (endAt.getTime() - startAt.getTime()) / 60_000;
    if (duration > windowMin) errors.push('مدت آزمون از پنجرهٔ زمانی بزرگ‌تر است.');
  }

  if (input.deliveryMode === 'SCHEDULED' && (!startAt || !endAt)) {
    errors.push('برای آزمون هم‌زمان، شروع و پایان الزامی است.');
  }
  if (input.lockdownLevel === 'STRICT' && !input.webcamRequired) {
    // هشدار نیست؛ سیاست شما برای رسمی: نظارت سخت شامل وب‌کم است.
    errors.push('در حالت نظارت سخت، وب‌کم باید فعال باشد.');
  }

  const phases: ReviewPhase[] = ['during', 'immediate', 'open', 'closed'];
  const items: ReviewItem[] = ['MARKS', 'CORRECTNESS', 'CORRECT_ANSWER', 'OWN_ANSWER', 'FEEDBACK', 'GENERAL_FEEDBACK', 'OVERALL_FEEDBACK'];
  for (const p of phases) {
    const list = input.reviewMatrix?.[p];
    if (list && list.some(x => !items.includes(x))) errors.push(`قلم بازخورد نامعتبر در مرحلهٔ ${p}.`);
  }

  // تعیین سطح: ورودی خام را سخت‌گیرانه پاک می‌کنیم. ردیفِ نامعتبر خطا می‌دهد تا
  // سطح ناقص بی‌صدا ذخیره نشود؛ درصد تکراری فقط یک‌بار نگه داشته می‌شود.
  const { cuts: levelCuts, invalid: invalidCuts } = parseLevelCuts(input.levelCuts);
  if (invalidCuts > 0) {
    errors.push('برش تعیین سطح نامعتبر است (برچسب ۱ تا ۲۴ نویسه و درصد ۰ تا ۱۰۰).');
  }

  return { ok: errors.length === 0, errors, startAt, endAt, levelCuts };
}

// ─────────────────────── snapshot ───────────────────────

export interface BankItemLike {
  id: number;
  type: string;
  stem: string;
  stemFormat: string | null;
  answerKeyJson: unknown;
  explanation: string | null;
  partialCreditMode: string | null;
}

export interface BankOptionLike {
  label: string | null;
  body: string;
  isCorrect: number | boolean | null;
  matchKey: string | null;
}

/**
 * snapshot قفل‌شده از سؤال بانک. بعد از انتشار، تغییر بانک روی آزمون اثر ندارد.
 * کلید پاسخ داخل snapshot می‌ماند (فقط سرور) و serializer آن را حذف می‌کند.
 */
export function buildQuestionSnapshot(item: BankItemLike, options: readonly BankOptionLike[]): QuestionSnapshot {
  const opts: QuestionOption[] = options.map(o => ({
    label: o.label ?? '',
    body: o.body,
    isCorrect: o.isCorrect === true || o.isCorrect === 1,
    matchKey: o.matchKey,
  }));
  return {
    type: item.type as QuestionType,
    stem: item.stem,
    stemFormat: (item.stemFormat as QuestionSnapshot['stemFormat']) ?? 'MARKDOWN',
    options: opts,
    answerKey: (item.answerKeyJson as AnswerKey | null) ?? null,
    explanation: item.explanation,
    partialCreditMode: (item.partialCreditMode as QuestionSnapshot['partialCreditMode']) ?? 'PROPORTIONAL',
  };
}

// ─────────────────────── استخر تصادفی ───────────────────────

export interface PoolCandidate {
  id: number;
  type: string;
  difficulty: number | null;
  topicTags: string | null;
  courseId: number | null;
}

export interface PoolRuleInput {
  id?: number;
  tagFilter?: string | null;
  typeFilter?: string | null;
  difficultyMin?: number | null;
  difficultyMax?: number | null;
  drawCount: number;
  drawMode?: 'FIXED' | 'PER_STUDENT';
}

const tagsOf = (s: string | null | undefined): string[] =>
  (s ?? '').split(/[,،]/).map(x => x.trim().toLowerCase()).filter(Boolean);

export function poolEligible(candidates: readonly PoolCandidate[], rule: PoolRuleInput, excludeIds: ReadonlySet<number> = new Set()): PoolCandidate[] {
  const tags = tagsOf(rule.tagFilter);
  const types = (rule.typeFilter ?? '').split(',').map(x => x.trim()).filter(Boolean);
  return candidates.filter(c => {
    if (excludeIds.has(c.id)) return false;
    if (types.length && !types.includes(c.type)) return false;
    if (tags.length) {
      const ct = tagsOf(c.topicTags);
      if (!tags.some(t => ct.includes(t))) return false;
    }
    if (rule.difficultyMin != null && (c.difficulty ?? 0) < rule.difficultyMin) return false;
    if (rule.difficultyMax != null && (c.difficulty ?? 0) > rule.difficultyMax) return false;
    return true;
  });
}

/** انتخاب قطعی با seed؛ اگر تعداد کافی نبود، همان تعداد موجود برمی‌گردد. */
export function pickPoolCandidates(
  candidates: readonly PoolCandidate[],
  rule: PoolRuleInput,
  seed: string,
  excludeIds: ReadonlySet<number> = new Set(),
): PoolCandidate[] {
  const eligible = poolEligible(candidates, rule, excludeIds);
  const shuffled = shuffleWithSeed(eligible, seed);
  return shuffled.slice(0, Math.max(0, Math.min(rule.drawCount, shuffled.length)));
}

// ─────────────────────── آمادگی انتشار ───────────────────────

export interface PublishCheckInput {
  questionsCount: number;
  totalScore: number;
  pools: { rule: PoolRuleInput; eligibleCount: number }[];
  startAt: Date | null;
  endAt: Date | null;
  durationMinutes: number;
}

export function publishReadiness(input: PublishCheckInput): string[] {
  const errors: string[] = [];
  if (input.questionsCount === 0 && input.pools.length === 0) errors.push('هیچ سؤالی انتخاب نشده است.');
  if (input.totalScore <= 0 && input.questionsCount > 0) errors.push('مجموع بارم سؤال‌ها باید بیشتر از صفر باشد.');
  for (const p of input.pools) {
    if (p.eligibleCount < p.rule.drawCount) {
      errors.push(`استخر «${p.rule.tagFilter || 'بدون برچسب'}» فقط ${p.eligibleCount} سؤال واجد شرایط دارد؛ ${p.rule.drawCount} لازم است.`);
    }
  }
  if (input.startAt && input.endAt) {
    if (input.startAt.getTime() >= input.endAt.getTime()) errors.push('پنجرهٔ زمانی نامعتبر است.');
    const windowMin = (input.endAt.getTime() - input.startAt.getTime()) / 60_000;
    if (input.durationMinutes > windowMin) errors.push('مدت آزمون از پنجرهٔ زمانی بزرگ‌تر است.');
  }
  return errors;
}
