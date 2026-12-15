import 'server-only';

// ════════════════════════════════════════════════════════════════════════════
// «درخواست اخذ درس از ترم بالاتر» — ارزیابی شرایط و قواعد انتخاب واحد
// ────────────────────────────────────────────────────────────────────────────
// درسِ ترم بالاتر در کاتالوگ عادی مخفی است (scopeOfferingsByCurriculum). این
// ماژول تنها مسیر مجازِ بازکردن آن است: دانشجو کنار درسِ ترم بالاتر دکمهٔ
// «درخواست اخذ از ترم بالاتر» را می‌زند و سیستم پیش از ثبت درخواست، همهٔ
// شرایط را می‌سنجد:
//   ۱) واجد شرایط بودن کلی:
//      - وضعیت پرونده ACTIVE
//      - چارت ترم‌بندی‌شده (TERM_MAPPED) با شمارهٔ ترم قابل تعیین
//      - گذراندن کامل دروس ترم‌های قبل (یا در حال گذراندنِ ترم جاری)
//      - معدل کل ≥ حداقل تعیین‌شده (تنظیم ENROLL_HIGHER_TERM_MIN_GPA)
//      - اخذ تمام دروسِ ترم جاریِ خودش (ثبت‌شده / سبد / درخواست باز)
//   ۲) قواعد همان درس:
//      - عضو چارت و دارای ترم پیشنهادی بزرگ‌تر از ترم جاری
//      - قبلاً پاس/ثبت/درخواست نشده باشد
//      - پیش‌نیازها برقرار باشد
//      - تداخل کلاسی و تداخل امتحانی با دروس ثبت‌شده/سبد/درخواست‌های باز نداشته باشد
//      - ظرفیت گروه خالی باشد (چون درخواست صندلی رزرو می‌کند)
//      - سقف واحد مجاز ترم با احتساب ثبت‌شده + سبد + درخواست‌های باز + این درس رعایت شود
// ════════════════════════════════════════════════════════════════════════════

import { and, eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import {
  academic_terms,
  cart_items,
  course_offerings,
  courses,
  enroll_bypass_requests,
  enrollments,
  schedules,
  students,
} from '@/db/schema';
import { resolveStudentCurriculumScope, type StudentCurriculumScope } from '@/lib/enroll-curriculum-scope';
import { buildPrereqContext, evaluateLogicTree, type PrereqContext } from '@/lib/enroll-engine';
import { calculateOfficialGPA, evaluateStudentRegulationStatus, round2 } from '@/lib/regulations-engine';
import { listTermsForUniversity, termOrdinalForEntry } from '@/lib/term-scope';
import { offeringVisible } from '@/lib/offering-targeting';
import { getNumber } from '@/lib/settings';

export type SimpleClass = { dayOfWeek: number; startTime: string; endTime: string };
export type SimpleExam = { examDate: string; startTime: string; endTime: string };
export type SimpleSched = { classes: SimpleClass[]; exam?: SimpleExam };

export type HigherTermState = {
  eligible: boolean;
  reasons: string[];
  gpa: number | null;
  minGpa: number;
  currentOrdinal: number | null;
  chartResolved: boolean;
  planningMode: 'TERM_MAPPED' | 'COURSE_LIST';
  previousRemaining: { code: string; title: string; semester: number | null }[];
  ownTermMissing: { code: string; title: string }[];
  registeredUnits: number;
  cartUnits: number;
  pendingUnits: number;
  usedUnits: number;
  capUnits: number;
  remainingUnits: number;
  /** 🎓 دانشجوی ترم آخر (باقیماندهٔ واحد ≤ سقف ترم فارغ‌التحصیلی آیین‌نامه، مثلاً ۲۴ واحد کارشناسی) —
   *  از شرایط معدل/گذراندن ترم‌های قبل/اخذ کامل ترم جاری معاف است؛ قواعد پیش‌نیاز/تداخل/ظرفیت همچنان اعمال می‌شود. */
  graduating: boolean;
  remainingUnitsToGraduate: number;
  occupied: { offeringId: number; courseId: number; code: string; title: string }[];
  openRequestCourseIds: Set<number>;
  registeredCourseIds: Set<number>;
  cartCourseIds: Set<number>;
  prereqCtx: PrereqContext;
  scope: StudentCurriculumScope;
  schedMap: Map<number, SimpleSched>;
};

const OPEN_STATUSES = ['PENDING_MANAGER', 'ESCALATED_EXPERT'];
const REGISTERED_STATUSES = ['REGISTERED', 'PENDING_COUNCIL', 'FINALIZED', 'WAITLISTED'];

function timeOverlap(s1: string, e1: string, s2: string, e2: string): boolean {
  return s1.slice(0, 5) < e2.slice(0, 5) && s2.slice(0, 5) < e1.slice(0, 5);
}

/** آیا این درس در انتخاب واحد اصلاً قابل اخذ نیست؟ (پایان‌نامه کارشناسی و دروس ویژه) */
function isBlockedCourse(degreeLevelId: number | null, code: string, title: string): boolean {
  if (degreeLevelId === 1 && (code.startsWith('21') || title.includes('پایان‌نامه'))) return true;
  if (title.includes('معرفی به استاد') || title.includes('مطالعه فردی')) return true;
  return false;
}

/** خواندن زمان‌بندی کلاس/امتحان چند ارائه به شکل خام (بدون تبدیل تاریخ) */
export async function loadSchedulesForOfferings(ids: number[]): Promise<Map<number, SimpleSched>> {
  const map = new Map<number, SimpleSched>();
  if (ids.length === 0) return map;
  const rows = await db.select().from(schedules).where(inArray(schedules.offeringId, ids));
  for (const s of rows) {
    if (!map.has(s.offeringId)) map.set(s.offeringId, { classes: [] });
    const entry = map.get(s.offeringId)!;
    if (s.scheduleType === 'CLASS' && s.dayOfWeek != null) {
      entry.classes.push({ dayOfWeek: s.dayOfWeek, startTime: String(s.startTime), endTime: String(s.endTime) });
    } else if (s.scheduleType === 'EXAM' && s.examDate) {
      entry.exam = { examDate: String(s.examDate), startTime: String(s.startTime), endTime: String(s.endTime) };
    }
  }
  return map;
}

/** تداخل کلاسی/امتحانی بین دو زمان‌بندی */
export function findSchedConflicts(a: SimpleSched | undefined, b: SimpleSched | undefined): { class: boolean; exam: boolean } {
  if (!a || !b) return { class: false, exam: false };
  let classConflict = false;
  for (const c1 of a.classes) {
    for (const c2 of b.classes) {
      if (c1.dayOfWeek === c2.dayOfWeek && timeOverlap(c1.startTime, c1.endTime, c2.startTime, c2.endTime)) {
        classConflict = true;
        break;
      }
    }
    if (classConflict) break;
  }
  let examConflict = false;
  if (a.exam && b.exam && a.exam.examDate === b.exam.examDate) {
    examConflict = timeOverlap(a.exam.startTime, a.exam.endTime, b.exam.startTime, b.exam.endTime);
  }
  return { class: classConflict, exam: examConflict };
}

/**
 * بارگذاری کامل وضعیت دانشجو برای ارزیابی «اخذ از ترم بالاتر».
 * هم صفحهٔ انتخاب واحد (برای نمایش خلاصهٔ شرایط) و هم اکشن سرور (برای
 * اعتبارسنجی نهایی پیش از ثبت درخواست) از همین یک منبع استفاده می‌کنند.
 */
export async function loadHigherTermState(studentId: number, termId: number): Promise<HigherTermState> {
  const [stu] = await db
    .select({
      id: students.id,
      universityId: students.universityId,
      majorId: students.majorId,
      degreeLevelId: students.degreeLevelId,
      entryYear: students.entryYear,
      entryTerm: students.entryTerm,
      status: students.status,
    })
    .from(students)
    .where(eq(students.id, studentId))
    .limit(1);
  if (!stu) throw new Error('دانشجو یافت نشد');

  const [term] = await db.select().from(academic_terms).where(eq(academic_terms.id, termId)).limit(1);
  const scope = await resolveStudentCurriculumScope(studentId);
  const prereqCtx = await buildPrereqContext(studentId);

  const minGpa = await getNumber('ENROLL_HIGHER_TERM_MIN_GPA', 16).catch(() => 16);
  const gpaInfo = await calculateOfficialGPA(studentId).catch(() => ({ gpa: 0, totalUnits: 0 }));
  const gpa = gpaInfo.totalUnits > 0 ? gpaInfo.gpa : null;

  const terms = await listTermsForUniversity(stu.universityId, { limit: null }).catch(() => []);
  const currentOrdinal = term
    ? termOrdinalForEntry({
        entryYear: stu.entryYear,
        entryTerm: stu.entryTerm,
        terms,
        targetTermCode: term.termCode,
      })
    : null;

  // دروس چارت (کد/عنوان/واحد) برای سنجش ترم‌های قبل و ترم جاری
  const chartCourseRows = scope.courseIds.size > 0
    ? await db
        .select({ id: courses.id, code: courses.code, title: courses.title, units: courses.units })
        .from(courses)
        .where(inArray(courses.id, [...scope.courseIds]))
    : [];

  // ارائه‌های فعالِ همین ترم و قابل‌دیدنِ دانشجو (برای تشخیص دروسِ قابل اخذِ ترم جاری)
  const termOfferings = term
    ? await db
        .select({
          id: course_offerings.id,
          courseId: course_offerings.courseId,
          code: courses.code,
          title: courses.title,
          targetDegreeLevelId: course_offerings.targetDegreeLevelId,
          targetMajorId: course_offerings.targetMajorId,
          entryYearStart: course_offerings.entryYearStart,
          entryYearEnd: course_offerings.entryYearEnd,
          entryTermStart: course_offerings.entryTermStart,
          entryTermEnd: course_offerings.entryTermEnd,
        })
        .from(course_offerings)
        .innerJoin(courses, eq(courses.id, course_offerings.courseId))
        .where(and(
          eq(course_offerings.termId, termId),
          eq(course_offerings.isActive, 1),
          stu.universityId == null ? undefined : eq(course_offerings.universityId, stu.universityId),
        ))
    : [];
  const studentScope = {
    degreeLevelId: stu.degreeLevelId,
    majorId: stu.majorId ?? null,
    entryYear: stu.entryYear,
    entryTerm: stu.entryTerm,
  };
  const visibleTermOfferings = termOfferings.filter(o => offeringVisible(o, studentScope));

  // ثبت‌شده‌ها، سبد و درخواست‌های بازِ همین ترم
  const regRows = await db
    .select({
      offeringId: enrollments.offeringId,
      courseId: course_offerings.courseId,
      code: courses.code,
      title: courses.title,
      units: courses.units,
    })
    .from(enrollments)
    .innerJoin(course_offerings, eq(course_offerings.id, enrollments.offeringId))
    .innerJoin(courses, eq(courses.id, course_offerings.courseId))
    .where(and(
      eq(enrollments.studentId, studentId),
      eq(course_offerings.termId, termId),
      inArray(enrollments.status, REGISTERED_STATUSES),
    ));

  const cartRows = await db
    .select({
      offeringId: cart_items.offeringId,
      courseId: course_offerings.courseId,
      code: courses.code,
      title: courses.title,
      units: courses.units,
    })
    .from(cart_items)
    .innerJoin(course_offerings, eq(course_offerings.id, cart_items.offeringId))
    .innerJoin(courses, eq(courses.id, course_offerings.courseId))
    .where(and(eq(cart_items.studentId, studentId), eq(course_offerings.termId, termId)));

  const openReqRows = await db
    .select({
      offeringId: enroll_bypass_requests.offeringId,
      courseId: course_offerings.courseId,
      code: courses.code,
      title: courses.title,
      units: courses.units,
    })
    .from(enroll_bypass_requests)
    .innerJoin(course_offerings, eq(course_offerings.id, enroll_bypass_requests.offeringId))
    .innerJoin(courses, eq(courses.id, course_offerings.courseId))
    .where(and(
      eq(enroll_bypass_requests.studentId, studentId),
      eq(enroll_bypass_requests.termId, termId),
      inArray(enroll_bypass_requests.status, OPEN_STATUSES),
    ));

  const registeredCourseIds = new Set(regRows.map(r => r.courseId));
  const cartCourseIds = new Set(cartRows.map(r => r.courseId));
  const openRequestCourseIds = new Set(openReqRows.map(r => r.courseId));

  const occupiedMap = new Map<number, { offeringId: number; courseId: number; code: string; title: string }>();
  for (const r of [...regRows, ...cartRows, ...openReqRows]) {
    occupiedMap.set(r.offeringId, { offeringId: r.offeringId, courseId: r.courseId, code: r.code, title: r.title });
  }
  const occupied = [...occupiedMap.values()];
  const schedMap = await loadSchedulesForOfferings(occupied.map(o => o.offeringId));

  const registeredUnits = regRows.reduce((s, r) => s + Number(r.units || 0), 0);
  const cartUnits = cartRows.reduce((s, r) => s + Number(r.units || 0), 0);
  const pendingUnits = openReqRows.reduce((s, r) => s + Number(r.units || 0), 0);
  const usedUnits = registeredUnits + cartUnits + pendingUnits;

  let capUnits = 20;
  let graduating = false;
  let remainingUnitsToGraduate = 0;
  try {
    const reg = await evaluateStudentRegulationStatus(studentId, termId);
    const cap = Number(reg?.effectiveMaxUnits);
    if (Number.isFinite(cap) && cap > 0) capUnits = cap;
    // 🎓 تعریف دانشجوی ترم آخر همان موتور آیین‌نامه است: باقیماندهٔ واحد تا فراغت
    // کمتر یا مساوی سقفِ «ترم فارغ‌التحصیلی» آیین‌نامه (کارشناسی معمولاً ۲۴ واحد؛ تابستان ۸).
    graduating = !!reg?.isGraduating;
    remainingUnitsToGraduate = round2(Math.max(0, Number(reg?.totalRequiredUnits ?? 0) - Number(reg?.passedUnits ?? 0)));
  } catch {
    /* موتور آیین‌نامه در دسترس نبود → سقف پیش‌فرض */
  }
  const remainingUnits = Math.max(0, capUnits - usedUnits);

  // ── سنجش دروس ترم‌های قبل و ترم جاری بر اساس چارت ترم‌بندی‌شده ──
  const previousRemaining: HigherTermState['previousRemaining'] = [];
  const ownTermMissing: HigherTermState['ownTermMissing'] = [];
  const satisfiedCourseIds = new Set<number>([...registeredCourseIds, ...cartCourseIds, ...openRequestCourseIds]);
  if (scope.resolved && scope.planningMode === 'TERM_MAPPED' && currentOrdinal != null) {
    // درس‌های ترم جاری که واقعاً در همین ترم ارائه شده و قابل اخذند
    const ownTermOffered = new Set<number>();
    for (const o of visibleTermOfferings) {
      if (isBlockedCourse(stu.degreeLevelId, o.code, o.title)) continue;
      const rec = scope.recommendedByCourse.get(o.courseId);
      if (rec != null && rec === currentOrdinal) ownTermOffered.add(o.courseId);
    }
    for (const c of chartCourseRows) {
      const rec = scope.recommendedByCourse.get(c.id);
      if (rec == null) continue;
      const passed = prereqCtx.passed.has(c.code);
      if (rec < currentOrdinal) {
        if (!passed && !satisfiedCourseIds.has(c.id)) {
          previousRemaining.push({ code: c.code, title: c.title, semester: rec });
        }
      } else if (rec === currentOrdinal) {
        if (passed) continue;
        if (!satisfiedCourseIds.has(c.id) && ownTermOffered.has(c.id)) {
          ownTermMissing.push({ code: c.code, title: c.title });
        }
      }
    }
  }

  const reasons: string[] = [];
  if (stu.status !== 'ACTIVE') {
    reasons.push('وضعیت پروندهٔ دانشجویی شما فعال نیست؛ امکان درخواست اخذ از ترم بالاتر وجود ندارد.');
  }
  if (!scope.resolved) {
    reasons.push('چارت تحصیلی مصوب برای شما قابل اعمال نیست؛ ابتدا به مدیر گروه مراجعه کنید.');
  } else if (scope.planningMode !== 'TERM_MAPPED') {
    reasons.push('چارت تحصیلی شما ترم‌بندی‌شده نیست؛ در این حالت دروس ترم بالاتر معنا ندارد.');
  }
  if (term && currentOrdinal == null) {
    reasons.push('شمارهٔ ترم تحصیلی شما قابل تعیین نیست.');
  }
  // 🎓 استثنای دانشجوی ترم آخر: شرایط معدل، گذراندن کامل ترم‌های قبل و اخذ کامل
  // ترم جاری برای دانشجوی ترم آخر اعمال نمی‌شود؛ فقط قواعد همان درس
  // (پیش‌نیاز، تداخل کلاسی/امتحانی، ظرفیت و سقف واحد) بررسی می‌شود.
  if (graduating) {
    // بدون شرط اضافه — شرایط کلی برای ترم آخر معاف است
  } else {
    if (previousRemaining.length > 0) {
      const names = previousRemaining.slice(0, 4).map(c => `«${c.title}»`).join('، ');
      reasons.push(
        `هنوز ${previousRemaining.length} درس از ترم‌های قبل را نگذرانده‌اید (${names}${previousRemaining.length > 4 ? ' و …' : ''})؛ ابتدا باید دروس ترم‌های قبل را بگذرانید.`,
      );
    }
    if (gpa == null) {
      reasons.push(`معدل کل شما هنوز محاسبه نشده است؛ حداقل معدل لازم برای این درخواست ${minGpa} است.`);
    } else if (gpa < minGpa) {
      reasons.push(`معدل کل شما (${gpa}) کمتر از حداقل معدل لازم (${minGpa}) برای اخذ درس از ترم بالاتر است.`);
    }
    if (ownTermMissing.length > 0) {
      const names = ownTermMissing.slice(0, 4).map(c => `«${c.title}»`).join('، ');
      reasons.push(
        `هنوز همهٔ دروس ترم جاری خود را اخذ نکرده‌اید: ${ownTermMissing.length} درس (${names}${ownTermMissing.length > 4 ? ' و …' : ''}) در سبد یا ثبت‌نام شما نیست.`,
      );
    }
  }

  return {
    eligible: reasons.length === 0,
    reasons,
    gpa,
    minGpa,
    currentOrdinal,
    chartResolved: scope.resolved,
    planningMode: scope.planningMode,
    previousRemaining,
    ownTermMissing,
    registeredUnits,
    cartUnits,
    pendingUnits,
    usedUnits,
    capUnits,
    remainingUnits,
    graduating,
    remainingUnitsToGraduate,
    occupied,
    openRequestCourseIds,
    registeredCourseIds,
    cartCourseIds,
    prereqCtx,
    scope,
    schedMap,
  };
}

export type HigherTermCheckTarget = {
  id: number;
  courseId: number;
  code: string;
  title: string;
  units: number;
  capacity: number;
  enrolled: number;
};

export type HigherTermCheckResult = {
  ok: boolean;
  reasons: string[];
  prereqMet: boolean;
  classConflict: string | null;
  examConflict: string | null;
  capacityFull: boolean;
  alreadyRequested: boolean;
};

const DAY_FA = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنج‌شنبه', 'جمعه'];

/**
 * بررسی قواعد یک ارائهٔ مشخصِ ترم بالاتر در برابر وضعیت دانشجو.
 * @param targetSched زمان‌بندی خامِ همان ارائه (کلاس/امتحان)
 */
export function checkHigherTermOffering(
  state: HigherTermState,
  target: HigherTermCheckTarget,
  targetSched: SimpleSched | undefined,
): HigherTermCheckResult {
  const local: string[] = [];
  const { scope, prereqCtx, currentOrdinal } = state;

  // ۱) عضویت در چارت و ترم پیشنهادیِ بالاتر
  const rec = scope.recommendedByCourse.get(target.courseId);
  if (!scope.resolved) {
    local.push('چارت تحصیلی مصوب برای شما قابل اعمال نیست.');
  } else if (scope.planningMode !== 'TERM_MAPPED') {
    local.push('چارت تحصیلی شما ترم‌بندی‌شده نیست.');
  } else if (rec == null) {
    local.push('این درس در چارت شما ترم پیشنهادی ندارد و «ترم بالاتر» محسوب نمی‌شود.');
  } else if (currentOrdinal != null && rec <= currentOrdinal) {
    local.push('این درس متعلق به ترم بالاتر از ترم جاری شما نیست.');
  }
  if (scope.grantedCourseIds.has(target.courseId)) {
    local.push('این درس قبلاً توسط مدیر گروه به شما تخصیص داده شده است؛ از فهرست اصلی دروس قابل انتخاب است.');
  }

  // ۲) قبلاً پاس/ثبت/درخواست نشده باشد
  const passed = prereqCtx.passed.has(target.code);
  if (passed) local.push('این درس را قبلاً گذرانده‌اید.');
  const alreadyRequested = state.openRequestCourseIds.has(target.courseId);
  if (state.registeredCourseIds.has(target.courseId)) {
    local.push('این درس را در همین ترم ثبت‌نام کرده‌اید.');
  } else if (state.cartCourseIds.has(target.courseId)) {
    local.push('این درس هم‌اکنون در سبد انتخاب واحد شماست.');
  } else if (alreadyRequested) {
    local.push('برای این درس یک درخواست باز دارید.');
  }

  // ۳) پیش‌نیازها
  const node = prereqCtx.ruleByCourse.get(target.courseId);
  const prereqEval = node ? evaluateLogicTree(node, prereqCtx.passed, prereqCtx) : { ok: true, missing: [] as string[] };
  const prereqMet = prereqEval.ok;
  if (!prereqMet) {
    const missing = prereqEval.missing.map(code => `«${prereqCtx.titles.get(code) ?? code}»`).join('، ');
    local.push(`پیش‌نیازهای این درس را نگذرانده‌اید${missing ? `: ${missing}` : ''}.`);
  }

  // ۴) ظرفیت
  const capacityFull = target.capacity > 0 && target.enrolled >= target.capacity;
  if (capacityFull) local.push('ظرفیت این گروه تکمیل است؛ برای اخذ از ترم بالاتر باید صندلی خالی وجود داشته باشد.');

  // ۵) تداخل کلاسی و تداخل امتحانی با ثبت‌شده‌ها/سبد/درخواست‌های باز
  let classConflict: string | null = null;
  let examConflict: string | null = null;
  if (targetSched) {
    for (const occ of state.occupied) {
      if (occ.courseId === target.courseId) continue; // گروه‌های هم‌درس
      const occSched = state.schedMap.get(occ.offeringId);
      if (!occSched) continue;
      const conf = findSchedConflicts(targetSched, occSched);
      if (conf.class && !classConflict) {
        const first = targetSched.classes.find(tc =>
          occSched.classes.some(oc => oc.dayOfWeek === tc.dayOfWeek && timeOverlap(tc.startTime, tc.endTime, oc.startTime, oc.endTime)),
        );
        const dayName = first ? DAY_FA[first.dayOfWeek] ?? `روز ${first.dayOfWeek}` : '';
        const time = first ? `${first.startTime.slice(0, 5)} تا ${first.endTime.slice(0, 5)}` : '';
        classConflict = `تداخل کلاسی با «${occ.title}»${dayName ? ` (${dayName} ساعت ${time})` : ''}`;
      }
      if (conf.exam && !examConflict) {
        examConflict = `تداخل امتحانی با «${occ.title}» در تاریخ ${targetSched.exam?.examDate ?? ''}`;
      }
    }
    if (classConflict) local.push(`${classConflict} — امکان اخذ هم‌زمان این دو درس وجود ندارد.`);
    if (examConflict) local.push(`${examConflict} — امکان اخذ هم‌زمان این دو درس وجود ندارد.`);
  }

  // ۶) سقف واحد مجاز ترم
  if (state.usedUnits + target.units > state.capUnits) {
    local.push(
      `سقف واحد مجاز این ترم ${state.capUnits} واحد است؛ با احتساب دروس ثبت‌شده، سبد و درخواست‌های باز شما ${state.usedUnits} واحد استفاده شده و ${state.remainingUnits} واحد جا دارد؛ این درس ${target.units} واحد است.`,
    );
  }

  const reasons = [...state.reasons, ...local];
  return {
    ok: state.eligible && local.length === 0,
    reasons: [...new Set(reasons)],
    prereqMet,
    classConflict,
    examConflict,
    capacityFull,
    alreadyRequested,
  };
}
