/**
 * برچسب‌های فارسیِ مشترک کارتابل استاد.
 *
 * این فایل عمداً بدون `server-only` است تا هم Server Component‌ها و هم
 * Client Component‌ها بتوانند از آن استفاده کنند. منبع مقادیر، فیلد‌های
 * متنیِ آزاد (cooperationType/employmentType) یا کد‌های فنیِ قدیمی است؛
 * بنابراین هر کد ناشناخته‌ای به‌جای نمایش خام انگلیسی، برچسب فارسی می‌گیرد.
 */

/** نوع همکاری/قرارداد — کلید‌ها با حروف بزرگ و `_` نرمال می‌شوند */
const CONTRACT_TYPE_LABELS: Record<string, string> = {
  HOUR_RATE: 'ساعتی / حق‌التدریس',
  HOURLY: 'ساعتی / حق‌التدریس',
  HOURLY_RATE: 'ساعتی / حق‌التدریس',
  FIXED: 'ثابت',
  FULL_TIME: 'تمام‌وقت',
  PART_TIME: 'پاره‌وقت',
  CONTRACTUAL: 'قراردادی',
  CONTRACT: 'قراردادی',
  OFFICIAL: 'رسمی',
  TENURED: 'رسمی',
  GUEST: 'مدعو',
  VISITING: 'مدعو',
};

export function contractTypeLabel(value: string | null | undefined): string {
  if (value === null || value === undefined) return '—';
  const raw = String(value).trim();
  if (!raw) return '—';
  const key = raw.toUpperCase().replace(/[\s-]+/g, '_');
  return CONTRACT_TYPE_LABELS[key] ?? raw;
}

/** روش‌های تأیید حضور استاد در جلسه (professor_class_attendance.verificationMethod) */
const VERIFICATION_METHOD_LABELS: Record<string, string> = {
  QR_SCAN: 'اسکن QR توسط خود استاد',
  QR_BY_CONTROLLER: 'اسکن QR توسط کنترل‌کننده',
  MANUAL_ATTENDANCE_SHEET: 'برگهٔ حضور دستی',
  MANUAL_BY_EXPERT: 'ثبت دستی کارشناس آموزش',
  BIOMETRIC_CHAIN_MATCHING: 'تطبیق زنجیرهٔ بیومتریک',
  CHAIN_MATCHING_CONTINUOUS: 'تطبیق پیوستهٔ زنجیرهٔ بیومتریک',
  GATE_FINGERPRINT: 'اثر انگشت گیت ورودی',
  CLASS_PC_LOGIN: 'ورود به رایانهٔ کلاس',
  UNJUSTIFIED_ABSENCE: 'غیبت غیرموجه',
};

export function verificationMethodLabel(code: string | null | undefined): string {
  if (code === null || code === undefined) return '—';
  const raw = String(code).trim();
  if (!raw) return '—';
  return VERIFICATION_METHOD_LABELS[raw.toUpperCase()] ?? 'تأیید سیستمی';
}
