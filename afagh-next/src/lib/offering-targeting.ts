// ═══ هدف‌گیری ارائه‌ها: چه دانشجویی چه درسی را می‌بیند ═══
// قواعد: مقطع (کارشناسی/ارشد…)، رشته، بازهٔ **نیمسال ورود** — NULL یعنی «بدون محدودیت».
//
// چرا «نیمسال ورود» و نه فقط سال؟
// ورودیِ دانشجو در این سامانه با (سال + نیمسال) شناخته می‌شود: `students.entryYear`
// + `students.entryTerm` (۱=مهر، ۲=بهمن، ۳=تابستان). همان کلید در حل چارت
// (`curriculum_versions.entryYearFrom/To` + `entryTermId`) هم به کار می‌رود.
// اگر هدف‌گیری فقط سال باشد، ارائه‌ای که مدیر گروه برای «بهمن ۱۴۰۲» چیده، برای
// ورودیِ «مهر ۱۴۰۲» هم دیده می‌شود و برنامه‌ریزیِ ترم بی‌معنا می‌شود.
export type Targeting = {
  targetDegreeLevelId: number | null;
  targetMajorId: number | null;
  entryYearStart: number | null;
  entryYearEnd: number | null;
  /** نیمسالِ ورودیِ مرزِ شروع (NULL = مهر، یعنی شروعِ همان سال) */
  entryTermStart?: number | null;
  /** نیمسالِ ورودیِ مرزِ پایان (NULL = تابستان، یعنی پایانِ همان سال) */
  entryTermEnd?: number | null;
};

export type StudentScope = {
  degreeLevelId: number;
  majorId: number | null;
  entryYear: number;
  /** نیمسال ورود دانشجو (۱/۲/۳) — NULL = نامشخص، مثل مهر رفتار می‌شود */
  entryTerm?: number | null;
};

/** ۱=مهر، ۲=بهمن، ۳=تابستان — هر مقدار نامعتبر به ۱ (مهر) نرمال می‌شود. */
export function normalizeEntryTerm(term: number | null | undefined): 1 | 2 | 3 {
  const n = Number(term);
  return n === 2 ? 2 : n === 3 ? 3 : 1;
}

const ENTRY_TERM_FA: Record<1 | 2 | 3, string> = { 1: 'مهر', 2: 'بهمن', 3: 'تابستان' };

/**
 * کلیدِ عددیِ مقایسه‌ایِ «نیمسال ورود»: ۱۴۰۲ + ۲ ⇒ ۱۴۰۲۲.
 * چون یک عددِ صعودی است، «بازه» با دو مقایسهٔ ساده بررسی می‌شود.
 * @param fallbackTerm نیمسالِ پیش‌فرض وقتی `term` خالی است (مرزِ شروع ۱، مرزِ پایان ۳)
 */
export function entrySemesterKey(
  year: number | null | undefined,
  term: number | null | undefined,
  fallbackTerm: 1 | 2 | 3 = 1,
): number | null {
  const y = Number(year);
  if (!Number.isFinite(y) || y <= 0) return null;
  const t = (Number(term) === 2 || Number(term) === 3) ? (Number(term) as 2 | 3) : fallbackTerm;
  return y * 10 + t;
}

/** برچسبِ یک مرز، مثل «مهر ۱۴۰۲» */
function boundLabel(year: number, term: 1 | 2 | 3): string {
  return `${ENTRY_TERM_FA[term]} ${year}`;
}

/** آیا این ارائه برای این دانشجو قابل مشاهده/انتخاب است؟ */
export function offeringVisible(o: Targeting, s: StudentScope): boolean {
  if (o.targetDegreeLevelId != null && o.targetDegreeLevelId !== s.degreeLevelId) return false; // ارشد ≠ کارشناسی
  if (o.targetMajorId != null && o.targetMajorId !== s.majorId) return false;                    // رشتهٔ دیگر

  const student = entrySemesterKey(s.entryYear, s.entryTerm, 1);
  if (student == null) return true;
  // مرزِ شروع: اگر نیمسال مشخص نشده باشد شروعِ سال (مهر) در نظر گرفته می‌شود.
  const from = entrySemesterKey(o.entryYearStart, o.entryTermStart, 1);
  // مرزِ پایان: اگر نیمسال مشخص نشده باشد پایانِ سال (تابستان) در نظر گرفته می‌شود
  // تا ردیف‌های قدیمی که فقط سال دارند دقیقاً مثل قبل رفتار کنند.
  const to = entrySemesterKey(o.entryYearEnd, o.entryTermEnd, 3);
  if (from != null && student < from) return false; // ورودی قدیمی‌تر از بازه
  if (to != null && student > to) return false;     // ورودی جدیدتر از بازه
  return true;
}

export function targetingLabel(o: Targeting, degreeTitle: (id: number) => string, majorTitle: (id: number) => string): string {
  const parts: string[] = [];
  if (o.targetDegreeLevelId != null) parts.push(degreeTitle(o.targetDegreeLevelId));
  if (o.targetMajorId != null) parts.push('رشتهٔ ' + majorTitle(o.targetMajorId));

  const hasTerm = o.entryTermStart != null || o.entryTermEnd != null;
  if (hasTerm) {
    // هدف‌گیریِ نیمسال‌محور: هر دو سر بازه صریح خوانده می‌شوند.
    const from = o.entryYearStart != null
      ? boundLabel(o.entryYearStart, normalizeEntryTerm(o.entryTermStart))
      : '•';
    const to = o.entryYearEnd != null
      ? boundLabel(o.entryYearEnd, o.entryTermEnd == null ? 3 : normalizeEntryTerm(o.entryTermEnd))
      : '•';
    parts.push(`ورودی ${from} تا ${to}`);
  } else if (o.entryYearStart != null || o.entryYearEnd != null) {
    // ردیف‌های قدیمی — فقط سال (بدون نیمسال)
    parts.push(`ورودی ${o.entryYearStart ?? '•'} تا ${o.entryYearEnd ?? '•'}`);
  }
  return parts.length ? parts.join(' · ') : 'همه';
}
