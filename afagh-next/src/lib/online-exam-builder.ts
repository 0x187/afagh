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
import { normalizeExamDate, toLatinDigits } from '@/lib/shamsi';
import { normalizeQuestionMedia } from '@/lib/question-media';
import { GRADE_SYNC_MODES, type GradeSyncMode } from '@/lib/online-exam-grade-sync';
import { EXAM_TYPES, GRADING_METHODS, LOCKDOWN_LEVELS } from '@/lib/online-exam-types';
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
  /** توضیحات / راهنمای آزمون — در صفحهٔ اول آزمون برای دانشجو نمایش داده می‌شود. */
  description?: string;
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
  /** فاصلهٔ عکس وب‌کم (ثانیه) — ۳۰ تا ۶۰۰؛ پیش‌فرض ۹۰. */
  webcamIntervalSeconds?: number;
  resultPolicy: ResultPolicy;
  reviewPolicy: string;
  gradeComponent: string;
  gradeSyncMode: GradeSyncMode;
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

/**
 * زمان شروع ذخیره‌شده در جدول برنامه‌ریزی (schedules با scheduleType='EXAM') → متن شمسی.
 * ستون `schedules.examDate` برچسبِ شمسی است (`1405-10-20` / `1405/10/20`) هرچند دادهٔ قدیمی میلادی هم دارد؛
 * `normalizeExamDate` هر دو را می‌شناسد تا تاریخ شمسی دوباره به میلادی تبدیل نشود (باگ سال ۷۸۴).
 */
export function plannedStartText(examDate: string | null | undefined, startTime: string | null | undefined): string | null {
  if (!examDate || !startTime) return null;
  const jDate = normalizeExamDate(examDate);
  const t = /^(\d{1,2}):(\d{2})/.exec(toLatinDigits(String(startTime).trim()));
  if (!jDate || !t) return null;
  const hour = Number(t[1]);
  const minute = Number(t[2]);
  if (hour > 23 || minute > 59) return null;
  return `${jDate} ${pad2(hour)}:${t[2]}`;
}

/** انواع آزمون رسمیِ پیش‌فرض (قابل تغییر از تنظیمات مدیر) — یک‌بار، هم‌زمان و با پایان خودکار از مدت. */
export const DEFAULT_FORMAL_EXAM_TYPES = ['FINAL', 'MIDTERM'] as const;

/** رشتهٔ تنظیمات («FINAL,MIDTERM» یا «پایان‌ترم») → فهرست کدهای معتبر نوع آزمون. */
export function parseFormalExamTypes(raw: string | null | undefined): ExamType[] {
  const valid = new Set<string>(EXAM_TYPES);
  const out: ExamType[] = [];
  for (const token of String(raw ?? '').split(/[,،;|\s]+/).map(s => s.trim()).filter(Boolean)) {
    const upper = token.toUpperCase();
    if (valid.has(upper)) {
      if (!out.includes(upper as ExamType)) out.push(upper as ExamType);
      continue;
    }
    // پذیرش نام فارسی نوع آزمون هم بی‌ضرر است
    const faMap: Record<string, ExamType> = {
      'کوییز': 'QUIZ', 'میان‌ترم': 'MIDTERM', 'پایان‌ترم': 'FINAL', 'جبرانی': 'MAKEUP',
      'تعیین سطح': 'PLACEMENT', 'تمرینی': 'PRACTICE', 'جامع': 'COMPREHENSIVE', 'مهارتی': 'SKILLS',
    };
    const mapped = faMap[token];
    if (mapped && !out.includes(mapped)) out.push(mapped);
  }
  return out;
}

/** آیا این نوع آزمون مشمول قواعد قفل (رسمی) است؟ */
export function isFormalExamType(
  examType: string,
  formalTypes: readonly string[] = DEFAULT_FORMAL_EXAM_TYPES,
): boolean {
  return formalTypes.includes(examType);
}

/** برای آزمون‌های رسمی، تلاش/شیوهٔ تحویل/زمان پایان را بر اساس قواعد ثابت نرمال می‌کند. */
export function normalizeFormalExamSettings(
  input: ExamSettingsInput,
  formalTypes: readonly string[] = DEFAULT_FORMAL_EXAM_TYPES,
): ExamSettingsInput {
  if (!isFormalExamType(input.examType, formalTypes)) return input;
  const startAt = parseJalaliDateTime(input.startAtText);
  const duration = Number(input.durationMinutes);
  // پایان فقط وقتی خالی باشد از «شروع + مدت» پیش‌پر می‌شود؛ مقدار واردشدهٔ استاد محترم است.
  let endAtText = input.endAtText;
  if (!endAtText.trim() && startAt && Number.isFinite(duration) && duration > 0) {
    endAtText = formatJalaliInput(new Date(startAt.getTime() + duration * 60_000));
  }
  return {
    ...input,
    attemptsAllowed: 1,
    deliveryMode: 'SCHEDULED',
    endAtText,
  };
}

export function validateExamSettings(input: ExamSettingsInput): ExamSettingsResult {
  const errors: string[] = [];
  const title = (input.title ?? '').trim();
  if (title.length < 3) errors.push('عنوان آزمون باید حداقل ۳ نویسه باشد.');
  if (title.length > 200) errors.push('عنوان آزمون بیش از ۲۰۰ نویسه است.');
  if (!(EXAM_TYPES as readonly string[]).includes(String(input.examType))) errors.push('نوع آزمون نامعتبر است.');
  if (!(LOCKDOWN_LEVELS as readonly string[]).includes(String(input.lockdownLevel))) errors.push('سطح نظارت نامعتبر است.');
  if (!(GRADING_METHODS as readonly string[]).includes(String(input.gradingMethod))) errors.push('روش نمره‌دهی نامعتبر است.');
  if (!(GRADE_SYNC_MODES as readonly string[]).includes(String(input.gradeSyncMode))) errors.push('حالت هم‌گام‌سازی کارنامه نامعتبر است.');

  const duration = Number(input.durationMinutes);
  if (!Number.isFinite(duration) || duration < 1 || duration > 600) errors.push('مدت آزمون باید بین ۱ تا ۶۰۰ دقیقه باشد.');
  const grace = Number(input.graceSeconds);
  if (!Number.isFinite(grace) || grace < 0 || grace > 600) errors.push('مهلت تحمل شبکه باید بین ۰ تا ۶۰۰ ثانیه باشد.');
  const attempts = Number(input.attemptsAllowed);
  if (!Number.isFinite(attempts) || attempts < 1 || attempts > 20) errors.push('تعداد تلاش باید بین ۱ تا ۲۰ باشد.');
  // رانر فعلی هر بار یک سؤال نمایش می‌دهد (صفحه‌بندی چندسؤالی پیاده نشده است)؛
  // مقدار ذخیره‌شده باید دقیقاً ۱ باشد تا تنظیمات با رفتار واقعی هم‌خوان بماند.
  const perPage = Number(input.questionsPerPage);
  if (!Number.isFinite(perPage) || perPage !== 1) errors.push('در نسخهٔ فعلی هر صفحه یک سؤال نمایش داده می‌شود؛ «سؤال در هر صفحه» باید ۱ باشد.');
  if (input.passScore != null && (!Number.isFinite(Number(input.passScore)) || Number(input.passScore) < 0 || Number(input.passScore) > 20)) {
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
  negativeScore?: string | number | null;
  mediaJson?: unknown;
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
    negativeScore: Math.max(0, Number(item.negativeScore ?? 0) || 0),
    media: normalizeQuestionMedia(item.mediaJson),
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
  scoreEach?: number;
  drawMode?: 'FIXED' | 'PER_STUDENT';
}

/** یک سؤال واجد شرایطِ استخر که در لحظهٔ انتشار با snapshot خودش منجمد شده است. */
export interface FrozenPoolItem {
  id: number;
  type: string;
  difficulty: number | null;
  topicTags: string | null;
  courseId: number | null;
  snapshot: QuestionSnapshot;
}

export interface FrozenPoolSnapshot {
  ownerStaffId: number | null;
  frozenAt: string;
  items: FrozenPoolItem[];
}

/**
 * خواندن امن `frozenPoolJson` از DB — ساختار نامعتبر ⇒ آرایهٔ خالی (نه throw در میان آزمون).
 */
export function parseFrozenPoolItems(raw: unknown): FrozenPoolItem[] {
  if (!raw || typeof raw !== 'object') return [];
  const list = (raw as { items?: unknown }).items;
  if (!Array.isArray(list)) return [];
  const out: FrozenPoolItem[] = [];
  for (const x of list) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Partial<FrozenPoolItem>;
    if (typeof o.id !== 'number' || !Number.isInteger(o.id) || o.id <= 0) continue;
    if (typeof o.type !== 'string' || !o.snapshot || typeof o.snapshot !== 'object') continue;
    out.push({
      id: o.id,
      type: o.type,
      difficulty: typeof o.difficulty === 'number' ? o.difficulty : null,
      topicTags: typeof o.topicTags === 'string' ? o.topicTags : null,
      courseId: typeof o.courseId === 'number' ? o.courseId : null,
      snapshot: o.snapshot as QuestionSnapshot,
    });
  }
  return out;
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
  /** نمرهٔ کل مطلوب (مجموع بارم) — ۰ یا undefined = بدون بررسی. */
  targetTotalScore?: number;
}

export function publishReadiness(input: PublishCheckInput): string[] {
  const errors: string[] = [];
  const poolScore = input.pools.reduce((s, p) => s + p.rule.drawCount * Number(p.rule.scoreEach ?? 0), 0);
  if (input.questionsCount === 0 && input.pools.length === 0) errors.push('هیچ سؤالی انتخاب نشده است.');
  if (input.totalScore <= 0 && poolScore <= 0 && (input.questionsCount > 0 || input.pools.length > 0)) {
    errors.push('مجموع بارم سؤال‌ها باید بیشتر از صفر باشد.');
  }
  if (input.targetTotalScore && input.targetTotalScore > 0 && (input.questionsCount > 0 || input.pools.length > 0)) {
    const expected = input.totalScore + poolScore;
    if (Math.abs(expected - input.targetTotalScore) > 0.001) {
      errors.push(`مجموع بارم آزمون (${expected}) با نمرهٔ کل (${input.targetTotalScore}) برابر نیست؛ بارم سؤال‌ها را در بخش سؤال‌ها اصلاح کنید.`);
    }
  }
  for (const p of input.pools) {
    if (p.eligibleCount < p.rule.drawCount) {
      errors.push(`قاعدهٔ انتخاب تصادفی «${p.rule.tagFilter || 'بدون برچسب'}» فقط ${p.eligibleCount} سؤال واجد شرایط دارد؛ ${p.rule.drawCount} لازم است.`);
    }
  }
  if (input.startAt && input.endAt) {
    if (input.startAt.getTime() >= input.endAt.getTime()) errors.push('پنجرهٔ زمانی نامعتبر است.');
    const windowMin = (input.endAt.getTime() - input.startAt.getTime()) / 60_000;
    if (input.durationMinutes > windowMin) errors.push('مدت آزمون از پنجرهٔ زمانی بزرگ‌تر است.');
  }
  return errors;
}
