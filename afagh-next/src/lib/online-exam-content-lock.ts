/**
 * 🔒 سیاست امنیتی محتوای سؤالها (خالص — بدون وابستگی DB، قابل تست).
 *
 * مصوبهٔ صاحبکار:
 *  - استاد به سؤالهای آزمون خودش قبل و حین امتحان دسترسی دارد (قید مالکیت در
 *    `loadExamForUser` اعمال میشود).
 *  - مدیر/کارشناس تا پایان امتحان حق دیدن متن سؤالها را ندارد؛ فقط در دو حالت
 *    باز میشود: آزمون هنوز پیش‌نویس است (فرایند ساخت) یا پنجرهٔ امتحان تمام
 *    شده (شامل بازبینی/اعتراض پس از امتحان).
 */

/** آیا پنجرهٔ امتحان (endAt) گذشته است؟ endAt خالی یعنی هرگز «تمام» نمیشود → قفل میماند. */
export function examWindowEnded(exam: { endAt: Date | string | null }): boolean {
  if (exam.endAt == null) return false;
  return Date.now() >= new Date(exam.endAt).getTime();
}

/**
 * محتوای سؤالها برای مدیر/کارشناس قفل است؟ (استادِ صاحب آزمون همیشه باز.)
 * پس از پایان پنجره، بازبینی و رسیدگی به اعتراض دانشجو برای ادمین آزاد است.
 */
export function examContentLockedForPrivileged(exam: {
  status: string;
  endAt: Date | string | null;
}): boolean {
  return exam.status !== 'DRAFT' && !examWindowEnded(exam);
}
