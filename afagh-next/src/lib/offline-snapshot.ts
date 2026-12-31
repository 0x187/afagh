/**
 * ── اسنپ‌شات آفلاین دانشجو (P2-1) ──────────────────────────────────────────
 *
 * چرا: PWA فقط با Service Workerِ محافظه‌کار (که HTML محافظت‌شده را کش نمی‌کند)
 * در حالت قطع اینترنت چیز مفیدی نشان نمی‌داد. این ماژول قراردادِ داده‌ای را
 * تعیین می‌کند که API `/api/student/offline-snapshot` می‌سازد، کلاینت
 * (`PwaOfflineSync`) در `localStorage` نگه می‌دارد و `public/offline.html`
 * بدون هیچ وابستگی‌ای می‌خواند.
 *
 * ⚠ کلید و نسخه باید بین این ماژول، `PwaOfflineSync`، `offline.html` و تست‌ها
 * یکی باشند؛ تغییر هر کدام یعنی بالا بردن `OFFLINE_SNAPSHOT_VERSION`.
 */
export const OFFLINE_SNAPSHOT_KEY = 'afagh:offline-snapshot:v1';
export const OFFLINE_SNAPSHOT_VERSION = 1;

/** حداکثر سقف دروس ذخیره‌شده — جلوی پر شدن حافظه با دادهٔ غیرمنتظره را می‌گیرد */
export const OFFLINE_SNAPSHOT_MAX_COURSES = 60;

/**
 * حداکثر عمر اسنپ‌شات آفلاین (F-P2-3): ۴ ساعت، برابر سقف نشست عادی.
 * اسنپ‌شات قدیمی‌تر از این، حتی اگر پاک‌سازی `/login` اجرا نشده باشد،
 * نباید روی دستگاه مشترک یا پس از پایان نشست نمایش داده شود.
 */
export const OFFLINE_SNAPSHOT_TTL_MS = 4 * 60 * 60 * 1000;

/** آیا اسنپ‌شات در بازهٔ اعتبار است؟ */
export function isOfflineSnapshotFresh(
  snapshot: Pick<OfflineSnapshot, 'generatedAt'>,
  now: number = Date.now(),
): boolean {
  const ts = Date.parse(snapshot.generatedAt);
  return Number.isFinite(ts) && now - ts <= OFFLINE_SNAPSHOT_TTL_MS && ts <= now + 60_000;
}

export type OfflineWeekType = 'ALL' | 'EVEN' | 'ODD';

export interface OfflineSnapshotClass {
  dayOfWeek: number | null;
  dayName: string;
  startTime: string;
  endTime: string;
  room: string;
  building: string;
  weekType: OfflineWeekType;
}

export interface OfflineSnapshotExam {
  examDate: string;
  /** برچسب شمسیِ آماده (محاسبه‌شده در سرور با منطقهٔ زمانی تهران) */
  examDateLabel: string;
  startTime: string;
  endTime: string;
  room: string;
}

export interface OfflineSnapshotCourse {
  code: string;
  title: string;
  units: number;
  courseType: string;
  professor: string;
  status: string;
  classes: OfflineSnapshotClass[];
  exam: OfflineSnapshotExam | null;
}

export interface OfflineSnapshotExamItem extends OfflineSnapshotExam {
  code: string;
  title: string;
}

export interface OfflineSnapshot {
  version: number;
  generatedAt: string;
  student: {
    name: string;
    studentCode: string;
  };
  term: {
    title: string;
    termCode: string;
  } | null;
  courses: OfflineSnapshotCourse[];
  exams: OfflineSnapshotExamItem[];
}

/** استخراج فهرست تخت آزمون‌ها از دروس — مرتب بر اساس تاریخ و ساعت شروع */
export function buildOfflineExams(courses: OfflineSnapshotCourse[]): OfflineSnapshotExamItem[] {
  const out: OfflineSnapshotExamItem[] = [];
  for (const c of courses) {
    if (!c.exam) continue;
    out.push({ ...c.exam, code: c.code, title: c.title });
  }
  out.sort((a, b) =>
    a.examDate.localeCompare(b.examDate) || a.startTime.localeCompare(b.startTime),
  );
  return out;
}

/** اعتبارسنجی سبکِ دادهٔ ذخیره‌شده پیش از استفاده در کلاینت یا نمایش */
export function parseOfflineSnapshot(raw: string | null | undefined): OfflineSnapshot | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<OfflineSnapshot> | null;
    if (!data || typeof data !== 'object') return null;
    if (data.version !== OFFLINE_SNAPSHOT_VERSION) return null;
    if (typeof data.generatedAt !== 'string' || !data.generatedAt) return null;
    if (!isOfflineSnapshotFresh({ generatedAt: data.generatedAt })) return null;
    if (!Array.isArray(data.courses) || !Array.isArray(data.exams)) return null;
    if (!data.student || typeof data.student.name !== 'string' || typeof data.student.studentCode !== 'string') {
      return null;
    }
    return {
      version: data.version,
      generatedAt: data.generatedAt,
      student: { name: data.student.name, studentCode: data.student.studentCode },
      term:
        data.term && typeof data.term.title === 'string' && typeof data.term.termCode === 'string'
          ? { title: data.term.title, termCode: data.term.termCode }
          : null,
      courses: data.courses.slice(0, OFFLINE_SNAPSHOT_MAX_COURSES),
      exams: data.exams,
    };
  } catch {
    return null;
  }
}
