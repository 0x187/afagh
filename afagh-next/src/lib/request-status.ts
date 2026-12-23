/**
 * وضعیت‌های «پایانی» درخواست‌ها — مشترک بین همهٔ کارتابل‌ها.
 *
 * هدف: درخواست‌های ردشده/لغوشده/منقضی فهرست اصلی (فعال) را شلوغ نکنند و
 * در یک زبانهٔ جدا برای پیگیری و سابقه باقی بمانند. چون وضعیت‌ها در دیتابیس
 * `varchar` هستند و CHECK ندارند، تعریف‌ها اینجا متمرکز شده‌اند تا هر صفحه
 * مجموعهٔ خودش را با همان واژگان وضعیت اعلام کند.
 */

/** کارتابل گردش‌کار (student_requests) — هم‌راستا با TERMINAL_STATUSES در workflow-engine. */
export const WORKFLOW_TERMINAL_STATUSES = ['APPROVED', 'REJECTED', 'CANCELLED'] as const;

/** درخواست راهنمایی پایان‌نامه — رد استاد، لغو دانشجو، انقضا و جایگزینی. */
export const THESIS_REQUEST_TERMINAL_STATUSES = [
  'SUPERVISOR_REJECTED',
  'CANCELLED',
  'EXPIRED',
  'SUPERSEDED',
] as const;

/** درخواست‌های دانشجو (کارتابل شخصی) — فقط ناموفق‌ها بایگانی می‌شوند؛ تأییدشده می‌ماند. */
export const STUDENT_REQUEST_TERMINAL_STATUSES = ['REJECTED', 'CANCELLED', 'EXPIRED'] as const;

/** میز دفاع — وضعیت پایانیِ پروپوزال. */
export const DEFENSE_PROPOSAL_TERMINAL_STATUSES = ['REJECTED', 'PRIOR_REJECTED'] as const;

/** میز دفاع — وضعیت پایانیِ درخواست دفاع. */
export const DEFENSE_REQUEST_TERMINAL_STATUSES = ['SUPERVISOR_REJECTED', 'FAILED'] as const;

export function isTerminalStatus(
  status: string | null | undefined,
  terminal: readonly string[],
): boolean {
  return !!status && terminal.includes(status);
}

/**
 * یک فهرست را به «فعال» و «بایگانی/ردشده» تقسیم می‌کند.
 * ترتیب اصلی ردیف‌ها حفظ می‌شود.
 */
export function splitActiveArchived<T>(
  rows: readonly T[],
  statusOf: (row: T) => string | null | undefined,
  terminal: readonly string[],
): { active: T[]; archived: T[] } {
  const active: T[] = [];
  const archived: T[] = [];
  for (const row of rows) {
    (isTerminalStatus(statusOf(row), terminal) ? archived : active).push(row);
  }
  return { active, archived };
}
