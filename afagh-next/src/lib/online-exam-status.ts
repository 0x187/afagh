/**
 * ماشین حالتِ تعریف آزمون آنلاین — بدون DB / بدون server-only.
 *
 * چرا جدا: وضعیت `online_exam_defs.status` پیش‌تر با مقایسه‌های رشته‌ای
 * پراکنده در اکشن‌ها کنترل می‌شد و هر مسیر تعریف خودش را داشت. این‌جا
 * گذارهای مجاز یک‌جا و fail-closed تعریف می‌شوند تا هم اکشن‌ها و هم تست‌ها
 * یک مرجع داشته باشند.
 *
 * چرخهٔ اصلی:
 *   DRAFT ──publish──▶ PENDING_APPROVAL ──approve──▶ PUBLISHED
 *   DRAFT ──publish (بدون نیاز به تأیید)──▶ PUBLISHED
 *   PUBLISHED ──unpublish──▶ DRAFT
 *   PENDING_APPROVAL ──unpublish/reject──▶ DRAFT
 *   PUBLISHED ──start──▶ RUNNING ──close──▶ CLOSED ──archive──▶ ARCHIVED
 *   PUBLISHED ──close──▶ CLOSED
 *
 * `UNPUBLISH` وضعیت جدا نیست؛ گذارِ PUBLISHED/PENDING_APPROVAL → DRAFT است.
 */
import { EXAM_STATUSES, type ExamStatus } from '@/lib/online-exam-types';

/** گذارهای مجاز هر وضعیت. وضعیت ناشناخته در `canTransitionExamStatus` رد می‌شود. */
export const EXAM_STATUS_TRANSITIONS: Readonly<Record<ExamStatus, readonly ExamStatus[]>> = {
  DRAFT: ['PENDING_APPROVAL', 'PUBLISHED', 'ARCHIVED'],
  PENDING_APPROVAL: ['PUBLISHED', 'DRAFT'],
  // RUNNING: اجرای آزمون (تلاش‌ها باز است)؛ پس از بسته‌شدن دیگر بازگشتی نیست.
  PUBLISHED: ['RUNNING', 'CLOSED', 'DRAFT', 'ARCHIVED'],
  RUNNING: ['CLOSED'],
  CLOSED: ['ARCHIVED'],
  ARCHIVED: [],
};

/** آیا رشتهٔ ورودی یکی از وضعیت‌های رسمی آزمون است؟ */
export function isExamStatus(value: string): value is ExamStatus {
  return (EXAM_STATUSES as readonly string[]).includes(value);
}

/**
 * گذار وضعیت مجاز است؟ ورودی از DB رشته است؛ وضعیت ناشناخته ⇒ false
 * (fail-closed، نه بازگذاشتن مسیر).
 */
export function canTransitionExamStatus(from: string, to: ExamStatus): boolean {
  if (!isExamStatus(from)) return false;
  return EXAM_STATUS_TRANSITIONS[from].includes(to);
}

/**
 * وضعیت‌های قابل ویرایش (ساخت/تنظیمات/سؤال) — فقط DRAFT.
 * آزمون در انتظار تأیید (PENDING_APPROVAL) snapshotها را در لحظهٔ انتشار گرفته است و
 * باید منجمد بماند تا تأیید مدیر دقیقاً همان نسخهٔ بررسی‌شده را منتشر کند؛ برای ویرایش
 * باید ابتدا «لغو انتشار» شود و به DRAFT برگردد.
 */
export function isExamEditableStatus(status: string): boolean {
  return status === 'DRAFT';
}

/** آزمون در دسترس دانشجو برای شروع/شرکت است؟ (PUBLISHED یا RUNNING) */
export function isExamAcceptingAttempts(status: string): boolean {
  return status === 'PUBLISHED' || status === 'RUNNING';
}
