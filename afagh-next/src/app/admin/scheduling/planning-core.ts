// ═══════════════════════════════════════════════════════════════════════
//  هستهٔ خالص کارتابل برنامه‌ریزی — بدون React و بدون فراخوانی سرور.
//  هر چه اینجا هست تابع خالص است: ورودی مشخص، خروجی مشخص، قابل Unit Test.
// ═══════════════════════════════════════════════════════════════════════
import type {
  AutoScheduleScenario, ClassroomOption, CohortOption, CourseDemand,
  DepartmentOffering, PlanningTab, ProfessorOption, ProgramShiftType,
  SchedulingWorkspace, TimeSlot, WeekView,
} from './types';

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  مدل‌های چیدمان هوشمند — تنها منبع حقیقتِ «۴ مدل» برای کل کارتابل.
 * ───────────────────────────────────────────────────────────────────────
 *  ۳ مدلِ شیفت‌محورِ قبلی + مدلِ چهارم «فشرده ۲–۳ روز» که مخصوص مدیرگروه
 *  است. پیش‌تر نوار تب‌ها «۴ مدل» می‌نوشت ولی فقط ۳ گزینه وجود داشت و گام ۴
 *  هیچ کارتی برای مدل چهارم نداشت. حالا هر دو جای UI از همین آرایه می‌خوانند
 *  تا عدد و گزینه‌ها هرگز ناهماهنگ نشوند.
 * ═══════════════════════════════════════════════════════════════════════
 */
export type AutoModelId = 'MORNING' | 'AFTERNOON_WORKING' | 'FLEXIBLE' | 'COMPACT';

export const AUTO_SCHEDULE_MODELS = [
  {
    id: 'MORNING',
    label: '☀️ شیفت صبح',
    hint: 'جلسات را داخل بازهٔ ۰۶:۰۰–۱۳:۰۰ می‌چیند؛ مناسب دانشجویان تمام‌وقت.',
  },
  {
    id: 'AFTERNOON_WORKING',
    label: '🌆 شیفت عصر/شب',
    hint: 'جلسات را داخل بازهٔ ۱۳:۰۰–۲۰:۰۰ می‌چیند؛ مناسب دانشجویان شاغل.',
  },
  {
    id: 'FLEXIBLE',
    label: '⚡ شناور و متوازن',
    hint: 'بدون اجبار شیفت؛ فقط درٔ دسترس بودن استاد، ظرفیت و اشغال سالن.',
  },
  {
    id: 'COMPACT',
    label: '🗜️ فشرده ۲–۳ روز (ویژهٔ مدیرگروه)',
    hint: 'حداکثر ۳ روز هفته، بلوک‌های پشت‌سرهم و بدون ساعت خالی برای همان رشته.',
  },
] as const satisfies readonly { id: AutoModelId; label: string; hint: string }[];

/** مدل‌های شیفت‌محور — برای سازگاری با کد‌های قبلی (کشویی هدر) */
export const SHIFT_MODELS: { value: ProgramShiftType; label: string }[] = AUTO_SCHEDULE_MODELS
  .filter(m => m.id !== 'COMPACT')
  .map(m => ({ value: m.id as ProgramShiftType, label: m.label }));

/** نقش‌هایی که اجازهٔ اعمال مدل «فشرده» را دارند (ویژهٔ مدیرگروه / مدیر آموزش) */
export const COMPACT_MODEL_ROLES = ['DEP_HEAD', 'ADMIN'] as const;

/**
 * گیت مدل فشرده — خالص و قابل تست.
 * اگر نقش‌ها از سرور برسد، فقط DEP_HEAD/ADMIN مجازند. اگر نرسد (نسخهٔ قدیمی
 * payload) به دامنه برمی‌گردیم: کارتابل دپارتمان فقط با DEP_HEAD باز می‌شود.
 */
export function canUseCompactModel(
  roles: readonly string[] | null | undefined,
  scope?: 'admin' | 'dept',
): boolean {
  if (roles && roles.length > 0) {
    return roles.some(r => (COMPACT_MODEL_ROLES as readonly string[]).includes(r));
  }
  return scope === 'dept';
}

/**
 * استادِ «تهی» برای وقتی هنوز هیچ استادی در سامانه ثبت نشده (دانشگاهِ تازه‌راه‌افتاده).
 * بدون این، `professors[0]` برابر undefined می‌شد و خواندن `.id` روی آن کل
 * صفحه را — چه در سرور چه در مرورگر — از کار می‌انداخت.
 */
export const NO_PROFESSOR: ProfessorOption = {
  id: 0, name: '— استادی ثبت نشده —', staffCode: '', academicRank: '—',
  contractType: 'تمام‌وقت', departmentId: null, departmentName: '—', maxWeeklyUnits: 1,
  maxDailyHours: 0, hasSubmittedAvailability: false, employmentType: null,
};

export const faNum = (n: number | string | null | undefined) => (n === null || n === undefined ? '—' : String(n).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]));

/**
 * وزن مرتبهٔ علمی استاد — از متن فارسی `academicRank`.
 * ترتیب بررسی مهم است: اول «دانشیار»/«استادیار» (چون هر دو شامل «استاد»اند)،
 * بعد «استاد» خالص (استاد تمام). تطابق شامل شروعِ رشته هم هست (مثل «مربی‌ارشد»).
 * نامشخص/خالی/«کارشناس» → ۲ (خنثی، نه صفر مطلق).
 */
export function profRankWeight(academicRank: string | null | undefined): number {
  const r = normalizeFa(String(academicRank ?? ''));
  if (!r || /کارشناس/.test(r)) return 2;
  if (r.includes('دانشیار')) return 12;
  if (r.includes('استادیار')) return 8;
  if (r.includes('استاد')) return 16;
  if (r.includes('مربی')) return 4;
  return 2;
}

/**
 * وزن نوع همکاری استاد — از `cooperationType`/`employmentType`.
 * تمام‌وقت → ۶، حق‌التدریس یا نیمه‌وقت → ۲، نامشخص → ۰ (خنثی).
 */
export function profEmploymentWeight(employmentType: string | null | undefined): number {
  const t = normalizeFa(String(employmentType ?? ''));
  if (!t) return 0;
  if (t.includes('تمام')) return 6;
  if (t.includes('حق') || t.includes('نیمه')) return 2;
  return 0;
}

/**
 * رتبه‌بندی «پیشنهاد استاد» برای یک ارائهٔ گام ۱ — خالص و Unit-Test‌شده.
 *
 * امتیاز ADDITIVE است (هرگز ضربی) تا در دانشگاه‌های بدونِ ارزشیابی صفر نشود:
 *   score = rankWeight + employmentWeight + dedicatedGroupWeight + times*2 + evalScore
 *   - rankWeight: وزن مرتبهٔ علمی (profRankWeight).
 *   - employmentWeight: وزن نوع همکاری (profEmploymentWeight).
 *   - dedicatedGroupWeight: استادِ «اختصاصی گروه» (departmentId او دقیقاً برابر
 *     courseDeptId درس) → ۴؛ مشترک/غیراختصاصی → ۰.
 * مبنای سابقه: تعداد ارائه‌های «ترم‌های دیگر» همان درس. نمرهٔ ارزشیابی عددِ
 * واقعیِ ثبت‌شدهٔ دیتابیس است (evaluation_responses)؛ نبودِ رکورد فقط یعنی
 * ۰ امتیاز از آن جمله — هرگز کل score صفر نمیشود. اساتیدی که با این ارائه
 * از سقف بارشان (`maxWeeklyUnits`) رد می‌شوند، بعد از گزینه‌های جای‌جای‌شده
 * می‌آیند. فقط «پیشنهاد» است — انتخاب خودکار انجام نمی‌شود.
 */
export type ProfSuggestionEntry = {
  profId: number;
  times: number;
  evalScore: number;
  fitsCap: boolean;
  score: number;
};

export function suggestProfessorRanking(opts: {
  pool: { id: number; maxWeeklyUnits: number; academicRank?: string | null; employmentType?: string | null; departmentId?: number | null }[];
  demand: { courseId: number; units: number; groupCount?: number; courseDeptId?: number | null };
  history: Record<string, number>;
  evalScores: Record<number, number>;
  currentLoads: Record<number, number>;
}): ProfSuggestionEntry[] {
  const groupCount = opts.demand.groupCount ?? 1;
  const load = (Number(opts.demand.units) || 0) * groupCount;
  return opts.pool
    .map(p => {
      const times = opts.history[`${opts.demand.courseId}:${p.id}`] ?? 0;
      const evalScore = opts.evalScores[p.id] ?? 0;
      const fitsCap = (opts.currentLoads[p.id] ?? 0) + load <= p.maxWeeklyUnits;
      const empW = profEmploymentWeight(p.employmentType);
      const dedicated = p.departmentId != null && p.departmentId === opts.demand.courseDeptId ? 4 : 0;
      return {
        profId: p.id,
        times,
        evalScore,
        fitsCap,
        score: profRankWeight(p.academicRank) + empW + dedicated + times * 2 + evalScore,
        empW,
      };
    })
    // گزینه‌های در-سقف اول؛ امتیاز نزولی؛ تساویِ امتیاز با وزن نوع همکاری شکسته
    // می‌شود (تعهد تماموقت مقدم) و در نهایت ترتیب pool حفظ می‌شود.
    .sort((a, b) => Number(b.fitsCap) - Number(a.fitsCap) || b.score - a.score || b.empW - a.empW)
    .map(({ empW: _empW, ...entry }) => entry);
}

/**
 * سقف تعداد گروه‌های موازی یک درس در یک ترم.
 * قبلاً UI فقط ۱ تا ۳ را می‌داد، ولی در عمل دروسِ پرجمعیت (عمومی/پایه) تا
 * ۵–۶ گروه هم ارائه می‌شوند؛ حالا ورودی آزاد است و این سقف جلوی عدد نامعقول
 * (و انفجار محاسبهٔ بار استاد) را می‌گیرد.
 */
export const MAX_GROUPS_PER_COURSE = 20;
/** نرمال‌سازی تعداد گروه‌ها: عدد صحیح، حداقل ۱، حداکثر MAX_GROUPS_PER_COURSE */
export const clampGroupsCount = (n: unknown): number => {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v) || v < 1) return 1;
  return Math.min(MAX_GROUPS_PER_COURSE, v);
};

/** ظرفیت پیش‌فرض یک گروه کلاسی — مبنای پیشنهاد خودکار تعداد گروه */
export const DEFAULT_MAX_STUDENTS_PER_GROUP = 40;

/**
 * پیشنهاد خودکار تعداد گروه بر اساس تعداد دانشجو.
 *
 * ورودی‌های پرجمعیت (مثلاً ورودی مهر با ۹۰ نفر) یک گروه ۴۰ نفره جواب نمی‌دهد؛
 * سیستم خودش «۲ گروه» پیشنهاد می‌دهد و مدیرگروه با یک کلیک اعمالش می‌کند.
 * مبنای محاسبه: بزرگ‌ترِ «ثبت‌نام‌شده» و «ظرفیت» — چون پیش از پایان ثبت‌نام،
 * ظرفیتِ اعلامی نمایندهٔ واقعیِ تقاضاست.
 */
export function suggestGroupsCount(opts: {
  enrolled?: number | null;
  capacity?: number | null;
  maxPerGroup?: number | null;
}): number {
  const enrolled = Math.max(0, Number(opts.enrolled ?? 0) || 0);
  const capacity = Math.max(0, Number(opts.capacity ?? 0) || 0);
  const per = Math.max(1, Number(opts.maxPerGroup ?? DEFAULT_MAX_STUDENTS_PER_GROUP) || DEFAULT_MAX_STUDENTS_PER_GROUP);
  const students = Math.max(enrolled, capacity);
  if (students <= 0) return 1;
  return clampGroupsCount(Math.ceil(students / per));
}

export const DAY_NAMES = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنج‌شنبه', 'جمعه'];
export const faToEnDigits = (s: string) =>
  String(s)
    .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

/**
 * استخراج تاریخ‌های 'YYYY/MM/DD' از متن آزاد (تعطیلات).
 * ⚠️ رقوم اول به لاتین تبدیل می‌شوند: کاربر در فیلد «تعطیلات» طبیعی است
 *    «۱۴۰۵/۰۷/۰۱» تایپ کند؛ نسخهٔ قبلی فقط لاتین را می‌خواند و تعطیلِ
 *    فارسی‌رقم بی‌صدا نادیده گرفته می‌شد ⇒ جلسه در روز تعطیل تولید می‌شد.
 */
export const parseJalaliDates = (s: string): string[] => {
  const norm = faToEnDigits(String(s));
  return (norm.match(/\d{4}\s*[/٫]\s*\d{1,2}\s*[/٫]\s*\d{1,2}/g) || [])
    .map(p => p.replace(/\s+/g, '').replace(/٫/g, '/'));
};
/**
 * نرمال‌سازی حروف فارسی/عربی.
 *
 * ⚠️ چرا لازم شد: دادهٔ `courses.courseType` با «ی عربی» (ي) و «ک عربی» (ك)
 * ذخیره شده است (`تخصصي`, `پايه`, `اصلي`, `عمومي`) — در کل جدول دوره‌ها
 * ۵٩۴۹ ردیف عربی و صفر ردیف فارسی. هر مقایسه‌ای که با «ی فارسی» نوشته شده
 * بود هرگز تطبیق نمی‌خورد و نتیجه‌اش این بود که همهٔ درس‌ها «عمومی» دیده
 * می‌شدند. اینجا یک‌بار برای همیشه یکسان‌سازی می‌شود.
 */
export const normalizeFa = (s: string | null | undefined): string =>
  String(s ?? '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/ۀ/g, 'ه')
    .replace(/\u200c/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * رتبهٔ نوع درس برای ترتیب ردیف‌ها: ابتدا دروس عمومی و مشترک (که معمولاً
 * بین‌گروهی‌اند و باید اول جا بیفتند)، سپس پایه، سپس تخصصی/اختصاصی.
 */
export function courseTypeRank(courseType: string): number {
  const t = normalizeFa(courseType);
  if (/عمومی|عمومي|مشترک|الزامی مشترک/.test(t)) return 0;
  if (/پایه|پايه/.test(t)) return 1;
  if (/اصلی|اصلي/.test(t)) return 2;
  if (/تخصصی|تخصصي|اختصاصی|اختصاصي/.test(t)) return 3;
  if (/اختیاری|اختياري|انتخابی|انتخابي/.test(t)) return 4;
  if (/عملی|عملي|آزمایشگاه|آزمايشگاه|کارگاه|کارورزی|کارورزي|پروژه|پایان/.test(t)) return 5;
  return 6;
}

/** نمایش نوع درس: مقدار واقعیِ نرمال‌شده؛ فقط وقتی خالی است «نامشخص» */
export const displayCourseType = (courseType: string | null | undefined): string =>
  normalizeFa(courseType) || 'نامشخص';

export function mapDemands(demands: SchedulingWorkspace['demands']): CourseDemand[] {
  return demands.map(d => ({
    id: d.offeringId,
    courseId: d.courseId,
    courseDeptId: d.courseDeptId,
    programId: d.programId,
    programTitle: d.programTitle,
    programIds: d.programIds ?? [],
    semesterNo: d.semesterNo ?? null,
    cohortId: d.cohortId,
    cohortTitle: d.cohortTitle,
    cohortMerged: d.cohortMerged,
    code: d.code,
    title: d.title,
    units: Number(d.units) || 0,
    groupNumber: d.groupNumber,
    courseType: displayCourseType(d.courseType),
    courseTypeRank: courseTypeRank(d.courseType ?? ''),
    preferredProfId: d.professorId ?? 0,
    isCoTaught: d.isCoTaught || undefined,
    coProfId: d.coProfId ?? undefined,
    requiredRoomType: 'THEORY',
    capacity: d.capacity,
    enrolledCount: d.enrolledCount,
    groupsCount: 1,
    weekRecurrence: 'ALL',
    sessionsCountPerWeek: 1,
    examDate: d.examDate ?? '',
    isSharedService: d.isSharedService,
    offeringScope: d.offeringScope,
  }));
}

export function mapClassrooms(rooms: SchedulingWorkspace['classrooms'], allocatedRoomIds: number[]): ClassroomOption[] {
  return rooms.map(r => ({
    id: r.id,
    name: r.name,
    buildingName: r.buildingName,
    capacity: r.capacity,
    roomType: (['THEORY', 'LAB', 'GYM', 'EXAM'].includes(r.roomType) ? r.roomType : 'THEORY') as ClassroomOption['roomType'],
    equipment: [],
    isActive: r.isActive !== 0,
    facultyId: r.facultyId ?? null,
    facultyName: r.facultyName ?? '—',
    facultyStudents: r.facultyStudents ?? 0,
    isAllocatedToDept: allocatedRoomIds.includes(r.id),
  }));
}
/** سقف‌های تدریس استاد فعلاً ستون دیتابیسی ندارند (گپ شناخته‌شدهٔ طراحی)؛ پیش‌فرض صریح */
export const PROF_DEFAULT_MAX_UNITS = 16;
export const PROF_DEFAULT_MAX_DAILY_HOURS = 6;

export function mapProfessors(profs: SchedulingWorkspace['professors'], avail: SchedulingWorkspace['availabilities']): ProfessorOption[] {
  return profs.map(p => ({
    id: p.id,
    name: p.name,
    staffCode: p.staffCode ?? '—',
    academicRank: p.academicRank ?? '—',
    contractType: 'تمام‌وقت',
    employmentType: (p as any).employmentType ?? null,
    departmentId: p.departmentId ?? null,
    departmentName: p.departmentName ?? '—',
    maxWeeklyUnits: PROF_DEFAULT_MAX_UNITS,
    maxDailyHours: PROF_DEFAULT_MAX_DAILY_HOURS,
    hasSubmittedAvailability: avail.some(a => a.staffId === p.id),
  }));
}

export const ENTRY_TERM_NAMES: Record<number, string> = { 1: 'مهر', 2: 'بهمن', 3: 'تابستان' };

/**
 * «نیمسال ورود» — نه «سال ورود». دانشجو در مهر یا بهمن وارد می‌شود و برنامهٔ
 * ترم اول/دوم او با همین نیمسال ورود تعیین می‌شود (منبع: students.entryYear +
 * students.entryTerm).
 */
export const entryCohortTitle = (year: number | string, term?: number | null): string => {
  const y = faNum(year);
  return term && ENTRY_TERM_NAMES[term] ? `نیمسال ورود ${ENTRY_TERM_NAMES[term]} ${y}` : `نیمسال ورود ${y}`;
};

export function mapCohorts(cohorts: SchedulingWorkspace['cohorts']): CohortOption[] {
  return cohorts.map(c => ({
    id: `${c.entryYear}-${c.entryTerm ?? 1}`,
    entryYear: faNum(c.entryYear),
    semesterNo: c.entryTerm ?? 1,
    title: entryCohortTitle(c.entryYear, c.entryTerm),
    expectedStudents: c.expectedStudents,
    majorId: (c as any).majorId ?? null,
  }));
}

export function mapOfferings(rows: SchedulingWorkspace['approvedOfferings']): DepartmentOffering[] {
  return rows.map(r => ({
    id: r.offeringId,
    termId: 0,
    programId: 0,
    programTitle: 'همهٔ رشته‌ها',
    cohortId: 'ALL',
    cohortTitle: 'کلیهٔ ورودی‌ها',
    courseId: r.offeringId,
    code: r.code,
    title: r.title,
    units: Number(r.units) || 0,
    courseType: r.courseType,
    groupNumber: r.groupNumber,
    professorId: r.professorId ?? 0,
    professorName: r.professorName,
    capacity: r.capacity,
    enrolledCount: r.enrolledCount,
    waitlistCapacity: 0,
    classSchedules: [{
      dayOfWeek: (r.dayOfWeek ?? 0),
      dayName: r.dayName,
      slotId: 0,
      startTime: r.startTime,
      endTime: r.endTime,
      roomId: r.roomId ?? 0,
      roomName: r.roomName,
      buildingName: r.buildingName,
      weekType: 'ALL',
    }],
    examSchedule: null,
  }));
}

export const PHASE_LABELS: Record<string, string> = {
  SUPPLY: 'تأمین (فاز ۱)',
  ALLOCATION: 'تخصیص (فاز ۲)',
  REVIEW: 'بازبینی کارشناس (فاز ۳)',
  PUBLISHED: 'منتشرشده (فاز ۴)',
};
// ==========================================
// BELL SCHEDULE PRESETS
// ==========================================

export const TIME_SLOT_PRESETS = {
  STANDARD_120: {
    name: 'الگوی ۱۲۰ دقیقه‌ای (۲ ساعته استاندارد)',
    description: 'کلاس‌های ۲ ساعته استاندارد دانشگاه‌ها با ۳۰ دقیقه استراحت بین کلاس‌ها',
    slots: [
      { id: 1, label: '۰۸:۰۰ الی ۱۰:۰۰', startTime: '08:00', endTime: '10:00', isBreak: false },
      { id: 2, label: '۱۰:۰۰ الی ۱۲:۰۰', startTime: '10:00', endTime: '12:00', isBreak: false },
      { id: 3, label: '۱۲:۰۰ الی ۱۳:۳۰ (نماز و ناهار)', startTime: '12:00', endTime: '13:30', isBreak: true },
      { id: 4, label: '۱۳:۳۰ الی ۱۵:۳۰', startTime: '13:30', endTime: '15:30', isBreak: false },
      { id: 5, label: '۱۵:۳۰ الی ۱۷:۳۰', startTime: '15:30', endTime: '17:30', isBreak: false },
      { id: 6, label: '۱۷:۳۰ الی ۱۹:۳۰', startTime: '17:30', endTime: '19:30', isBreak: false },
    ],
  },
  STANDARD_90: {
    name: 'الگوی ۹۰ دقیقه‌ای (۱٫۵ ساعته سراسری)',
    description: 'کلاس‌های ۱٫۵ ساعته مناسب دروس ۳ واحدی (۲ جلسه ۹۰ دقیقه‌ای در هفته)',
    slots: [
      { id: 1, label: '۰۸:۰۰ الی ۰۹:۳۰', startTime: '08:00', endTime: '09:30', isBreak: false },
      { id: 2, label: '۰۹:۴۵ الی ۱۱:۱۵', startTime: '09:45', endTime: '11:15', isBreak: false },
      { id: 3, label: '۱۱:۳۰ الی ۱۳:۰۰', startTime: '11:30', endTime: '13:00', isBreak: false },
      { id: 4, label: '۱۳:۰۰ الی ۱۳:۴۵ (نماز و ناهار)', startTime: '13:00', endTime: '13:45', isBreak: true },
      { id: 5, label: '۱۳:۴۵ الی ۱۵:۱۵', startTime: '13:45', endTime: '15:15', isBreak: false },
      { id: 6, label: '۱۵:۳۰ الی ۱۷:۰۰', startTime: '15:30', endTime: '17:00', isBreak: false },
      { id: 7, label: '۱۷:۱۵ الی ۱۸:۴۵', startTime: '17:15', endTime: '18:45', isBreak: false },
    ],
  },
  STANDARD_60: {
    name: 'الگوی ۶۰ دقیقه‌ای (۱ ساعته کارگاهی/فشرده)',
    description: 'کلاس‌های ۱ ساعته مناسب کارگاه‌ها و جلسات رفع اشکال و تمرین',
    slots: [
      { id: 1, label: '۰۸:۰۰ الی ۰۹:۰۰', startTime: '08:00', endTime: '09:00', isBreak: false },
      { id: 2, label: '۰۹:۱۵ الی ۱۰:۱۵', startTime: '09:15', endTime: '10:15', isBreak: false },
      { id: 3, label: '۱۰:۳۰ الی ۱۱:۳۰', startTime: '10:30', endTime: '11:30', isBreak: false },
      { id: 4, label: '۱۱:۴۵ الی ۱۲:۴۵', startTime: '11:45', endTime: '12:45', isBreak: false },
      { id: 5, label: '۱۲:۴۵ الی ۱۳:۴۵ (نماز و ناهار)', startTime: '12:45', endTime: '13:45', isBreak: true },
      { id: 6, label: '۱۳:۴۵ الی ۱۴:۴۵', startTime: '13:45', endTime: '14:45', isBreak: false },
      { id: 7, label: '۱۵:۰۰ الی ۱۶:۰۰', startTime: '15:00', endTime: '16:00', isBreak: false },
      { id: 8, label: '۱۶:۱۵ الی ۱۷:۱۵', startTime: '16:15', endTime: '17:15', isBreak: false },
    ],
  },
};
// ═══════════════════════════════════════════════════════════════════════
// تنها «سناریوی» مشروع: برنامهٔ مصوب (approvedOfferings از DB)
// هیچ Solver در کلاینت نیست — پیشنهادها از موتور سرور (getSmartSuggestionsAction) می‌آیند.
// ═══════════════════════════════════════════════════════════════════════

export function buildRealScenario(
  offerings: DepartmentOffering[],
  hardConflicts: number,
  sessionsTotal: number,
  roomGrants: number,
): AutoScheduleScenario {
  const distinctDays = new Set(offerings.flatMap(o => o.classSchedules.map(cs => cs.dayOfWeek))).size;
  return {
    id: 'BALANCED',
    title: 'برنامهٔ مصوب ترم (دادهٔ واقعی از DB)',
    subtitle: 'جدول‌های نمایشی از schedules و class_sessions ساخته می‌شوند — بدون محاسبهٔ محلی.',
    description: 'این جدول همان برنامهٔ ثبت‌شده در پایگاه داده است؛ هیچ سناریویی در مرورگر ساخته نمی‌شود.',
    badgeColor: 'bg-emerald-100 text-emerald-800',
    accentBorder: 'border-emerald-300',
    bgGradient: 'from-emerald-50 to-white',
    kpi: {
      daysPerWeek: faNum(distinctDays),
      profSatisfaction: '—',
      conflictsRate: hardConflicts > 0 ? `${faNum(hardConflicts)} تداخل سخت` : 'صفر',
      roomEfficiency: faNum(roomGrants),
      studentComfort: '—',
      commuteScore: faNum(sessionsTotal) + ' جلسه',
    },
    offerings,
  };
}

// ──────────────── منطق خالص (اولین بار در این دور از کامپوننت بیرون آمد) ────────────────

/** صفحه‌بندی جدول تقاضا: هر بار ۱۰۰ ردیف — ردیف‌های این جدول سنگین‌اند */
export const DEMAND_PAGE = 100;

/** تب‌های مشروع کارتابل — تنها ورودی قابل قبول برای ?tab= */
export const PLANNING_TABS = [
  // فاز ۰: انتخاب رشته × ترم — تا این قلم تعیین نشود، فاز‌های بعدی معنا ندارند
  'PROGRAM_SCOPE',
  'CURRICULUM_ASSIGN', 'TERM_PLAN', 'PROF_QUOTAS', 'DEPT_ROOMS', 'SCENARIOS',
  'PROFESSOR_SCHEDULE', 'APPROVED', 'TERM_CALENDAR',
] as const satisfies readonly PlanningTab[];

/**
 * تب آغازین از query string (`/admin/scheduling?tab=SCENARIOS`).
 * مقدار نامعتبر/خالی هرگز state را نمی‌شکند → همیشه به تب ۱ برمی‌گردد.
 */
export function resolveTab(v: string | null | undefined): PlanningTab {
  const s = (v ?? '').trim().toUpperCase();
  return (PLANNING_TABS as readonly string[]).includes(s) ? (s as PlanningTab) : 'PROGRAM_SCOPE';
}

/**
 * بار واحد هر استاد از روی تقاضا‌ها، با احتساب درس‌های مشترک (تئوری/عملی).
 * ⚠️ قبلاً داخل useMemo کامپوننت بود؛ بیرون‌آمدنش یعنی «سقف واحد و تقسیم سهم»
 *    حالا قابل Unit Test است → tests/scheduling-planning-core.test.ts
 */
export function computeProfUnits(
  demands: CourseDemand[],
  professors: ProfessorOption[],
): { [profId: number]: { units: number; coursesCount: number } } {
  const map: { [profId: number]: { units: number; coursesCount: number } } = {};
  professors.forEach(p => { map[p.id] = { units: 0, coursesCount: 0 }; });

  demands.forEach(d => {
    const primaryProfId = d.preferredProfId;
    if (d.isCoTaught && d.coProfId) {
      const theoryUnits = Math.round((d.units * (d.theoryWeightRatio || 0.70)) * 10) / 10;
      const labUnits = Math.round((d.units * (d.labWeightRatio || 0.30)) * 10) / 10;
      if (map[primaryProfId]) {
        map[primaryProfId].units += (theoryUnits * d.groupsCount);
        map[primaryProfId].coursesCount += d.groupsCount;
      }
      if (map[d.coProfId]) {
        map[d.coProfId].units += (labUnits * d.groupsCount);
        map[d.coProfId].coursesCount += d.groupsCount;
      }
    } else if (map[primaryProfId]) {
      map[primaryProfId].units += (d.units * d.groupsCount);
      map[primaryProfId].coursesCount += d.groupsCount;
    }
  });

  return map;
}

/**
 * وضعیت واقعی اعلام درٔ دسترس بودن در یک اسلات (از professor_availabilities).
 * بازهٔ استاد باید شروع اسلات را بپوشاند: startTime <= slot.start و endTime > slot.start.
 * روز هفته در دیتابیس ۰‌پایه است (شنبه=۰)، شاخص آرایه ۰‌پایه.
 */
export function slotAvailStatus(
  rows: SchedulingWorkspace['availabilities'],
  profId: number,
  dayIdx: number,
  slot: Pick<TimeSlot, 'startTime'>,
): 'PREF' | 'AVAIL' | 'NONE' {
  const mine = rows.filter(r =>
    r.staffId === profId && r.dayOfWeek === dayIdx &&
    r.startTime != null && r.endTime != null &&
    r.startTime <= slot.startTime && r.endTime > slot.startTime
  );
  if (!mine.length) return 'NONE';
  return mine.some(r => r.status === 'PREF') ? 'PREF' : 'AVAIL';
}

/** فیلتر زمینه‌دار (رشته / ورودی / نمای هفته) — یکجا برای جدول‌ها و ماتریس */
export function filterScenarioOfferings(
  offerings: DepartmentOffering[],
  ctx: { programId: number; cohortId: string; weekFilter: WeekView },
): DepartmentOffering[] {
  let list = offerings;
  if (ctx.programId > 0) list = list.filter(o => o.programId === 0 || o.programId === ctx.programId);
  if (ctx.cohortId !== 'ALL') list = list.filter(o => o.cohortId === 'ALL' || o.cohortId === ctx.cohortId);
  if (ctx.weekFilter !== 'ALL_VIEW') {
    list = list.filter(o => o.classSchedules.some(cs => cs.weekType === 'ALL' || cs.weekType === ctx.weekFilter));
  }
  return list;
}

export function filterContextDemands(
  demands: CourseDemand[],
  ctx: { programId: number; cohortId: string; semester?: number | 'ALL' | 'NONE' },
): CourseDemand[] {
  let list = demands;
  // تفکیک رشته‌به‌رشته: درسی که به هیچ چارتی تعلق ندارد «مشترک» است و در
  // همهٔ رشته‌ها می‌آید؛ درسی که تعلق دارد فقط در رشتهٔ خودش.
  if (ctx.programId > 0) {
    list = list.filter(d => {
      const ids = d.programIds ?? [];
      return ids.length === 0 || ids.includes(ctx.programId);
    });
  }
  if (ctx.cohortId !== 'ALL') list = list.filter(d => d.cohortId === 'ALL' || d.cohortId === ctx.cohortId);
  // فاز ۰: ترمِ چارت. 'ALL' = همه، 'NONE' = فقط دروس بدون ترمِ تعیین‌شده
  const sem = ctx.semester;
  if (sem != null && sem !== 'ALL') {
    list = sem === 'NONE'
      ? list.filter(d => d.semesterNo == null)
      : list.filter(d => d.semesterNo === sem);
  }
  // ترتیب: دروس عمومی/مشترک اول، بعد پایه، بعد تخصصی — مرتب‌سازی پایدار
  // (بر اساس ترتیب اصلی) تا ردیف‌ها هنگام فیلتر جابه‌جا نشوند.
  return [...list].sort((a, b) => (a.courseTypeRank ?? 6) - (b.courseTypeRank ?? 6));
}

/**
 * دامنهٔ مدیرگروه بر تقاضا‌ها: فقط دروسِ دپارتمان‌های تحت مدیریت.
 *
 * دروسِ عمومی/معارف (مثل «انقلاب اسلامی») را مدیرگروهِ همان گروه تخصیص
 * می‌دهد؛ نمایشِ آن‌ها در تابلوِ گروه تخصصی فقط زمانِ برنامه‌ریزی را پر
 * می‌کرد و انتخاب‌ها را غیرواقعی می‌ساخت. `deptIds` خالی ⇒ هیچ (fail-closed).
 */
export function scopeDemandsToDepts<T extends { courseDeptId: number | null }>(
  demands: T[],
  deptIds: number[],
): T[] {
  if (!deptIds.length) return [];
  const allowed = new Set(deptIds);
  return demands.filter(d => d.courseDeptId != null && allowed.has(d.courseDeptId));
}

/**
 * دامنهٔ سالن‌های مدیرگروه: دانشکدهٔ دپارتمان‌های خودش + سالن‌های اختصاصیِ
 * همان دپارتمان‌ها + سالن‌هایی که سهمیه‌شان به او داده شده.
 *
 * بدونِ این، مدیرگروه برق هر ۱۳۸ سالنِ دانشگاه — از جمله باشگاه‌های
 * تربیت‌بدنی که مالِ او نیست — را می‌دید.
 */
export function scopeClassroomsToDepts<
  T extends { id: number; facultyId: number | null; departmentId?: number | null },
>(
  rooms: T[],
  facultyIds: number[],
  deptIds: number[],
  allocatedIds: number[],
): T[] {
  const fac = new Set(facultyIds);
  const dep = new Set(deptIds);
  const alloc = new Set(allocatedIds);
  return rooms.filter(r =>
    (r.facultyId != null && fac.has(r.facultyId)) ||
    (r.departmentId != null && dep.has(r.departmentId)) ||
    alloc.has(r.id),
  );
}

/**
 * وضعیت «کامل بودن برنامه» به تفکیک رشته.
 *
 * یک گروه می‌تواند چند رشته داشته باشد و برنامه‌ریزی هر رشته جدا تمام
 * می‌شود؛ مدیر گروه باید ببیند کدام رشته تمام شده و کدام هنوز درسِ بی‌استاد
 * یا بدون جایگاه در هفته دارد. منبع: تقاضا‌های همان رشته + برنامهٔ مصوب.
 */
export function programCompletion(
  demands: CourseDemand[],
  approved: DepartmentOffering[],
  programs: { id: number; title: string }[],
): { id: number; title: string; total: number; missingProf: number; unscheduled: number; complete: boolean }[] {
  const scheduled = new Set(approved.map(o => o.id));
  return programs.map(p => {
    const list = demands.filter(d => (d.programIds ?? []).includes(p.id));
    const missingProf = list.filter(d => !d.preferredProfId).length;
    const unscheduled = list.filter(d => !scheduled.has(d.id)).length;
    return {
      id: p.id,
      title: p.title,
      total: list.length,
      missingProf,
      unscheduled,
      complete: list.length > 0 && missingProf === 0 && unscheduled === 0,
    };
  });
}

/**
 * شمارهٔ ترمِ یک «نیمسال ورود» در نیمسال جاری.
 *
 * چرا لازم است: با انتخاب «نیمسال ورود مهر ۱۴۰۳» نباید کل چارت (ترم ۱ تا ۸)
 * یک‌جا نمایش داده شود؛ دانشجوی آن ورودی الان در ترم ۵ است و فقط دروس همان
 * ترم باید بیاید. محاسبه از روی کد‌های ترم انجام می‌شود (هر سال = ۲ نیمسال) و
 * به تعداد ترم‌های ثبت‌شده در دیتابیس وابسته نیست.
 */
export function cohortSemesterNo(
  entryYear: number | null | undefined,
  entryTerm: number | null | undefined,
  termCode: string | number | null | undefined,
): number | null {
  if (entryYear == null || termCode == null || termCode === '') return null;
  const code = Number(faToEnDigits(String(termCode)).replace(/\D/g, ''));
  const entryCode = Number(`${entryYear}${entryTerm ?? 1}`);
  if (!Number.isFinite(code) || !Number.isFinite(entryCode) || code <= 0) return null;
  const semOf = (c: number) => Math.floor(c / 10) * 2 + (c % 10);
  const ord = semOf(code) - semOf(entryCode) + 1;
  return ord >= 1 ? ord : null;
}

/**
 * ترمِ چارتی که فاز ۱ (گام ۱) باید نشان دهد.
 *
 * دو منبع دارد و **اولویت با ورودیِ انتخاب‌شده است**:
 *   ۱) اگر «نیمسال ورود» انتخاب شده باشد، ترمِ آن ورودی در نیمسال جاری
 *      (`cohortSemesterNo`) — چون چارتِ مصوب برای همان ورودی انتخاب می‌شود.
 *   ۲) وگرنه ترمِ چیپی که در فاز ۰ زده شده («ترم ۱..۴» / 'ALL' / 'NONE').
 *
 * ⚠️ چرا این تابع لازم شد: سرور (`listCurriculumDemands`) هم باید بداند کدام
 *    ترمِ چارت را بیاورد. تا پیش از این، سرور ترم را از زوج/فردِ
 *    `academic_terms."sortOrder"` حدس می‌زد (۱۴۰۵۱ ⇒ همیشه «ترم ۱») و کلاینت
 *    هم بعداً با `semesterNo` فیلتر می‌کرد ⇒ برای «ترم ۳» جدول گام ۱ خالی می‌ماند.
 *    حالا هر دو از همین یک تابع استفاده می‌کنند ⇒ هرگز ناهماهنگ نمی‌شوند.
 */
export function chartScopeSemester(opts: {
  cohortId: string;
  entryYear: number | null | undefined;
  entryTerm: number | null | undefined;
  termCode: string | number | null | undefined;
  selectedSemester: number | 'ALL' | 'NONE';
}): number | 'ALL' | 'NONE' {
  if (opts.cohortId !== 'ALL') {
    const ord = cohortSemesterNo(opts.entryYear, opts.entryTerm, opts.termCode);
    if (ord != null) return ord;
  }
  return opts.selectedSemester;
}

/**
 * ماتریس «رشته × ترم» برای فاز ۰.
 *
 * یک گروه ممکن است سه رشته داشته باشد؛ برنامه‌ریزی هر رشته ترم‌به‌ترم تمام
 * می‌شود. این تابع برای هر رشته، هر ترمِ چارت را با وضعیتش برمی‌گرداند تا
 * مدیرگروه ببیند «ترم ۱ این رشته کامل شد، برو ترم ۲».
 */
export function programSemesterMatrix(
  demands: CourseDemand[],
  approved: DepartmentOffering[],
  programs: { id: number; title: string; code?: string }[],
): {
  id: number; title: string; code: string;
  semesters: { semester: number | null; total: number; courses: number; missingProf: number; unscheduled: number; complete: boolean }[];
}[] {
  const scheduled = new Set(approved.map(o => o.id));
  return programs.map(p => {
    const list = demands.filter(d => (d.programIds ?? []).includes(p.id));
    const buckets = new Map<number | null, CourseDemand[]>();
    for (const d of list) {
      const key = d.semesterNo ?? null;
      const arr = buckets.get(key) ?? [];
      arr.push(d);
      buckets.set(key, arr);
    }
    const semesters = [...buckets.entries()]
      .map(([semester, rows]) => {
        const missingProf = rows.filter(d => !d.preferredProfId).length;
        const unscheduled = rows.filter(d => !scheduled.has(d.id)).length;
        return {
          semester,
          // total = تعداد گروه‌های ارائه؛ courses = درس متمایز — یک درس با
          // چند گروه فقط یک بار شمرده میشود (درخواست ۱۴۰۵/۰۸/۲۸).
          total: rows.length,
          courses: new Set(rows.map(r => r.courseId)).size,
          missingProf,
          unscheduled,
          complete: rows.length > 0 && missingProf === 0 && unscheduled === 0,
        };
      })
      // ترم‌های شماره‌دار اول (صعودی)، «نامشخص» آخر
      .sort((a, b) => (a.semester ?? 999) - (b.semester ?? 999));
    return { id: p.id, title: p.title, code: p.code ?? '', semesters };
  });
}

/** آمار پنل بازرس استاد: مجموع واحد، گروه‌ها، روز‌های در‌گیر و درصد سهمیه */export function inspectorSummary(offeringList: DepartmentOffering[], maxWeeklyUnits: number) {
  const totalUnits = offeringList.reduce((sum, o) => sum + o.units, 0);
  const distinctDays = new Set(offeringList.flatMap(o => o.classSchedules.map(cs => cs.dayOfWeek))).size;
  const distinctPrograms = Array.from(new Set(offeringList.map(o => o.programTitle)));
  return {
    totalUnits,
    groupsCount: offeringList.length,
    distinctDays,
    distinctPrograms,
    // سقف تنظیم‌نشده (۰) هرگز NaN تولید نمی‌کند
    quotaPercent: maxWeeklyUnits > 0 ? Math.min(100, Math.round((totalUnits / maxWeeklyUnits) * 100)) : 0,
  };
}

/** شمارهٔ گروه بعدی برای «تأمین از پیشنهاد موتور» = بیشینهٔ موجود + ۱ */
export function nextGroupNumber(existingGroups: number[]): number {
  return (existingGroups.length ? Math.max(...existingGroups) : 0) + 1;
}

/** سهم تئوری/عملی درس مشترک — همیشه داخل بازهٔ ۱۰..۹۰٪ و مکملِ دقیق */
export function coTeachingWeights(theoryPercent: number): { theory: number; lab: number } {
  const theory = Math.max(0.1, Math.min(0.9, theoryPercent / 100));
  return { theory, lab: Math.round((1 - theory) * 100) / 100 };
}
