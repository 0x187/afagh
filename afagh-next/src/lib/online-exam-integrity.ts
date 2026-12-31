/**
 * یکپارچگی آزمون — وزن رخداد، امتیاز، و سیاست اجرا. **خالص** و قابل تست.
 *
 * ═══ چرا «امتیاز یکپارچگی» و نه «حکم خودکار» ═══
 * هیچ الگوریتمی نمی‌تواند از یک `TAB_BLUR` بفهمد تقلب شده یا نه (شاید دانشجو
 * پنجرهٔ اعلان سیستم را بسته). پس این ماژول فقط **اولویت بازبینی** می‌سازد:
 * امتیاز ۱۰۰ = هیچ رخدادی، و هر رخداد به‌اندازهٔ وزنش کم می‌کند. تصمیم
 * (ابطال/تأیید) همیشه انسانی است — سند پلن §۷.
 *
 * ═══ کفِ هر نوع رخداد ═══
 * یک تبِ لرزان نباید دانشجو را «بحرانی» کند. سهم هر نوع رخداد پس از
 * `PER_TYPE_CAP` تکرار اشباع می‌شود؛ تکرارِ بیشتر فقط در گزارش دیده می‌شود.
 */

export type EventSeverity = 'INFO' | 'WARN' | 'HIGH';

/** وزن هر رخداد (کسر از ۱۰۰). ناشناخته ⇒ `DEFAULT_WEIGHT`. */
export const EVENT_WEIGHTS: Readonly<Record<string, number>> = {
  JOIN: 0,
  HEARTBEAT: 0,
  SUBMIT: 0,
  FORCE_SUBMIT: 0,
  RESUME: 0,
  PROCTOR_NOTE: 0,
  TIME_EXTENDED: 0,
  SEB_OK: 0,
  SEB_QUIT_ROTATED: 0,
  WEBCAM_CONSENT: 0,
  WEBCAM_SHOT: 0,

  TAB_BLUR: 2,
  WINDOW_BLUR: 2,
  TAB_FOCUS: 0,
  COPY_ATTEMPT: 2,
  CUT_ATTEMPT: 2,
  PASTE_ATTEMPT: 3,
  CONTEXT_MENU: 1,
  PRINT_ATTEMPT: 4,
  DRAG_ATTEMPT: 1,
  SELECT_ATTEMPT: 1,
  FULLSCREEN_EXIT: 4,
  NETWORK_LOSS: 1,
  WEBCAM_OFF: 6,
  WEBCAM_DENIED: 8,
  FACE_ABSENT: 5,

  EXTENDED_DISPLAY: 6,
  DEVTOOLS_HINT: 8,
  DEVICE_CHANGE: 10,
  MULTI_SESSION: 12,
  SEB_MISMATCH: 15,
  SEB_QUIT_ATTEMPT: 10,
  PROCTOR_VOID: 0,
  INCIDENT_REPORTED: 0,
  IDENTITY_DOUBT: 6,
  OTHER: 2,
};

const DEFAULT_WEIGHT = 3;

/**
 * شدت هر رخداد **صریح** است، نه مشتق از وزن.
 * چرا: وزن و شدت دو پرسش متفاوت‌اند — «چقدر از امتیاز کم می‌کند» و «چقدر
 * مراقب باید نگران باشد». ترک تب وزن کمی دارد (۲) ولی هشدار است؛ اگر شدت را
 * از وزن می‌ساختیم، این رخداد در داشبورد «بی‌خطر» دیده می‌شد.
 */
export const EVENT_SEVERITY: Readonly<Record<string, EventSeverity>> = {
  JOIN: 'INFO', HEARTBEAT: 'INFO', SUBMIT: 'INFO', FORCE_SUBMIT: 'INFO', RESUME: 'INFO',
  PROCTOR_NOTE: 'INFO', TIME_EXTENDED: 'INFO', SEB_OK: 'INFO', SEB_QUIT_ROTATED: 'INFO',
  WEBCAM_CONSENT: 'INFO', WEBCAM_SHOT: 'INFO', TAB_FOCUS: 'INFO',

  TAB_BLUR: 'WARN', WINDOW_BLUR: 'WARN', COPY_ATTEMPT: 'WARN', CUT_ATTEMPT: 'WARN',
  PASTE_ATTEMPT: 'WARN', CONTEXT_MENU: 'WARN', PRINT_ATTEMPT: 'WARN', DRAG_ATTEMPT: 'WARN',
  SELECT_ATTEMPT: 'WARN', FULLSCREEN_EXIT: 'WARN', NETWORK_LOSS: 'WARN', WEBCAM_OFF: 'WARN',
  FACE_ABSENT: 'WARN', EXTENDED_DISPLAY: 'WARN', IDENTITY_DOUBT: 'WARN', OTHER: 'WARN',

  SEB_MISMATCH: 'HIGH', MULTI_SESSION: 'HIGH', DEVICE_CHANGE: 'HIGH', DEVTOOLS_HINT: 'HIGH',
  WEBCAM_DENIED: 'HIGH', SEB_QUIT_ATTEMPT: 'HIGH',
};

/** سقف سهم هر نوع رخداد (تعداد دفعاتی که شمرده می‌شود). */
export const PER_TYPE_CAP = 3;

/**
 * شدت یک نوع رخداد. ناشناخته ⇒ بر پایهٔ وزن (سازگاری با انواع تازه که هنوز
 * در جدول صریح نیامده‌اند).
 */
export function severityFor(type: string): EventSeverity {
  const known = EVENT_SEVERITY[type];
  if (known) return known;
  const w = EVENT_WEIGHTS[type] ?? DEFAULT_WEIGHT;
  if (w >= 10) return 'HIGH';
  if (w >= 3) return 'WARN';
  return 'INFO';
}

export const EVENT_LABELS: Readonly<Record<string, string>> = {
  JOIN: 'ورود به آزمون',
  HEARTBEAT: 'ضربان',
  SUBMIT: 'ارسال',
  FORCE_SUBMIT: 'ارسال اجباری',
  RESUME: 'ادامه پس از قطعی',
  PROCTOR_NOTE: 'یادداشت مراقب',
  TIME_EXTENDED: 'تمدید زمان',
  PROCTOR_VOID: 'ابطال تلاش',
  INCIDENT_REPORTED: 'ثبت گزارش تخلف',
  TAB_BLUR: 'ترک تب/پنجره',
  WINDOW_BLUR: 'از دست رفتن تمرکز پنجره',
  TAB_FOCUS: 'بازگشت به تب',
  COPY_ATTEMPT: 'تلاش برای کپی',
  CUT_ATTEMPT: 'تلاش برای برش',
  PASTE_ATTEMPT: 'تلاش برای چسباندن',
  CONTEXT_MENU: 'منوی راست‌کلیک',
  PRINT_ATTEMPT: 'تلاش برای چاپ',
  DRAG_ATTEMPT: 'تلاش برای کشیدن متن',
  SELECT_ATTEMPT: 'انتخاب متن',
  FULLSCREEN_EXIT: 'خروج از تمام‌صفحه',
  NETWORK_LOSS: 'قطعی شبکه',
  WEBCAM_OFF: 'خاموشی وب‌کم',
  WEBCAM_DENIED: 'رد دسترسی وب‌کم',
  FACE_ABSENT: 'نبود چهره در کادر',
  EXTENDED_DISPLAY: 'نمایشگر دوم',
  DEVTOOLS_HINT: 'نشانهٔ ابزار توسعه‌دهنده',
  DEVICE_CHANGE: 'تغییر دستگاه',
  MULTI_SESSION: 'نشست هم‌زمان',
  SEB_MISMATCH: 'ناهم‌خوانی قفل مرورگر',
  SEB_QUIT_ATTEMPT: 'تلاش برای خروج از SEB',
  SEB_QUIT_ROTATED: 'چرخش گذرواژهٔ خروج',
  WEBCAM_CONSENT: 'رضایت وب‌کم',
  WEBCAM_SHOT: 'عکس وب‌کم',
  IDENTITY_DOUBT: 'تردید در هویت',
  OTHER: 'سایر',
};

export function eventLabel(type: string): string {
  return EVENT_LABELS[type] ?? type;
}

/** نوع ناشناخته ⇒ `OTHER`؛ جلوی آلودگی جدول با رشتهٔ دلخواه کلاینت را می‌گیرد. */
export function normalizeEventType(type: unknown): string {
  if (typeof type !== 'string') return 'OTHER';
  const t = type.trim().toUpperCase().slice(0, 40);
  return t in EVENT_WEIGHTS ? t : 'OTHER';
}

/**
 * انواع رخدادی که مرورگر دانشجو مجاز است گزارش کند.
 *
 * رخدادهای سیستمی/مراقبی (`FORCE_SUBMIT`, `PROCTOR_NOTE`, `TIME_EXTENDED`,
 * `SEB_OK`, `SEB_QUIT_ROTATED`, `JOIN`, `SUBMIT`, `PROCTOR_VOID`, `DEVICE_CHANGE`
 * و `SEB_MISMATCH`) فقط سرور یا اکشن احرازشدهٔ مراقب می‌تواند ثبت کند؛ وگرنه
 * دانشجو می‌تواند تاریخچهٔ مراقبت را آلوده یا ظاهر آزمون را تغییر دهد.
 */
export const CLIENT_ALLOWED_EVENT_TYPES: ReadonlySet<string> = new Set([
  'TAB_BLUR', 'WINDOW_BLUR', 'TAB_FOCUS', 'COPY_ATTEMPT', 'CUT_ATTEMPT', 'PASTE_ATTEMPT',
  'CONTEXT_MENU', 'PRINT_ATTEMPT', 'DRAG_ATTEMPT', 'SELECT_ATTEMPT', 'FULLSCREEN_EXIT',
  'NETWORK_LOSS', 'WEBCAM_OFF', 'WEBCAM_DENIED', 'FACE_ABSENT', 'EXTENDED_DISPLAY',
  'DEVTOOLS_HINT', 'MULTI_SESSION', 'SEB_QUIT_ATTEMPT', 'RESUME', 'HEARTBEAT', 'OTHER',
]);

export const MAX_CLIENT_EVENTS_PER_BATCH = 20;
const MAX_EVENT_PAYLOAD_CHARS = 2_000;

export interface PreparedClientEvents {
  /** حداکثر ۲۰ ردیف آمادهٔ درج — شامل رخداد سروری DEVICE_CHANGE در صورت نیاز. */
  rows: { attemptId: number; type: string; severity: EventSeverity; payloadJson: Record<string, unknown> | null }[];
  /** اگر اولین قید دستگاه در همین دسته بود، این هش باید روی تلاش ذخیره شود. */
  deviceHashToBind: string | null;
}

const cleanEventPayload = (payload: unknown): Record<string, unknown> | null => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  try {
    const s = JSON.stringify(payload);
    if (s.length > MAX_EVENT_PAYLOAD_CHARS) return { truncated: true };
    return JSON.parse(s) as Record<string, unknown>;
  } catch {
    return null;
  }
};

/**
 * آماده‌سازی دستهٔ رخداد دانشجو با سقف سخت ۲۰ روی **کل** رخدادهای خروجی.
 *
 * رفع باگ قبلی: حلقهٔ `deviceHash` روی کل آرایهٔ ورودی (حتی ۱۵ هزار رخداد) چرخ
 * می‌زد و هر اختلاف هش یک ردیف DEVICE_CHANGE اضافه به لیست می‌کرد؛ نتیجه صدها
 * ردیف درج‌شده با وجود `.slice(0, 20)` بود.
 */
export function prepareClientEventBatch(
  rawEvents: unknown,
  attemptId: number,
  currentDeviceHash: string | null,
): PreparedClientEvents {
  const input = Array.isArray(rawEvents) ? rawEvents.slice(0, 200) : [];
  const rows: PreparedClientEvents['rows'] = [];
  const candidateHashes: string[] = [];
  let bound = currentDeviceHash;
  let firstNewHash: string | null = null;

  for (const raw of input) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const e = raw as { type?: unknown; payload?: unknown };
    if (typeof e.type !== 'string') continue;
    const normalized = normalizeEventType(e.type);
    if (!CLIENT_ALLOWED_EVENT_TYPES.has(normalized)) continue;

    const payload = cleanEventPayload(e.payload);
    const rawDevice = payload?.deviceHash;
    if (typeof rawDevice === 'string') {
      const h = rawDevice.trim().toLowerCase().slice(0, 64);
      if (/^[a-f0-9]{16,64}$/.test(h)) {
        candidateHashes.push(h);
        if (!bound) {
          bound = h;
          firstNewHash = h;
        }
      }
    }
    if (rows.length < MAX_CLIENT_EVENTS_PER_BATCH) {
      rows.push({ attemptId, type: normalized, severity: severityFor(normalized), payloadJson: payload });
    }
  }

  // اگر دستگاهی غیر از دستگاهِ قیدشده دیده شد، فقط یک DEVICE_CHANGE معتبر بساز
  // و کل خروجی را به ۲۰ ردیف محدود نگه‌دار.
  const lastBound = currentDeviceHash ?? firstNewHash;
  const changedTo = candidateHashes.find(h => lastBound && h !== lastBound);
  if (changedTo) {
    const row = {
      attemptId,
      type: 'DEVICE_CHANGE',
      severity: severityFor('DEVICE_CHANGE'),
      payloadJson: { from: (lastBound ?? '').slice(0, 8), to: changedTo.slice(0, 8) },
    };
    if (rows.length < MAX_CLIENT_EVENTS_PER_BATCH) rows.push(row);
    else rows[rows.length - 1] = row;
  }

  return { rows, deviceHashToBind: firstNewHash };
}

export interface IntegrityEvent {
  type: string;
  severity?: string;
}

/**
 * امتیاز یکپارچگی ۰..۱۰۰ (۱۰۰ = پاک).
 * ورودی می‌تواند صدها رخداد باشد؛ خروجی همیشه صحیح و کف‌دار است.
 */
export function integrityScore(events: readonly IntegrityEvent[]): number {
  const seen = new Map<string, number>();
  let penalty = 0;
  for (const e of events) {
    const type = normalizeEventType(e.type);
    const n = (seen.get(type) ?? 0) + 1;
    seen.set(type, n);
    if (n > PER_TYPE_CAP) continue;
    penalty += EVENT_WEIGHTS[type] ?? DEFAULT_WEIGHT;
  }
  return Math.max(0, Math.min(100, Math.round(100 - penalty)));
}

export type RiskBand = 'CLEAN' | 'WATCH' | 'SUSPECT' | 'CRITICAL';

/** نوار ریسک برای رنگ/برچسب UI — آستانه‌ها در یک‌جا، نه پراکنده در کامپوننت‌ها. */
export function riskBand(score: number): RiskBand {
  if (score >= 85) return 'CLEAN';
  if (score >= 65) return 'WATCH';
  if (score >= 40) return 'SUSPECT';
  return 'CRITICAL';
}

export const RISK_LABELS: Readonly<Record<RiskBand, string>> = {
  CLEAN: 'پاک',
  WATCH: 'زیر نظر',
  SUSPECT: 'مشکوک',
  CRITICAL: 'بحرانی',
};

/**
 * آیا این تلاش باید در صف بازبینی بیاید؟ (ملاک: نوار ریسک یا رخداد سخت)
 * عمداً سخت‌گیر نیست: هدف، «بازبینی انسانی» است نه حکم.
 */
export function needsReview(score: number, hardEvents: number): boolean {
  return score < 65 || hardEvents > 0;
}

// ─────────────────────── سیاست اجرا ───────────────────────

export interface RunPolicy {
  /** سطح قفل همین تلاش (snapshot شروع). */
  level: 'NONE' | 'BASIC' | 'STRICT';
  /** در STRICT هر درخواست اجرا باید هدر SEB داشته باشد. */
  requireSeb: boolean;
  /** بلاک کپی/پیست/راست‌کلیک/چاپ/ابزار توسعه. */
  blockInput: boolean;
  /** وب‌کم لازم است؟ */
  webcam: boolean;
  /** فاصلهٔ عکس‌برداری (ms) — بین این و ۲× تصادفی. */
  captureIntervalMs: number;
  /** خروج از تمام‌صفحه رخداد HIGH است؟ */
  fullscreenStrict: boolean;
  /** توضیح صادقانه برای UI. */
  note: string;
}

/**
 * سیاست اجرا از snapshot تلاش ساخته می‌شود، نه از تنظیم فعلی آزمون.
 * اگر آزمون وسط اجرا از BASIC به STRICT تغییر کند، تلاش جاری با قرارداد
 * قبلی ادامه می‌یابد (و تغییر فقط برای تلاش‌های تازه اثر دارد).
 */
export function resolveRunPolicy(input: {
  lockdownLevel: string;
  webcamRequired: boolean | number;
  webcamIntervalSeconds?: number | null;
}): RunPolicy {
  const level = input.lockdownLevel === 'STRICT' ? 'STRICT'
    : input.lockdownLevel === 'BASIC' ? 'BASIC' : 'NONE';
  const webcam = input.webcamRequired === true || input.webcamRequired === 1;
  const baseSeconds = Math.min(600, Math.max(30, Math.trunc(input.webcamIntervalSeconds ?? 90)));

  if (level === 'STRICT') {
    return {
      level,
      requireSeb: true,
      blockInput: true,
      webcam,
      captureIntervalMs: baseSeconds * 1000,
      fullscreenStrict: true,
      note: 'قفل سخت: آزمون فقط داخل Safe Exam Browser اجرا می‌شود. اگر این صفحه را در مرورگر عادی می‌بینید، آزمون باز نمی‌شود.',
    };
  }
  if (level === 'BASIC') {
    return {
      level,
      requireSeb: false,
      blockInput: true,
      webcam,
      captureIntervalMs: baseSeconds * 1000,
      fullscreenStrict: false,
      note: 'قفل پایه: کپی/چسباندن و راست‌کلیک بسته است و ترک صفحه ثبت می‌شود. این بازدارنده است، نه قفل سیستمی.',
    };
  }
  return {
    level: 'NONE',
    requireSeb: false,
    blockInput: false,
    webcam: false,
    captureIntervalMs: baseSeconds * 1000,
    fullscreenStrict: false,
    note: 'بدون قفل: فقط زمان و ذخیرهٔ خودکار فعال است.',
  };
}

/** آیا این رخداد «سخت» است (برای شمارش HIGH در داشبورد)؟ */
export function isHardEvent(severity: string | null | undefined): boolean {
  return (severity ?? '').toUpperCase() === 'HIGH';
}
