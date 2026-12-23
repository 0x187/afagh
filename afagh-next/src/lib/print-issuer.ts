import { getSessionUser } from '@/lib/auth';
import { ROLE_LABELS } from '@/lib/panel-links';

/**
 * صادرکنندهٔ نسخهٔ چاپی — منبع واحد برای فوترِ «چاپ/صدور توسط …».
 *
 * چرا هلپر جدا: پیش‌تر فقط کارنامهٔ تحصیلی این فوتر را داشت و همان منطق
 * (نام کاربر + نخستین نقش اداری، با پشتیبان «کارتابل سامانه») در چند جا
 * تکرار می‌شد. حالا همهٔ فرم‌های چاپی از همین یک منبع می‌خوانند.
 *
 * نکته: نقش دانشجو عمداً حذف می‌شود؛ روی سند رسمی باید نقشِ صادرکننده
 * (کارشناس/مدیر) چاپ شود، نه نقش صاحب سند.
 */
export interface PrintIssuer {
  name: string;
  role: string;
}

export async function getPrintIssuer(): Promise<PrintIssuer | null> {
  const user = await getSessionUser().catch(() => null);
  if (!user) return null;
  const role =
    user.roles
      .filter((r) => r !== 'STUDENT')
      .map((r) => ROLE_LABELS[r] ?? r)
      .find(Boolean) ?? 'کارتابل سامانه';
  return { name: user.name ?? '', role };
}
