/**
 * موتور قواعدِ «نظرسنجی عمومی/انتخابات» (P3-02) — خالص، بدون وابستگی به DB/Next.
 *
 * چرا یک ماژول جدا: همهٔ تصمیم‌های «چه کسی، کی و با چه شرایطی می‌تواند رأی دهد»
 * باید شفاف، واحد و بدون ابهام باشند تا هم UI و هم اکشن سرور دقیقاً از همان
 * قواعد پیروی کنند (تست‌ها این هم‌سانی را قفل می‌کنند) و هیچ‌جا متنِ خام
 * انگلیسیِ کد به کاربر نمایش داده نشود.
 *
 * قراردادهای این ماژول:
 *  • رأی‌گیری فقط در بازهٔ `startsAt..endsAt` و با وضعیت `OPEN` مجاز است؛
 *  • مخاطب (`audience`) نقشِ کاربر را می‌سنجد (ADMIN همیشه مجاز است)؛
 *  • هر کاربر یک‌بار رأی می‌دهد (یکتایی در DB + اینجا)؛
 *  • نتایج تجمیعی‌اند؛ شناسهٔ رأی‌دهنده هرگز در خروجی نمی‌آید؛
 *  • گزینه‌ها فقط پیش از ثبتِ اولین رأی قابل ویرایش‌اند (صیانت از آرای موجود).
 */

import { faDigits } from './calendar';

// ── انواع و برچسب‌های فارسی ────────────────────────────────────────────────

export type PollKind = 'POLL' | 'ELECTION';
export type PollAudience = 'STUDENT' | 'PROFESSOR' | 'ALL';
export type PollStatus = 'DRAFT' | 'OPEN' | 'CLOSED';
export type ResultsVisibility = 'LIVE' | 'AFTER_CLOSE' | 'NEVER';

export const POLL_KINDS: { value: PollKind; label: string }[] = [
  { value: 'POLL', label: 'نظرسنجی' },
  { value: 'ELECTION', label: 'انتخابات' },
];

export const POLL_AUDIENCES: { value: PollAudience; label: string }[] = [
  { value: 'STUDENT', label: 'دانشجویان' },
  { value: 'PROFESSOR', label: 'اساتید' },
  { value: 'ALL', label: 'همه (دانشجو و استاد)' },
];

export const POLL_STATUSES: { value: PollStatus; label: string }[] = [
  { value: 'DRAFT', label: 'پیش‌نویس' },
  { value: 'OPEN', label: 'باز' },
  { value: 'CLOSED', label: 'بسته' },
];

export const POLL_RESULTS_VISIBILITIES: { value: ResultsVisibility; label: string }[] = [
  { value: 'LIVE', label: 'هم‌زمان با رأی‌گیری' },
  { value: 'AFTER_CLOSE', label: 'پس از پایان رأی‌گیری' },
  { value: 'NEVER', label: 'هرگز (فقط شمارش داخلی)' },
];

export const POLL_TITLE_MAX = 200;
export const POLL_DESC_MAX = 2000;
export const POLL_OPTION_MAX = 200;
export const POLL_MIN_OPTIONS = 2;
export const POLL_MAX_OPTIONS = 20;
export const POLL_MAX_CHOICES_MAX = 10;

// ── نرمال‌سازی ─────────────────────────────────────────────────────────────

export function toDateOrNull(v: unknown): Date | null {
  if (v === null || v === undefined || v === '') return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function normalizePollKind(v: unknown): PollKind | null {
  const s = String(v ?? '').trim().toUpperCase();
  return s === 'POLL' || s === 'ELECTION' ? s : null;
}

export function normalizePollAudience(v: unknown): PollAudience | null {
  const s = String(v ?? '').trim().toUpperCase();
  return s === 'STUDENT' || s === 'PROFESSOR' || s === 'ALL' ? s : null;
}

export function normalizePollStatus(v: unknown): PollStatus | null {
  const s = String(v ?? '').trim().toUpperCase();
  return s === 'DRAFT' || s === 'OPEN' || s === 'CLOSED' ? s : null;
}

export function normalizeResultsVisibility(v: unknown): ResultsVisibility | null {
  const s = String(v ?? '').trim().toUpperCase();
  return s === 'LIVE' || s === 'AFTER_CLOSE' || s === 'NEVER' ? s : null;
}

// ── شکل سطرِ خوانده‌شده از DB (هر جایی که بخواهیم قاعده اعمال کنیم) ────────

export type PollLike = {
  id?: number;
  universityId?: number | null;
  kind?: string | null;
  title?: string | null;
  description?: string | null;
  audience?: string | null;
  status?: string | null;
  maxChoices?: number | null;
  showResults?: string | null;
  startsAt?: Date | string | null;
  endsAt?: Date | string | null;
};

// ── قواعد زمان/وضعیت/مخاطب ───────────────────────────────────────────────

/** آیا لحظهٔ `now` داخل پنجرهٔ رأی‌گیری است؟ (شامل دو سر) */
export function isWithinWindow(poll: PollLike, now: Date): boolean {
  const start = toDateOrNull(poll.startsAt);
  const end = toDateOrNull(poll.endsAt);
  if (!start || !end) return false;
  return now >= start && now <= end;
}

/** آیا نقش‌های کاربر مشمولِ مخاطبِ این رأی‌گیری هستند؟ */
export function isAudienceEligible(audience: PollAudience, roles: string[]): boolean {
  const list = Array.isArray(roles) ? roles : [];
  // ADMIN (که requireRole همیشه به‌عنوان مجاز می‌شناسد) در هر مخاطبی مجاز است.
  if (list.includes('ADMIN')) return true;
  if (audience === 'ALL') return list.length > 0;
  if (audience === 'STUDENT') return list.includes('STUDENT');
  return list.includes('PROFESSOR');
}

/** گذارهای مجاز وضعیت — بستنِ باز و بازکردنِ بسته مجاز، بازگشت به پیش‌نویس نه. */
export function canTransition(from: PollStatus, to: PollStatus): boolean {
  if (from === to) return false;
  if (to === 'DRAFT') return false; // بازگشت به پیش‌نویس ممکن است آرای موجود را بی‌اعتبار کند
  if (from === 'DRAFT') return to === 'OPEN';
  return to === 'CLOSED' || to === 'OPEN'; // OPEN↔CLOSED
}

/** فازِ نمایشیِ رأی‌گیری برای UI (برچسب فارسی در UI تولید می‌شود) */
export function pollPhase(poll: PollLike, now: Date): PollStatus | 'SCHEDULED' | 'ENDED' {
  const status = normalizePollStatus(poll.status) ?? 'DRAFT';
  if (status !== 'OPEN') return status;
  if (!isWithinWindow(poll, now)) {
    const start = toDateOrNull(poll.startsAt);
    if (start && now < start) return 'SCHEDULED';
    return 'ENDED';
  }
  return 'OPEN';
}

/** ویرایش گزینه‌ها فقط پیش از ثبتِ اولین رأی (صیانت از آرای ثبت‌شده) */
export function canEditOptions(voteCount: number): boolean {
  return Number.isFinite(voteCount) && voteCount <= 0;
}

/** ویرایش پنجرهٔ زمانی فقط در پیش‌نویس (بازهٔ رأی‌گیریِ باز نباید جابه‌جا شود) */
export function canEditWindow(poll: PollLike): boolean {
  return (normalizePollStatus(poll.status) ?? 'DRAFT') === 'DRAFT';
}

/** حذف فقط پیش‌نویسِ بدون رأی */
export function canDeletePoll(poll: PollLike, voteCount: number): boolean {
  return (normalizePollStatus(poll.status) ?? 'DRAFT') === 'DRAFT' && canEditOptions(voteCount);
}

/** آیا نتایج (تجمیعی) برای غیرِمدیر در لحظهٔ `now` قابل نمایش است؟ */
export function canViewResults(poll: PollLike, now: Date): boolean {
  const vis = normalizeResultsVisibility(poll.showResults) ?? 'AFTER_CLOSE';
  if (vis === 'NEVER') return false;
  if (vis === 'LIVE') return (normalizePollStatus(poll.status) ?? 'DRAFT') !== 'DRAFT';
  const status = normalizePollStatus(poll.status) ?? 'DRAFT';
  if (status === 'CLOSED') return true;
  const end = toDateOrNull(poll.endsAt);
  return status === 'OPEN' && !!end && now > end;
}

// ── ارزیابی یک تلاشِ رأی ───────────────────────────────────────────────────

export type VoteDenyCode =
  | 'DRAFT'
  | 'CLOSED'
  | 'NOT_STARTED'
  | 'ENDED'
  | 'NOT_ELIGIBLE'
  | 'ALREADY_VOTED'
  | 'EMPTY'
  | 'INVALID_OPTION'
  | 'TOO_MANY_CHOICES';

export type VoteEvaluation =
  | { ok: true }
  | { ok: false; code: VoteDenyCode; message: string };

export type VoteAttempt = {
  poll: PollLike;
  roles: string[];
  now: Date;
  /** گزینه‌های انتخابیِ کاربر (بدون تکرار) */
  optionIds: number[];
  /** گزینه‌های معتبرِ همین رأی‌گیری */
  knownOptionIds: number[];
  /** تعداد رأی‌های ثبت‌شدهٔ خودِ همین کاربر در این رأی‌گیری */
  castCount: number;
};

const DENY_MESSAGES: Record<VoteDenyCode, string> = {
  DRAFT: 'این رأی‌گیری هنوز منتشر نشده است.',
  CLOSED: 'رأی‌گیری بسته شده است.',
  NOT_STARTED: 'رأی‌گیری هنوز آغاز نشده است.',
  ENDED: 'مهلت رأی‌گیری پایان یافته است.',
  NOT_ELIGIBLE: 'شما در مخاطبان این رأی‌گیری نیستید.',
  ALREADY_VOTED: 'شما قبلاً در این رأی‌گیری شرکت کرده‌اید.',
  EMPTY: 'دست‌کم یک گزینه را انتخاب کنید.',
  INVALID_OPTION: 'گزینهٔ انتخاب‌شده معتبر نیست.',
  TOO_MANY_CHOICES: '',
};

const deny = (code: VoteDenyCode, message?: string): VoteEvaluation => ({
  ok: false,
  code,
  message: message ?? DENY_MESSAGES[code],
});

/**
 * بررسی کاملِ یک تلاشِ رأی — ترتیب بررسی‌ها بخشی از قرارداد است:
 * وضعیت → پنجره → مخاطب → تکرار → اعتبار گزینه‌ها → سقف انتخاب.
 */
export function evaluateVote(attempt: VoteAttempt): VoteEvaluation {
  const { poll, roles, now, optionIds, knownOptionIds, castCount } = attempt;
  const status = normalizePollStatus(poll.status) ?? 'DRAFT';

  if (status === 'DRAFT') return deny('DRAFT');
  if (status === 'CLOSED') return deny('CLOSED');

  const start = toDateOrNull(poll.startsAt);
  const end = toDateOrNull(poll.endsAt);
  if (!start || !end) return deny('DRAFT', 'بازهٔ زمانی این رأی‌گیری تعریف نشده است.');
  if (now < start) return deny('NOT_STARTED');
  if (now > end) return deny('ENDED');

  const audience = normalizePollAudience(poll.audience) ?? 'STUDENT';
  if (!isAudienceEligible(audience, roles)) return deny('NOT_ELIGIBLE');

  if (castCount > 0) return deny('ALREADY_VOTED');

  const ids = Array.from(new Set(optionIds.map(Number).filter(Number.isInteger)));
  if (ids.length === 0) return deny('EMPTY');

  const known = new Set(knownOptionIds.map(Number));
  if (ids.some(id => !known.has(id))) return deny('INVALID_OPTION');

  const maxChoices = Math.max(1, Number(poll.maxChoices ?? 1) || 1);
  if (ids.length > maxChoices) {
    return deny('TOO_MANY_CHOICES', `حداکثر ${faDigits(maxChoices)} گزینه قابل انتخاب است.`);
  }

  return { ok: true };
}

// ── اعتبارسنجی ورودیِ مدیر ────────────────────────────────────────────────

export type PollInput = {
  id?: unknown;
  title?: unknown;
  description?: unknown;
  kind?: unknown;
  audience?: unknown;
  status?: unknown;
  maxChoices?: unknown;
  showResults?: unknown;
  startsAt?: unknown;
  endsAt?: unknown;
  options?: unknown;
};

export type PollValue = {
  title: string;
  description: string;
  kind: PollKind;
  audience: PollAudience;
  status: PollStatus;
  maxChoices: number;
  showResults: ResultsVisibility;
  startsAt: Date;
  endsAt: Date;
  options: string[];
};

export type PollValidationResult = { ok: boolean; errors: string[]; value: PollValue | null };

/** ایجاد/ویرایش رأی‌گیری — خطاهای فارسی، بدون هیچ متنِ خامِ انگلیسی. */
export function validatePollInput(input: PollInput): PollValidationResult {
  const errors: string[] = [];

  const title = String(input.title ?? '').trim();
  if (!title) errors.push('عنوان رأی‌گیری الزامی است.');
  else if (title.length > POLL_TITLE_MAX) errors.push(`عنوان نباید بیش از ${faDigits(POLL_TITLE_MAX)} کاراکتر باشد.`);

  const description = String(input.description ?? '').trim();
  if (description.length > POLL_DESC_MAX) errors.push(`توضیح نباید بیش از ${faDigits(POLL_DESC_MAX)} کاراکتر باشد.`);

  const kind = normalizePollKind(input.kind ?? 'POLL') ?? 'POLL';
  const audience = normalizePollAudience(input.audience ?? 'STUDENT');
  if (!audience) errors.push('مخاطب رأی‌گیری نامعتبر است.');

  // هنگام ایجاد فقط پیش‌نویس/باز مجاز است؛ «بسته» فقط از مسیر گذار وضعیت.
  const status = normalizePollStatus(input.status ?? 'DRAFT');
  if (!status) errors.push('وضعیت رأی‌گیری نامعتبر است.');

  const showResults = normalizeResultsVisibility(input.showResults ?? 'AFTER_CLOSE');
  if (!showResults) errors.push('نحوهٔ نمایش نتایج نامعتبر است.');

  const rawOptions = Array.isArray(input.options) ? input.options : [];
  const options: string[] = [];
  for (const raw of rawOptions) {
    const t = String((raw as { title?: unknown })?.title ?? raw ?? '').trim();
    if (t) options.push(t);
  }
  if (options.length < POLL_MIN_OPTIONS) errors.push(`دست‌کم ${faDigits(POLL_MIN_OPTIONS)} گزینه لازم است.`);
  else if (options.length > POLL_MAX_OPTIONS) errors.push(`بیش از ${faDigits(POLL_MAX_OPTIONS)} گزینه مجاز نیست.`);
  const seen = new Set<string>();
  for (const t of options) {
    if (t.length > POLL_OPTION_MAX) errors.push(`متن گزینه نباید بیش از ${faDigits(POLL_OPTION_MAX)} کاراکتر باشد.`);
    if (seen.has(t)) errors.push(`گزینهٔ «${t}» تکراری است.`);
    seen.add(t);
  }

  const rawMax = Number(input.maxChoices ?? 1);
  const maxChoices = Number.isInteger(rawMax) ? rawMax : NaN;
  if (!Number.isFinite(maxChoices) || maxChoices < 1 || maxChoices > POLL_MAX_CHOICES_MAX) {
    errors.push(`سقف انتخاب باید عددی بین ${faDigits(1)} و ${faDigits(POLL_MAX_CHOICES_MAX)} باشد.`);
  } else if (options.length > 0 && maxChoices > options.length) {
    errors.push('سقف انتخاب نمی‌تواند بیش از تعداد گزینه‌ها باشد.');
  }

  const startsAt = toDateOrNull(input.startsAt);
  const endsAt = toDateOrNull(input.endsAt);
  if (!startsAt) errors.push('زمان شروع نامعتبر است.');
  if (!endsAt) errors.push('زمان پایان نامعتبر است.');
  if (startsAt && endsAt && startsAt >= endsAt) errors.push('زمان پایان باید بعد از زمان شروع باشد.');

  if (errors.length > 0 || !audience || !status || !showResults || !startsAt || !endsAt) {
    return { ok: false, errors, value: null };
  }

  return {
    ok: true,
    errors: [],
    value: {
      title,
      description,
      kind,
      audience,
      status,
      maxChoices,
      showResults,
      startsAt,
      endsAt,
      options,
    },
  };
}

// ── خلاصهٔ نتایج (تجمیعی، بدون شناسهٔ رأی‌دهنده) ──────────────────────────

export type PollResultOption = { id: number; title: string; votes: number; percent: number };

/**
 * درصدِ هر گزینه از کل رأی‌ها — رأی سفید/بی‌اعتبار نداریم؛ کل = مجموع رأی‌ها.
 * (جمعِ درصدها ممکن است با گرد کردن ۱۰۰ نشود؛ این رایج و پذیرفته است.)
 */
export function summarizeVotes(
  options: { id: number; title: string }[],
  counts: Record<number, number>,
): { options: PollResultOption[]; total: number } {
  const total = options.reduce((s, o) => s + (Number(counts[o.id]) || 0), 0);
  return {
    total,
    options: options.map(o => {
      const votes = Number(counts[o.id]) || 0;
      return {
        id: o.id,
        title: o.title,
        votes,
        percent: total > 0 ? Math.round((votes / total) * 100) : 0,
      };
    }),
  };
}
