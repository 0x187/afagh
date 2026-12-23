/**
 * هستهٔ خالص «پنجرهٔ تقویم آموزشی» (G8-ب) — بدون وابستگی به DB.
 *
 * قاعدهٔ گیت:
 *  - بدون ردیف فعالِ همان kind (مطابق audience) → open:true, reason:'NO_WINDOW' (رفتار پیشین).
 *  - ردیف فعال و now خارج از همهٔ بازه‌ها → open:false با پیام فارسیِ شامل بازه.
 *  - allowAdminOverride → ادمین می‌تواند رد کند (لایهٔ برنامه نتیجه را می‌بیند).
 *  - تداخل بازه‌های هم‌kind → رد.
 */
import { formatJalaliDateTime } from '@/lib/calendar';

export const TERM_WINDOW_KINDS = [
  'ENROLL',
  'LATE_ENROLL',
  'DROP_ADD',
  'EMERGENCY_DROP',
  'EXAMS',
  'THESIS_REVIEW',
] as const;
export type TermWindowKind = (typeof TERM_WINDOW_KINDS)[number];

export const TERM_WINDOW_AUDIENCES = ['STUDENT', 'STAFF', 'ALL'] as const;
export type TermWindowAudience = (typeof TERM_WINDOW_AUDIENCES)[number];

export const TERM_WINDOW_KIND_LABELS: Record<TermWindowKind, string> = {
  ENROLL: 'ثبت‌نام',
  LATE_ENROLL: 'ثبت‌نام با تأخیر',
  DROP_ADD: 'حذف و اضافه',
  EMERGENCY_DROP: 'حذف اضطراری',
  EXAMS: 'امتحانات',
  THESIS_REVIEW: 'بررسی پایان‌نامه',
};

export type TermWindowRow = {
  id?: number;
  kind: string;
  audience: string;
  startsAt: Date | string;
  endsAt: Date | string;
  allowAdminOverride?: boolean | number | null;
  isActive?: boolean | number | null;
  title?: string | null;
};

export type GateReason = 'NO_WINDOW' | 'OPEN' | 'CLOSED' | 'INVALID_RANGE';

export type TermWindowGateResult = {
  open: boolean;
  reason: GateReason;
  message: string;
  /** بازهٔ مرتبط (برای نمایش/لاگ) وقتی بسته است یا بازِ بازه‌دار. */
  matchedWindowId?: number;
  rangeStart?: Date;
  rangeEnd?: Date;
  /** آیا هر ردیف فعالِ مطابق، اجازهٔ عبور ادمین دارد؟ (تصمیم در لایهٔ برنامه) */
  allowAdminOverride: boolean;
};

function toDate(v: Date | string): Date {
  return v instanceof Date ? v : new Date(v);
}

function isActiveRow(w: TermWindowRow): boolean {
  if (w.isActive === undefined || w.isActive === null) return true;
  return w.isActive === true || w.isActive === 1;
}

function allowsOverride(w: TermWindowRow): boolean {
  if (w.allowAdminOverride === undefined || w.allowAdminOverride === null) return false;
  return w.allowAdminOverride === true || w.allowAdminOverride === 1;
}

export function isValidTermWindowKind(kind: string): kind is TermWindowKind {
  return (TERM_WINDOW_KINDS as readonly string[]).includes(kind);
}

export function isValidTermWindowAudience(audience: string): audience is TermWindowAudience {
  return (TERM_WINDOW_AUDIENCES as readonly string[]).includes(audience);
}

/** آیا audience پنجره، مخاطبِ درخواست را پوشش می‌دهد؟ */
export function audienceMatches(windowAudience: string, queryAudience: string): boolean {
  if (windowAudience === 'ALL') return true;
  if (queryAudience === 'ALL') return true;
  return windowAudience === queryAudience;
}

/** اعتبارسنجی بازه: شروع باید قبل از زمان پایان باشد. */
export function validateWindowRange(
  startsAt: Date | string,
  endsAt: Date | string,
): { ok: true } | { ok: false; error: string } {
  const s = toDate(startsAt);
  const e = toDate(endsAt);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) {
    return { ok: false, error: 'تاریخ شروع یا پایان پنجره نامعتبر است.' };
  }
  if (s.getTime() >= e.getTime()) {
    return { ok: false, error: 'زمان شروع باید قبل از زمان پایان باشد.' };
  }
  return { ok: true };
}

function rangesOverlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  // بازه‌ها [start, end] در نظر گرفته می‌شوند؛ تماس مرزی (end == start) تداخل نیست.
  return aStart.getTime() < bEnd.getTime() && bStart.getTime() < aEnd.getTime();
}

export type OverlapConflict = {
  candidateIndex: number;
  otherId?: number;
  otherIndex: number;
};

/**
 * تشخیص تداخل بازه‌های هم‌kind (با در نظر گرفتن audience).
 * فقط ردیف‌های فعال بررسی می‌شوند. دو پنجره وقتی تداخل دارند که kind یکسان،
 * audience آن‌ها با هم برخورد کند و بازهٔ زمانی هم‌پوشانی داشته باشد.
 */
export function findTermWindowOverlaps(
  windows: TermWindowRow[],
  candidate: TermWindowRow,
  options?: { ignoreId?: number },
): OverlapConflict[] {
  const cStart = toDate(candidate.startsAt);
  const cEnd = toDate(candidate.endsAt);
  const conflicts: OverlapConflict[] = [];
  for (let i = 0; i < windows.length; i++) {
    const w = windows[i];
    if (options?.ignoreId != null && w.id != null && w.id === options.ignoreId) continue;
    if (!isActiveRow(w)) continue;
    if (w.kind !== candidate.kind) continue;
    if (!audienceMatches(w.audience, candidate.audience)) continue;
    const wStart = toDate(w.startsAt);
    const wEnd = toDate(w.endsAt);
    if (rangesOverlap(cStart, cEnd, wStart, wEnd)) {
      conflicts.push({ candidateIndex: -1, otherId: w.id, otherIndex: i });
    }
  }
  return conflicts;
}

function fmtRange(start: Date, end: Date): string {
  return `${formatJalaliDateTime(start)} تا ${formatJalaliDateTime(end)}`;
}

function kindLabel(kind: string): string {
  return (TERM_WINDOW_KIND_LABELS as Record<string, string>)[kind] ?? kind;
}

/**
 * ارزیابی گیت پنجره برای یک kind/audience مشخص.
 * windows باید ردیف‌های همان scope (دانشگاه/ترم) باشند؛ این تابع خودش kind/audience/active را فیلتر می‌کند.
 */
export function evaluateTermWindowGate(args: {
  windows: TermWindowRow[];
  kind: string;
  audience: TermWindowAudience | 'STUDENT' | 'STAFF' | 'ALL';
  now?: Date;
}): TermWindowGateResult {
  const now = args.now ?? new Date();
  const relevant = args.windows.filter(
    (w) => isActiveRow(w) && w.kind === args.kind && audienceMatches(w.audience, args.audience),
  );

  if (relevant.length === 0) {
    return {
      open: true,
      reason: 'NO_WINDOW',
      message: 'پنجره‌ای برای این بازه تعریف نشده است؛ دسترسی مطابق رفتار پیشین باز است.',
      allowAdminOverride: false,
    };
  }

  // اگر الان داخل هر بازهٔ فعال مطابق باشیم → باز.
  for (const w of relevant) {
    const s = toDate(w.startsAt);
    const e = toDate(w.endsAt);
    if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) continue;
    if (now.getTime() >= s.getTime() && now.getTime() <= e.getTime()) {
      return {
        open: true,
        reason: 'OPEN',
        message: `پنجرهٔ «${kindLabel(args.kind)}» باز است (${fmtRange(s, e)}).`,
        matchedWindowId: w.id,
        rangeStart: s,
        rangeEnd: e,
        allowAdminOverride: allowsOverride(w),
      };
    }
  }

  // خارج از همهٔ بازه‌ها → بسته. پیام شامل بازه‌های مجاز.
  const rangesText = relevant
    .map((w) => fmtRange(toDate(w.startsAt), toDate(w.endsAt)))
    .join('، ');
  const anyOverride = relevant.some((w) => allowsOverride(w));
  const first = relevant[0];
  const fStart = toDate(first.startsAt);
  const fEnd = toDate(first.endsAt);
  return {
    open: false,
    reason: 'CLOSED',
    message: `پنجرهٔ «${kindLabel(args.kind)}» در حال حاضر بسته است. بازه‌های مجاز: ${rangesText}.`,
    matchedWindowId: first.id,
    rangeStart: Number.isNaN(fStart.getTime()) ? undefined : fStart,
    rangeEnd: Number.isNaN(fEnd.getTime()) ? undefined : fEnd,
    allowAdminOverride: anyOverride,
  };
}

/** اعتبارسنجی کامل برای ایجاد/ویرایش (بازه + تداخل). */
export function validateTermWindowCandidate(args: {
  existing: TermWindowRow[];
  candidate: TermWindowRow;
  ignoreId?: number;
}): { ok: true } | { ok: false; error: string } {
  if (!isValidTermWindowKind(args.candidate.kind)) {
    return { ok: false, error: 'نوع پنجره نامعتبر است.' };
  }
  if (!isValidTermWindowAudience(args.candidate.audience)) {
    return { ok: false, error: 'مخاطب پنجره نامعتبر است.' };
  }
  const range = validateWindowRange(args.candidate.startsAt, args.candidate.endsAt);
  if (!range.ok) return range;

  const overlaps = findTermWindowOverlaps(args.existing, args.candidate, { ignoreId: args.ignoreId });
  if (overlaps.length > 0) {
    return {
      ok: false,
      error: 'بازهٔ این پنجره با پنجرهٔ فعال دیگری از همان نوع تداخل دارد.',
    };
  }
  return { ok: true };
}
