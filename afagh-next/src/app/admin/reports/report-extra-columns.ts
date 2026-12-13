/**
 * «ستون‌های بیشتر»ِ گزارش‌ها — دادهٔ خالص و مشترک بین سرور و کلاینت.
 *
 * چرا فایل جدا؟ کلاینت باید فهرست ستون‌های قابل‌افزودن را بداند (برای پنل
 * «ستون‌ها»)، ولی نباید ماژول‌های سرور/دیتابیس (`report-helpers` و …) به
 * باندل کلاینت کشیده شوند. این فایل فقط کلید/عنوان/قالب/برچسب دارد؛ SQL هر
 * کلید در `report-extra-sql.ts` (سمت سرور) تعریف می‌شود.
 *
 * افزودن گزارش تازه = یک ردیف در `EXTRA_COLUMNS_BY_KIND` + پیاده‌سازی خواندن
 * `filters.extraCols` در همان گزارش (روش مشترک: `studentListReport` یا
 * `resolveExtraColumns`). گزارش‌هایی که در این نگاشت نیستند فهرست ستون‌های
 * بیشتری نشان نمی‌دهند و رفتارشان دست‌نخورده است.
 */
export type ExtraColumnGroup =
  | 'هویتی و تماس'
  | 'تحصیلی'
  | 'پذیرش و سهمیه'
  | 'گروه و رشته'
  | 'پایان تحصیلات';

export type ExtraColumnDef = {
  /** کلید ستون — با کلید خروجیِ کوئری/`ReportColumn` یکی است */
  key: string;
  /** عنوان فارسی برای نمایش در پنل و سرستون خروجی */
  title: string;
  /** دستهٔ نمایش در پنل (برای گروه‌بندی چک‌باکس‌ها) */
  group: ExtraColumnGroup;
  /** قالب سلول — همان قالب‌های `ReportColumn.format` */
  format?: 'DATE' | 'DATETIME' | 'MONEY' | 'AMOUNT' | 'NUMBER' | 'YEAR';
  /** برچسب انسانی: کد را در خروجی به متن فارسی تبدیل می‌کند */
  label?: 'status' | 'gender' | 'quota';
};

/** کلید → تعریف ستون (مرجعِ واحدِ عنوان/قالب/برچسب برای هر ستون اختیاری) */
const CATALOG: Record<string, ExtraColumnDef> = {
  // ── هویتی و تماس (users) ──
  nc: { key: 'nc', title: 'کد ملی', group: 'هویتی و تماس' },
  fatherName: { key: 'fatherName', title: 'نام پدر', group: 'هویتی و تماس' },
  gender: { key: 'gender', title: 'جنسیت', group: 'هویتی و تماس', label: 'gender' },
  mobile: { key: 'mobile', title: 'موبایل', group: 'هویتی و تماس' },
  email: { key: 'email', title: 'ایمیل', group: 'هویتی و تماس' },
  birthDate: { key: 'birthDate', title: 'تاریخ تولد', group: 'هویتی و تماس', format: 'DATE' },
  birthCertNo: { key: 'birthCertNo', title: 'شماره شناسنامه', group: 'هویتی و تماس' },
  placeOfBirth: { key: 'placeOfBirth', title: 'محل تولد', group: 'هویتی و تماس' },
  address: { key: 'address', title: 'نشانی', group: 'هویتی و تماس' },
  postalCode: { key: 'postalCode', title: 'کد پستی', group: 'هویتی و تماس' },

  // ── تحصیلی (students) ──
  st: { key: 'st', title: 'وضعیت تحصیلی', group: 'تحصیلی', label: 'status' },
  y: { key: 'y', title: 'سال ورود', group: 'تحصیلی', format: 'YEAR' },
  entryTerm: { key: 'entryTerm', title: 'نیمسال ورود', group: 'تحصیلی' },
  entryDate: { key: 'entryDate', title: 'تاریخ ورود', group: 'تحصیلی', format: 'DATE' },
  currentTermNo: { key: 'currentTermNo', title: 'شمارهٔ ترم جاری', group: 'تحصیلی', format: 'NUMBER' },
  totalAverage: { key: 'totalAverage', title: 'معدل کل', group: 'تحصیلی', format: 'NUMBER' },
  totalTakenUnits: { key: 'totalTakenUnits', title: 'واحد اخذشده', group: 'تحصیلی', format: 'NUMBER' },
  totalPassedUnits: { key: 'totalPassedUnits', title: 'واحد گذرانده', group: 'تحصیلی', format: 'NUMBER' },
  totalFailedUnits: { key: 'totalFailedUnits', title: 'واحد مردودی', group: 'تحصیلی', format: 'NUMBER' },
  studyingMode: { key: 'studyingMode', title: 'نحوهٔ تحصیل', group: 'تحصیلی' },
  militaryStatus: { key: 'militaryStatus', title: 'وضعیت نظام وظیفه', group: 'تحصیلی' },

  // ── پذیرش و سهمیه (students) ──
  quotaType: { key: 'quotaType', title: 'سهمیه', group: 'پذیرش و سهمیه', label: 'quota' },
  scholarshipType: { key: 'scholarshipType', title: 'نوع بورس', group: 'پذیرش و سهمیه' },
  admissionSource: { key: 'admissionSource', title: 'منبع پذیرش', group: 'پذیرش و سهمیه' },
  sanjeshFileNumber: { key: 'sanjeshFileNumber', title: 'شمارهٔ پروندهٔ سنجش', group: 'پذیرش و سهمیه' },
  nativeType: { key: 'nativeType', title: 'بومی / غیربومی', group: 'پذیرش و سهمیه' },

  // ── گروه و رشته (majors/departments/faculties/degree) ──
  faculty: { key: 'faculty', title: 'دانشکده', group: 'گروه و رشته' },
  department: { key: 'department', title: 'گروه آموزشی', group: 'گروه و رشته' },
  majorCode: { key: 'majorCode', title: 'کد رشته', group: 'گروه و رشته' },
  degreeCode: { key: 'degreeCode', title: 'کد مقطع', group: 'گروه و رشته' },

  // ── پایان تحصیلات ──
  graduateDate: { key: 'graduateDate', title: 'تاریخ دانش‌آموختگی', group: 'پایان تحصیلات' },
  eduEndYear: { key: 'eduEndYear', title: 'سال پایان تحصیل', group: 'پایان تحصیلات', format: 'YEAR' },
  eduEndSemester: { key: 'eduEndSemester', title: 'نیمسال پایان تحصیل', group: 'پایان تحصیلات' },
};

/** ترتیب و فهرست ستون‌های اختیاریِ گزارش‌های «فهرست دانشجویان» */
const ROSTER_EXTRA_KEYS = [
  // هویتی و تماس
  'nc', 'fatherName', 'gender', 'mobile', 'email',
  'birthDate', 'birthCertNo', 'placeOfBirth', 'address', 'postalCode',
  // تحصیلی
  'st', 'y', 'entryTerm', 'entryDate', 'currentTermNo',
  'totalAverage', 'totalTakenUnits', 'totalPassedUnits', 'totalFailedUnits',
  'studyingMode', 'militaryStatus',
  // پذیرش و سهمیه
  'quotaType', 'scholarshipType', 'admissionSource', 'sanjeshFileNumber', 'nativeType',
  // گروه و رشته
  'faculty', 'department', 'majorCode', 'degreeCode',
  // پایان تحصیلات
  'graduateDate', 'eduEndYear', 'eduEndSemester',
];

/**
 * گزارش‌هایی که روی «فهرست دانشجویان» (جدول‌های students/users/majors/…)
 * ساخته شده‌اند و می‌توانند ستون‌های بیشتر بگیرند.
 */
const ROSTER_KINDS = [
  'active-term',
  'incomplete',
  'graduates',
  'entries',
  'noshow',
  'study-cert',
  'no-photo',
  'status-report',
  // ── مالی ──
  'tuition',
  'tuition-statement',
  'total-payments',
  'student-payments',
  // ── نمرات و امتحانات ──
  'course-grade-status',
  'transcript-card',
  'exam-entry-card',
] as const;

/** فهرست کاملِ ستون‌های اختیاریِ گزارش‌های «فهرست دانشجویان» */
export const ROSTER_EXTRA_COLUMNS: ExtraColumnDef[] =
  ROSTER_EXTRA_KEYS.map(key => CATALOG[key]).filter(Boolean);

export const EXTRA_COLUMNS_BY_KIND: Record<string, ExtraColumnDef[]> = Object.fromEntries(
  ROSTER_KINDS.map(kind => [kind, ROSTER_EXTRA_COLUMNS]),
);

/** ستون‌های اختیاریِ یک گزارش (خالی = این گزارش افزودن ستون ندارد) */
export function extraColumnsFor(kind: string): ExtraColumnDef[] {
  return EXTRA_COLUMNS_BY_KIND[kind] ?? [];
}

/** تعریف یک ستون اختیاری با کلیدش (اگر کلید ناشناخته باشد undefined) */
export function extraColumnDef(key: string): ExtraColumnDef | undefined {
  return CATALOG[key];
}
