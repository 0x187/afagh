/**
 * دادهٔ ناوبریِ مشترکِ پنج کارتابل (استاد / مدیر گروه / دانشجو / مراقب /
 * دانش‌آموخته) — مدیریت سایدبار اختصاصی خودش را دارد (`AdminNav`).
 *
 * چرا: پیش‌تر هر کارتابل ناوبریِ خودش را داشت — استاد در دسکتاپ هیچ منویی
 * نداشت (نوار پایینش `md:hidden` بود)، مدیر گروه یک نوار قرصیِ افقیِ بریده با
 * اسکرول‌بارِ پنهان داشت و سایدبار دانشجو با `sticky top-0` زیر سربرگِ ۱۱۰px
 * می‌رفت؛ مراقب یک نوار خطی در سربرگ داشت و دانش‌آموخته هیچ ناوبری داخلی.
 * این ماژول فقط **داده** است (بدون React) تا هم لایهٔ سرور بتواند
 * گروه‌ها را به `PortalNav` بدهد و هم فهرستِ موبایل هر کارتابل دست‌نخورده بماند.
 *
 * هیچ کلاسِ تیلویندی این‌جا «ساخته» نمی‌شود؛ همهٔ رشته‌ها ثابت‌اند تا اسکنرِ
 * Tailwind آن‌ها را ببیند.
 */

export type NavItem = {
  href: string;
  label: string;
  icon: string;
  exact?: boolean;
  /** شمارندهٔ کنارِ برچسب (مثلاً درخواست‌های در انتظارِ تأیید استاد). */
  badge?: number;
};
export type NavGroup = { key: string; title: string; items: NavItem[] };

/* ── رجیستریِ کانونیِ شش پرتال و مسیرهای ابزارِ فراپرتال (F-P2-1) ───────────── */

/**
 * شش پرتال رسمی سامانه و مسیرِ ریشهٔ هر کدام — منبع واحدِ حقیقت برای نگاشت پرتال↔مسیر.
 * ناوبریِ مدیریت اختصاصی است (`AdminNav`) ولی `/admin` یکی از همین شش پرتال است.
 */
export const PORTAL_ROUTES = {
  admin: '/admin',
  professor: '/professor',
  'group-manager': '/group-manager',
  student: '/student',
  proctor: '/proctor',
  alumni: '/alumni',
} as const;

export type PortalKey = keyof typeof PORTAL_ROUTES;

/** فهرستِ تایپ‌شدهٔ شش پرتال به همراه مسیرِ ریشه و عنوانِ فارسی */
export const PORTALS: ReadonlyArray<{ key: PortalKey; route: (typeof PORTAL_ROUTES)[PortalKey]; title: string }> = [
  { key: 'admin', route: PORTAL_ROUTES.admin, title: 'مدیریت' },
  { key: 'professor', route: PORTAL_ROUTES.professor, title: 'استاد' },
  { key: 'group-manager', route: PORTAL_ROUTES['group-manager'], title: 'مدیر گروه' },
  { key: 'student', route: PORTAL_ROUTES.student, title: 'دانشجو' },
  { key: 'proctor', route: PORTAL_ROUTES.proctor, title: 'مراقب' },
  { key: 'alumni', route: PORTAL_ROUTES.alumni, title: 'دانش‌آموخته' },
];

/**
 * مسیرهای ابزارِ «فراپرتال» که زیرِ layout یک پرتال خاص نیستند، ولی محافظت‌شده‌اند:
 * در `matcher` پراکسی لبه (`proxy.ts`) هستند (بررسی وجود و قالب کوکی نشست) و صفحهٔ
 * خودشان نیز با `getSessionUser()` گارد مستقل دارند.
 * توجه: `/change-password` عمداً در این فهرست و در `matcher` نیست؛ کاربرِ در انتظارِ
 * تغییر رمز باید بدون حلقه به آن برسد (`NEVER_BLOCK` در `proxy.ts`).
 */
export const CROSS_PORTAL_UTILITY_ROUTES = ['/messenger'] as const;

/**
 * قاعدهٔ صریحِ رندر برای شش پرتال (`force-dynamic`):
 * صفحات شش پرتال دادهٔ نشست/نقش/وضعیتِ لحظه‌ای کاربر را نشان می‌دهند و باید
 * `export const dynamic = 'force-dynamic'` داشته باشند (هم‌راستا با `staleTimes.dynamic=0`).
 * استثنای مستند: ریشهٔ `/group-manager` خودش داده‌ای رندر نمی‌کند و فقط `redirect`
 * به تبِ پیش‌فرض `/group-manager/courses` است (و مقصدِ ریدایرکت نیز پویاست).
 */
export const PORTAL_RENDER_DYNAMIC_RULE = 'force-dynamic' as const;

/** پنج سطح ناوبریِ `PortalNav` (همهٔ پرتال‌ها به‌جز مدیریت که `AdminNav` دارد) */
export type PortalSurface = 'professor' | 'group-manager' | 'student' | 'proctor' | 'alumni';

export type PortalTheme = {
  /** عنوانِ نوارِ بالای سایدبار (و نامِ گفت‌وگوی موبایل). */
  sheetTitle: string;
  /** برچسبِ `aria-label` ناوبری. */
  navLabel: string;
  /** نوارِ رنگیِ سربرگِ سایدبار. */
  panel: string;
  /** رنگِ خط/حاشیهٔ پوسته و پانویس. */
  border: string;
  /** حالتِ عادیِ ردیف. */
  hover: string;
  /** حالتِ فعال (تینت + حلقه) — `ring-1 ring-inset` در خودِ کامپوننت می‌آید. */
  active: string;
  /** سرستونِ گروه‌ها. */
  muted: string;
  /** نوارِ لهجهٔ ۳px لبهٔ ردیفِ فعال. */
  accent: string;
  /** کاشیِ ۲۴px آیکون — عادی. */
  tile: string;
  /** کاشیِ ۲۴px آیکون — فعال. */
  tileActive: string;
  /** حلقهٔ فوکوسِ هم‌رنگِ کارتابل. */
  focus: string;
};

/* ── استاد: ۱۲ مقصد، همان‌های `PROFESSOR_NAV` ───────────────────────────── */
export const PROFESSOR_GROUPS: NavGroup[] = [
  {
    key: 'teaching',
    title: 'تدریس',
    items: [
      { href: '/professor', label: 'داشبورد', icon: '📊', exact: true },
      { href: '/professor/schedule', label: 'برنامهٔ هفتگی تدریس', icon: '🗓️' },
      { href: '/professor/attendance', label: 'ثبت حضور و غیاب', icon: '📋' },
      { href: '/professor/virtual-classes', label: 'کلاس آنلاین', icon: '📡' },
    ],
  },
  {
    key: 'assessment',
    title: 'ارزیابی',
    items: [
      { href: '/professor/grades', label: 'بارم‌بندی و ثبت نمرات', icon: '📝' },
      { href: '/professor/performance-evaluation', label: 'عملکرد و ارزشیابی', icon: '📊' },
      /* مسیر `/admin/online-exams` جزو نقش PROFESSOR هم هست و لیست، فقط
         آزمون‌های درسِ خود استاد را نشان میدهد (`loadExamForUser`). تا پیش از
         این، استاد هیچ لینکی به آن نداشت و عملاً ماژول را «غایب» میدید. */
      { href: '/admin/online-exams', label: 'آزمون آنلاین', icon: '🧪' },
      /* مهاجرت ۰۱۶۴: پاسخ به اعتراض دانشجو + بازبینی تخصیصیِ مدیرگروه
         (صف، بر اساس نقش فیلتر میشود: استاد = اعتراضها + مصحح دوم). */
      { href: '/admin/exam-reviews', label: 'اعتراض و بازبینی', icon: '⚖️' },
      /* P3-02: نظرسنجی/انتخاباتِ مخاطبِ «اساتید» یا «همه» */
      { href: '/professor/polls', label: 'نظرسنجی و انتخابات', icon: '🗳️' },
    ],
  },
  {
    /* ⚠ گروهِ جدا برای پایان\u200cنامه — پیش‌تر فقط «پایان‌نامه‌های من» در گروهِ
       «ارزیابی» بود و دو مقصدِ حیاتیِ استاد اصلاً در سایدبارِ دسکتاپ نبود:
       «درخواست‌های راهنمایی» (تنها جای تأیید/ردِ تعیینِ استاد راهنما) و
       «حوزه‌های پژوهشی من» (محلِ اعلامِ حوزه‌ها). در موبایل هر دو بودند؛ در
       دسکتاپ نبودند — یعنی استادِ دسکتاپ اصلاً راهی به آن‌ها نداشت. */
    key: 'thesis',
    title: 'پایان‌نامه و راهنمایی',
    items: [
      { href: '/professor/thesis-requests', label: 'درخواست‌های راهنمایی', icon: '📥' },
      { href: '/professor/thesis-research-areas', label: 'حوزه‌های پژوهشی من', icon: '🧭' },
      { href: '/professor/thesis', label: 'پایان‌نامه‌های من', icon: '🔬' },
    ],
  },
  {
    key: 'finance',
    title: 'مالی و قرارداد',
    items: [
      { href: '/professor/finance-documents', label: 'قرارداد، مالی و اسناد', icon: '📑' },
      { href: '/professor/availability', label: 'اعلام ساعات حضور ترم', icon: '⏰' },
    ],
  },
  {
    key: 'communication',
    title: 'ارتباطات',
    items: [
      { href: '/professor/broadcast', label: 'پیام به کلاس', icon: '📣' },
      { href: '/professor/messages', label: 'صندوق پیام‌ها', icon: '✉️' },
    ],
  },
];

/* ── مدیر گروه: ۹ مقصد، همان‌های `GroupManagerNav` ─────────────────────────
   «خانه» پیشوندِ همهٔ مسیرهاست؛ جدا نگه داشته شده تا در گروهی با عنوانِ
   «برنامه‌ریزی» (که واقعاً دربارهٔ ارائه/ترم است) گم نشود. */
export const GM_GROUPS: NavGroup[] = [
  {
    key: 'overview',
    title: 'نمای کلی',
    items: [{ href: '/group-manager', label: 'خانه', icon: '🏠', exact: true }],
  },
  {
    key: 'planning',
    title: 'برنامه‌ریزی',
    items: [
      { href: '/group-manager/offerings', label: 'ارائه‌های ترم', icon: '🗂️' },
      { href: '/group-manager/scheduling', label: 'برنامه‌ریزی درسی', icon: '🗓️' },
      { href: '/group-manager/classrooms', label: 'کلاس‌ها', icon: '🏫' },
    ],
  },
  {
    key: 'courses',
    title: 'دروس',
    items: [
      { href: '/group-manager/courses', label: 'دروس گروه', icon: '📚' },
      { href: '/group-manager/equivalence', label: 'معادل‌سازی دروس', icon: '🔁' },
    ],
  },
  {
    key: 'students',
    title: 'دانشجویان',
    items: [
      { href: '/group-manager/bypass', label: 'درخواست‌های بدون پیش‌نیاز', icon: '⤴️' },
      { href: '/group-manager/grants', label: 'تخصیص درس ترم بالاتر', icon: '⬆️' },
      { href: '/group-manager/compensatory', label: 'دانشجویان جبرانی', icon: '🧾' },
    ],
  },
];

/* ── دانشجو: ۱۲ مقصد، همان‌های `NAV_ITEMS` ───────────────────────────────── */
export const STUDENT_GROUPS: NavGroup[] = [
  {
    key: 'education',
    title: 'آموزش',
    items: [
      { href: '/student', label: 'داشبورد هوشمند', icon: '📊', exact: true },
      { href: '/student/schedule', label: 'برنامه هفتگی', icon: '📅' },
      { href: '/student/exam-card', label: 'کارت آزمون و صندلی', icon: '📇' },
      { href: '/student/online-exams', label: 'آزمون آنلاین', icon: '🧪' },
    ],
  },
  {
    key: 'transcript',
    title: 'کارنامه تحصیلی',
    items: [
      { href: '/student/transcript', label: 'کارنامه کامل', icon: '📜' },
      { href: '/student/transcript/term', label: 'کارنامه نیمسال', icon: '🧾' },
    ],
  },
  {
    key: 'enrollment',
    title: 'انتخاب واحد',
    items: [
      { href: '/student/enroll', label: 'انتخاب واحد دروس ارائه‌شده', icon: '🛒' },
      { href: '/student/enroll-confirm', label: 'تأییدیهٔ انتخاب واحد', icon: '🧾' },
    ],
  },
  {
    key: 'finance',
    title: 'مالی',
    items: [
      { href: '/student/finance', label: 'امور مالی و شهریه', icon: '💳' },
      { href: '/student/finance/transcript', label: 'کارنامه مالی', icon: '🧾' },
    ],
  },
  {
    key: 'services',
    title: 'خدمات',
    items: [
      { href: '/student/messages', label: 'پیام‌های من', icon: '✉️' },
      { href: '/student/requests', label: 'میز خدمات و کمیسیون', icon: '📋' },
      { href: '/student/polls', label: 'نظرسنجی و انتخابات', icon: '🗳️' },
  { href: '/student/rank', label: 'رتبه و مقایسهٔ معدل', icon: '🏆' },
  { href: '/student/welfare', label: 'خدمات رفاهی', icon: '🤝' },
      { href: '/student/documents', label: 'مدارک و بایگانی', icon: '📁' },
      { href: '/student/virtual-classes', label: 'کلاس آنلاین و LMS', icon: '💻' },
      { href: '/student/chart', label: 'چارت مصوب سرفصل', icon: '🗺️' },
      { href: '/student/graduation', label: 'فارغ‌التحصیلی من', icon: '🎓' },
    ],
  },
  {
    key: 'thesis',
    title: 'پایان‌نامه',
    items: [
      { href: '/student/thesis-supervisor', label: 'انتخاب استاد راهنما', icon: '🧑‍🏫' },
      { href: '/student/thesis-proposal', label: 'پایان‌نامه و پروپوزال من', icon: '🔬' },
    ],
  },
];

/* ── مراقب: یک مقصدِ اصلی؛ مقصدِ مدیریت امتحانات را خودِ layout فقط برای
   نقش‌های ستادی می‌افزاید (گارد نقش، نقشهٔ دسکتاپ P0-5) ─────────────────── */
export const PROCTOR_GROUPS: NavGroup[] = [
  {
    key: 'exam',
    title: 'آزمون',
    items: [
      { href: '/proctor', label: 'حضور و غیاب آزمون با QR-Code', icon: '📷', exact: true },
    ],
  },
];

/* ── دانش‌آموخته: تک‌صفحه‌ای (درخواست خدمات + مدارک + پروفایل) ───────────── */
export const ALUMNI_GROUPS: NavGroup[] = [
  {
    key: 'portal',
    title: 'پورتال دانش‌آموختگان',
    items: [
      { href: '/alumni', label: 'صفحهٔ اصلی دانش‌آموختگان', icon: '🎓', exact: true },
    ],
  },
];

/* رنگِ هر کارتابل همان لهجهٔ فعلیِ خودش است: استاد نیلی، مدیر گروه فیروزه‌ای،
   دانشجو زمردی. رنگِ حلقه/کاشی/نوار هم هم‌خانوادهٔ همان لهجه است تا سایدبار
   شبیهِ هدرِ همان کارتابل بماند. */
export const PORTAL_THEME: Record<PortalSurface, PortalTheme> = {
  professor: {
    sheetTitle: 'منوی استاد',
    navLabel: 'ناوبری کارتابل استاد',
    panel: 'bg-indigo-700 text-white',
    border: 'border-slate-200 dark:border-slate-700',
    hover:
      'text-slate-700 hover:bg-slate-100/80 hover:text-slate-900 dark:text-slate-200 dark:hover:bg-slate-800/70 dark:hover:text-white',
    active:
      'bg-indigo-50 font-extrabold text-indigo-800 ring-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-100 dark:ring-indigo-800/70',
    muted: 'text-slate-500 dark:text-slate-400',
    accent: 'bg-indigo-600 dark:bg-indigo-400',
    tile: 'bg-slate-100 text-slate-500 ring-slate-200/80 group-hover:bg-white dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700',
    tileActive: 'bg-white text-indigo-700 ring-indigo-200 dark:bg-indigo-900/60 dark:text-indigo-200 dark:ring-indigo-700/70',
    focus:
      'focus-visible:ring-indigo-500/70 focus-visible:ring-offset-1 focus-visible:ring-offset-white dark:focus-visible:ring-offset-slate-900',
  },
  'group-manager': {
    sheetTitle: 'منوی مدیر گروه',
    navLabel: 'ناوبری کارتابل مدیر گروه',
    panel: 'bg-teal-700 text-white',
    border: 'border-slate-200 dark:border-slate-700',
    hover:
      'text-slate-700 hover:bg-slate-100/80 hover:text-slate-900 dark:text-slate-200 dark:hover:bg-slate-800/70 dark:hover:text-white',
    active:
      'bg-teal-50 font-extrabold text-teal-900 ring-teal-200 dark:bg-teal-950/60 dark:text-teal-100 dark:ring-teal-800/70',
    muted: 'text-slate-500 dark:text-slate-400',
    accent: 'bg-teal-600 dark:bg-teal-400',
    tile: 'bg-slate-100 text-slate-500 ring-slate-200/80 group-hover:bg-white dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700',
    tileActive: 'bg-white text-teal-700 ring-teal-200 dark:bg-teal-900/60 dark:text-teal-200 dark:ring-teal-700/70',
    focus:
      'focus-visible:ring-teal-500/70 focus-visible:ring-offset-1 focus-visible:ring-offset-white dark:focus-visible:ring-offset-slate-900',
  },
  student: {
    sheetTitle: 'منوی دانشجو',
    navLabel: 'ناوبری کارتابل دانشجو',
    panel: 'bg-emerald-700 text-white',
    border: 'border-slate-200 dark:border-slate-700',
    hover:
      'text-slate-700 hover:bg-slate-100/80 hover:text-slate-900 dark:text-slate-200 dark:hover:bg-slate-800/70 dark:hover:text-white',
    active:
      'bg-emerald-50 font-extrabold text-emerald-900 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-100 dark:ring-emerald-800/70',
    muted: 'text-slate-500 dark:text-slate-400',
    accent: 'bg-emerald-600 dark:bg-emerald-400',
    tile: 'bg-slate-100 text-slate-500 ring-slate-200/80 group-hover:bg-white dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700',
    tileActive: 'bg-white text-emerald-700 ring-emerald-200 dark:bg-emerald-900/60 dark:text-emerald-200 dark:ring-emerald-700/70',
    focus:
      'focus-visible:ring-emerald-500/70 focus-visible:ring-offset-1 focus-visible:ring-offset-white dark:focus-visible:ring-offset-slate-900',
  },
  proctor: {
    sheetTitle: 'منوی مراقب',
    navLabel: 'ناوبری کارتابل مراقب',
    panel: 'bg-slate-900 text-white',
    border: 'border-slate-200 dark:border-slate-700',
    hover:
      'text-slate-700 hover:bg-slate-100/80 hover:text-slate-900 dark:text-slate-200 dark:hover:bg-slate-800/70 dark:hover:text-white',
    active:
      'bg-slate-100 font-extrabold text-slate-900 ring-slate-300 dark:bg-slate-800 dark:text-white dark:ring-slate-600',
    muted: 'text-slate-500 dark:text-slate-400',
    accent: 'bg-indigo-600 dark:bg-indigo-400',
    tile: 'bg-slate-100 text-slate-500 ring-slate-200/80 group-hover:bg-white dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700',
    tileActive: 'bg-white text-indigo-700 ring-slate-300 dark:bg-indigo-950 dark:text-indigo-200 dark:ring-indigo-800',
    focus:
      'focus-visible:ring-slate-700/70 focus-visible:ring-offset-1 focus-visible:ring-offset-white dark:focus-visible:ring-offset-slate-900',
  },
  alumni: {
    sheetTitle: 'منوی دانش‌آموخته',
    navLabel: 'ناوبری کارتابل دانش‌آموخته',
    panel: 'bg-indigo-900 text-white',
    border: 'border-slate-200 dark:border-slate-700',
    hover:
      'text-slate-700 hover:bg-slate-100/80 hover:text-slate-900 dark:text-slate-200 dark:hover:bg-slate-800/70 dark:hover:text-white',
    active:
      'bg-indigo-50 font-extrabold text-indigo-900 ring-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-100 dark:ring-indigo-800/70',
    muted: 'text-slate-500 dark:text-slate-400',
    accent: 'bg-indigo-700 dark:bg-indigo-400',
    tile: 'bg-slate-100 text-slate-500 ring-slate-200/80 group-hover:bg-white dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700',
    tileActive: 'bg-white text-indigo-800 ring-indigo-200 dark:bg-indigo-900/60 dark:text-indigo-100 dark:ring-indigo-800/70',
    focus:
      'focus-visible:ring-indigo-700/70 focus-visible:ring-offset-1 focus-visible:ring-offset-white dark:focus-visible:ring-offset-slate-900',
  },
};
