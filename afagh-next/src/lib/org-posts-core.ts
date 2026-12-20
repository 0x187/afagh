/**
 * هستهٔ خالص «پست سازمانی» (G8-الف) — بدون وابستگی به DB/Next.
 *
 * قواعد:
 *  - اعتبارسنجی کد/عنوان پست.
 *  - بازهٔ تخصیص معتبر است اگر startsAt <= now < endsAt (و endsAt تهی = بدون پایان) و isActive باشد.
 *  - «پست فعال کاربر در لحظهٔ now» = تخصیص‌های فعالِ آن کاربر در همان دانشگاه.
 *  - قاعدهٔ جایگزینی: ثبت تخصیص جدید، تخصیص‌های فعال قبلی همان کاربر (در همان دانشگاه) را غیرفعال می‌کند.
 */
import { faDigits } from './calendar';

export const ORG_POST_CODE_MAX = 30;
export const ORG_POST_TITLE_MAX = 150;
export const ORG_POST_DESC_MAX = 2000;

export type OrgPostInput = {
  code?: unknown;
  title?: unknown;
  description?: unknown;
  isActive?: unknown;
};

export type OrgPostValue = {
  code: string;
  title: string;
  description: string;
  isActive: number;
};

export type ValidationResult<T> = { ok: boolean; errors: string[]; value: T | null };

export type AssignmentLike = {
  id?: number;
  userId?: number | null;
  postId?: number | null;
  universityId?: number | null;
  startsAt?: Date | string | null;
  endsAt?: Date | string | null;
  isActive?: number | boolean | null;
};

export type AssignmentInput = {
  userId?: unknown;
  postId?: unknown;
  startsAt?: unknown;
  endsAt?: unknown;
  isActive?: unknown;
};

export type AssignmentValue = {
  userId: number;
  postId: number;
  startsAt: Date;
  endsAt: Date | null;
  isActive: number;
};

export function toDateOrNull(v: unknown): Date | null {
  if (v === null || v === undefined || v === '') return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}

function toBoolInt(v: unknown, fallback = 1): number {
  if (v === false || v === 0 || v === '0' || v === 'false') return 0;
  if (v === true || v === 1 || v === '1' || v === 'true') return 1;
  return fallback;
}

function toPositiveInt(v: unknown): number | null {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

/** نرمال‌سازی کد پست: حذف فاصلهٔ اطراف و یکسان‌سازی حروف لاتین به بزرگ. */
export function normalizeOrgPostCode(v: unknown): string {
  return String(v ?? '').trim().toUpperCase();
}

export function normalizeOrgPostTitle(v: unknown): string {
  return String(v ?? '').trim();
}

/** اعتبارسنجی ورودی پست سازمانی. */
export function validateOrgPostInput(input: OrgPostInput): ValidationResult<OrgPostValue> {
  const errors: string[] = [];
  const code = normalizeOrgPostCode(input.code);
  const title = normalizeOrgPostTitle(input.title);
  const description = String(input.description ?? '').trim();
  const isActive = toBoolInt(input.isActive, 1);

  if (!code) errors.push('کد پست الزامی است.');
  else if (code.length > ORG_POST_CODE_MAX) {
    errors.push(`کد پست نباید بیشتر از ${faDigits(ORG_POST_CODE_MAX)} نویسه باشد.`);
  } else if (!/^[A-Z0-9_-]+$/.test(code)) {
    errors.push('کد پست فقط می‌تواند شامل حروف لاتین، رقم، خط تیره و زیرخط باشد.');
  }

  if (!title) errors.push('عنوان پست الزامی است.');
  else if (title.length > ORG_POST_TITLE_MAX) {
    errors.push(`عنوان پست نباید بیشتر از ${faDigits(ORG_POST_TITLE_MAX)} نویسه باشد.`);
  }

  if (description.length > ORG_POST_DESC_MAX) {
    errors.push(`توضیح پست نباید بیشتر از ${faDigits(ORG_POST_DESC_MAX)} نویسه باشد.`);
  }

  if (errors.length > 0) return { ok: false, errors, value: null };
  return { ok: true, errors: [], value: { code, title, description, isActive } };
}

/**
 * اعتبارسنجی بازهٔ تخصیص.
 * قاعده: startsAt الزامی؛ endsAt یا تهی است یا باید بعد از startsAt باشد.
 */
export function validateAssignmentInput(input: AssignmentInput): ValidationResult<AssignmentValue> {
  const errors: string[] = [];
  const userId = toPositiveInt(input.userId);
  const postId = toPositiveInt(input.postId);
  const startsAt = toDateOrNull(input.startsAt);
  const endsAt = toDateOrNull(input.endsAt);
  const isActive = toBoolInt(input.isActive, 1);

  if (!userId) errors.push('شناسهٔ کاربر نامعتبر است.');
  if (!postId) errors.push('شناسهٔ پست نامعتبر است.');
  if (!startsAt) errors.push('زمان شروع تخصیص الزامی است.');
  if (input.endsAt !== undefined && input.endsAt !== null && input.endsAt !== '' && !endsAt) {
    errors.push('زمان پایان تخصیص نامعتبر است.');
  }
  if (startsAt && endsAt && endsAt <= startsAt) {
    errors.push('زمان پایان تخصیص باید بعد از زمان شروع باشد.');
  }

  if (errors.length > 0 || !userId || !postId || !startsAt) {
    return { ok: false, errors, value: null };
  }
  return { ok: true, errors: [], value: { userId, postId, startsAt, endsAt, isActive } };
}

/** آیا بازهٔ تخصیص در لحظهٔ now فعال است؟ (startsAt <= now < endsAt؛ endsAt تهی = بدون پایان) */
export function isAssignmentWindowActive(assignment: AssignmentLike, now: Date): boolean {
  const start = toDateOrNull(assignment.startsAt);
  if (!start) return false;
  if (now < start) return false;
  const end = toDateOrNull(assignment.endsAt);
  if (end && now >= end) return false;
  return true;
}

/** تخصیص در لحظهٔ now فعال است اگر isActive باشد و داخل بازه باشد. */
export function isAssignmentActiveAt(assignment: AssignmentLike, now: Date): boolean {
  const active = assignment.isActive === true || assignment.isActive === 1;
  if (!active) return false;
  return isAssignmentWindowActive(assignment, now);
}

/** تخصیص‌های فعال یک کاربر در لحظهٔ now (همان دانشگاه). */
export function getActiveAssignmentsForUser(
  assignments: AssignmentLike[],
  userId: number,
  now: Date,
  universityId?: number,
): AssignmentLike[] {
  return (assignments ?? []).filter((a) => {
    if (Number(a.userId) !== Number(userId)) return false;
    if (universityId !== undefined && Number(a.universityId) !== Number(universityId)) return false;
    return isAssignmentActiveAt(a, now);
  });
}

/** شناسهٔ پست‌های فعال یک کاربر در لحظهٔ now (یکتا). */
export function getActivePostIdsForUser(
  assignments: AssignmentLike[],
  userId: number,
  now: Date,
  universityId?: number,
): number[] {
  const ids = new Set<number>();
  for (const a of getActiveAssignmentsForUser(assignments, userId, now, universityId)) {
    const pid = Number(a.postId);
    if (Number.isInteger(pid) && pid > 0) ids.add(pid);
  }
  return [...ids];
}

/**
 * قاعدهٔ جایگزینی: تخصیص جدید، تخصیص‌های فعال قبلی همان کاربر در همان دانشگاه را غیرفعال می‌کند.
 * خروجی: شناسهٔ تخصیص‌هایی که باید غیرفعال شوند.
 */
export function assignmentsToDeactivateOnNew(
  existing: AssignmentLike[],
  newAssignment: { userId: number; universityId: number; startsAt: Date; endsAt: Date | null; ignoreId?: number },
): number[] {
  const out: number[] = [];
  for (const a of existing ?? []) {
    const id = Number(a.id);
    if (!Number.isInteger(id) || id <= 0) continue;
    if (newAssignment.ignoreId !== undefined && id === Number(newAssignment.ignoreId)) continue;
    if (Number(a.userId) !== Number(newAssignment.userId)) continue;
    if (Number(a.universityId) !== Number(newAssignment.universityId)) continue;
    const active = a.isActive === true || a.isActive === 1;
    if (!active) continue;
    // تخصیص قبلی فعال (همان کاربر/دانشگاه) باید با تخصیص جدید جایگزین شود.
    out.push(id);
  }
  return out;
}

/** آیا دو بازهٔ تخصیص هم‌پوشانی دارند؟ (هر دو بازه به‌صورت [start, end) در نظر گرفته می‌شوند) */
export function assignmentWindowsOverlap(
  a: { startsAt?: Date | string | null; endsAt?: Date | string | null },
  b: { startsAt?: Date | string | null; endsAt?: Date | string | null },
): boolean {
  const aStart = toDateOrNull(a.startsAt);
  const bStart = toDateOrNull(b.startsAt);
  if (!aStart || !bStart) return false;
  const aEnd = toDateOrNull(a.endsAt ?? null);
  const bEnd = toDateOrNull(b.endsAt ?? null);
  // [aStart, aEnd) با [bStart, bEnd) هم‌پوشانی دارد اگر aStart < bEnd و bStart < aEnd (پایان تهی = بی‌نهایت)
  if (aEnd && bStart >= aEnd) return false;
  if (bEnd && aStart >= bEnd) return false;
  return true;
}

/**
 * بررسی تداخل: آیا برای همان کاربر/دانشگاه تخصیص فعال دیگری وجود دارد که با بازهٔ کاندید هم‌پوشانی داشته باشد؟
 */
export function hasOverlappingActiveAssignment(
  assignments: AssignmentLike[],
  candidate: { userId: number; universityId: number; startsAt: Date | string | null; endsAt?: Date | string | null; ignoreId?: number },
): boolean {
  const candStart = toDateOrNull(candidate.startsAt);
  if (!candStart) return false;
  const cand = { startsAt: candStart, endsAt: toDateOrNull(candidate.endsAt ?? null) };
  return (assignments ?? []).some((a) => {
    const id = Number(a.id);
    if (candidate.ignoreId !== undefined && Number.isInteger(id) && id === Number(candidate.ignoreId)) return false;
    if (Number(a.userId) !== Number(candidate.userId)) return false;
    if (Number(a.universityId) !== Number(candidate.universityId)) return false;
    const active = a.isActive === true || a.isActive === 1;
    if (!active) return false;
    return assignmentWindowsOverlap(a, cand);
  });
}
