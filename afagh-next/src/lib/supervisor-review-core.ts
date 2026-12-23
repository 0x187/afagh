/**
 * هستهٔ خالص «بازبینی دروس توسط استاد راهنما/مدیر گروه» (G8-ج).
 * بدون وابستگی به DB/Next — فقط قواعد وضعیت، اعتبارسنجی و نقش‌ها.
 */

export const SUPERVISOR_REVIEW_STATUSES = [
  'SUBMITTED',
  'IN_REVIEW',
  'APPROVED',
  'CHANGED',
  'REJECTED',
] as const;

export type SupervisorReviewStatus = (typeof SUPERVISOR_REVIEW_STATUSES)[number];

export const SUPERVISOR_REVIEW_STATUS_LABELS: Record<SupervisorReviewStatus, string> = {
  SUBMITTED: 'ثبت شده',
  IN_REVIEW: 'در حال بررسی',
  APPROVED: 'تأیید شده',
  CHANGED: 'نیازمند اصلاح',
  REJECTED: 'رد شده',
};

export const SUPERVISOR_REVIEWER_ROLES = [
  'ADMIN',
  'EDU_EXPERT',
  'VICE_EDU',
  'DEP_HEAD',
  'PROFESSOR',
] as const;

export type SupervisorReviewerRole = (typeof SUPERVISOR_REVIEWER_ROLES)[number];

/** نقش‌هایی که در پنل ادمین این ویژگی دسترسی دارند. */
export const SUPERVISOR_REVIEW_PANEL_ROLES = [
  'ADMIN',
  'EDU_EXPERT',
  'VICE_EDU',
  'DEP_HEAD',
] as const;

export const SUPERVISOR_REVIEW_COMMENT_MAX = 1000;

/** وضعیت‌هایی که ثبت توضیح برایشان الزامی است. */
export const COMMENT_REQUIRED_FOR: readonly SupervisorReviewStatus[] = ['REJECTED', 'CHANGED'];

/**
 * گذارهای مجاز وضعیت.
 * - SUBMITTED: ثبت اولیه (یا بازگشت از رد) -> می‌تواند وارد بررسی/تصمیم شود.
 * - IN_REVIEW: در حال بررسی -> تصمیم نهایی یا درخواست اصلاح.
 * - APPROVED: تأیید شده -> فقط بازگشایی به بررسی.
 * - CHANGED: نیازمند اصلاح -> پس از اصلاح دوباره بررسی/تصمیم.
 * - REJECTED: رد شده -> بازگشایی به بررسی یا ثبت مجدد.
 */
export const SUPERVISOR_REVIEW_TRANSITIONS: Record<
  SupervisorReviewStatus,
  readonly SupervisorReviewStatus[]
> = {
  SUBMITTED: ['IN_REVIEW', 'APPROVED', 'CHANGED', 'REJECTED'],
  IN_REVIEW: ['APPROVED', 'CHANGED', 'REJECTED'],
  APPROVED: ['IN_REVIEW'],
  CHANGED: ['IN_REVIEW', 'APPROVED', 'REJECTED'],
  REJECTED: ['IN_REVIEW', 'SUBMITTED'],
};

export function normalizeSupervisorReviewStatus(value: unknown): SupervisorReviewStatus | null {
  const s = String(value ?? '').trim().toUpperCase();
  return (SUPERVISOR_REVIEW_STATUSES as readonly string[]).includes(s)
    ? (s as SupervisorReviewStatus)
    : null;
}

export function isSupervisorReviewerRole(role: unknown): role is SupervisorReviewerRole {
  const s = String(role ?? '').trim().toUpperCase();
  return (SUPERVISOR_REVIEWER_ROLES as readonly string[]).includes(s);
}

export function hasSupervisorReviewPanelAccess(roles: readonly string[] | null | undefined): boolean {
  if (!roles || roles.length === 0) return false;
  return roles.some((r) => (SUPERVISOR_REVIEW_PANEL_ROLES as readonly string[]).includes(String(r).toUpperCase()));
}

export function canTransitionSupervisorReview(
  from: unknown,
  to: unknown,
): boolean {
  const a = normalizeSupervisorReviewStatus(from);
  const b = normalizeSupervisorReviewStatus(to);
  if (!a || !b) return false;
  if (a === b) return false;
  return SUPERVISOR_REVIEW_TRANSITIONS[a].includes(b);
}

export type CommentValidationResult =
  | { ok: true; value: string | null }
  | { ok: false; error: string };

export function validateSupervisorReviewComment(
  comment: unknown,
  targetStatus: unknown,
): CommentValidationResult {
  const status = normalizeSupervisorReviewStatus(targetStatus);
  const raw = comment === null || comment === undefined ? '' : String(comment);
  const trimmed = raw.trim();
  const value = trimmed.length > 0 ? trimmed : null;

  if (value && value.length > SUPERVISOR_REVIEW_COMMENT_MAX) {
    return { ok: false, error: `توضیح نباید بیش از ${SUPERVISOR_REVIEW_COMMENT_MAX} نویسه باشد.` };
  }

  if (status && (COMMENT_REQUIRED_FOR as readonly string[]).includes(status) && !value) {
    const label = SUPERVISOR_REVIEW_STATUS_LABELS[status];
    return { ok: false, error: `برای وضعیت «${label}» ثبت توضیح الزامی است.` };
  }

  return { ok: true, value };
}

export type ReviewScopeCheckInput = {
  reviewerUniversityId: number | null | undefined;
  enrollmentUniversityId: number | null | undefined;
};

/**
 * بازبین فقط می‌تواند روی ثبت‌نام همان دانشگاه اقدام کند.
 * اگر هرکدام نامشخص باشد، مجاز نیست (fail-closed).
 */
export function canReviewerActOnEnrollment(input: ReviewScopeCheckInput): boolean {
  const ru = Number(input.reviewerUniversityId);
  const eu = Number(input.enrollmentUniversityId);
  if (!Number.isInteger(ru) || ru <= 0) return false;
  if (!Number.isInteger(eu) || eu <= 0) return false;
  return ru === eu;
}

export type ReviewInput = {
  enrollmentId?: unknown;
  status?: unknown;
  comment?: unknown;
};

export type ReviewValidationResult =
  | { ok: true; value: { enrollmentId: number; status: SupervisorReviewStatus; comment: string | null } }
  | { ok: false; error: string };

export function validateSupervisorReviewInput(input: ReviewInput): ReviewValidationResult {
  const enrollmentId = Number(input.enrollmentId);
  if (!Number.isInteger(enrollmentId) || enrollmentId <= 0) {
    return { ok: false, error: 'شناسهٔ ثبت‌نام نامعتبر است.' };
  }
  const status = normalizeSupervisorReviewStatus(input.status);
  if (!status) {
    return { ok: false, error: 'وضعیت بازبینی نامعتبر است.' };
  }
  const commentResult = validateSupervisorReviewComment(input.comment, status);
  if (!commentResult.ok) return commentResult;
  return { ok: true, value: { enrollmentId, status, comment: commentResult.value } };
}

export function statusLabel(status: unknown): string {
  const s = normalizeSupervisorReviewStatus(status);
  return s ? SUPERVISOR_REVIEW_STATUS_LABELS[s] : 'نامشخص';
}

export function statusBadgeClass(status: unknown): string {
  const s = normalizeSupervisorReviewStatus(status);
  switch (s) {
    case 'SUBMITTED':
      return 'bg-slate-100 text-slate-700 border-slate-200';
    case 'IN_REVIEW':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'APPROVED':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'CHANGED':
      return 'bg-blue-50 text-blue-800 border-blue-200';
    case 'REJECTED':
      return 'bg-rose-50 text-rose-800 border-rose-200';
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200';
  }
}
