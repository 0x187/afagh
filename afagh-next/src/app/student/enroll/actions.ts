'use server';

// انتخاب واحد از راه صف Redis — سند §۱۰۱۶: «ثبت نهایی» بلافاصله پاسخ می‌گیرد
// («درخواست شما در صف پردازش قرار گرفت») و کارگر صف نتیجه را در PostgreSQL می‌نویسد.
import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  academic_terms,
  cart_items,
  classrooms,
  course_offerings,
  courses,
  degree_level_configs,
  enroll_bypass_requests,
  enrollments,
  majors,
  notifications,
  process_definitions,
  process_steps,
  schedules,
  staff,
  student_requests,
  students,
  users,
} from '@/db/schema';
import { getStudentByUser, requireRole } from '@/lib/auth';
import { assertServerActionOrigin } from '@/lib/security';
import { offeringVisible } from '@/lib/offering-targeting';
import { resolveStudentCurriculumScope, scopeOfferingsByCurriculum } from '@/lib/enroll-curriculum-scope';
import { getBool } from '@/lib/settings';
import { enqueueSubmit, ensureWorker, rateLimitSubmit, redisAvailable } from '@/lib/waitingRoom';
import { processQueuedSubmit, type SubmitResult } from '@/lib/enroll-engine';
import { buildPrereqContext, evaluateLogicTree } from '@/lib/enroll-engine';
import { evaluateStudentRegulationStatus } from '@/lib/regulations-engine';
import { listTermsForUniversity, termOrdinalForEntry } from '@/lib/term-scope';
import { createBypassRequest, cancelBypassRequest } from '@/lib/bypass-requests';
import { loadHigherTermState, checkHigherTermOffering, loadSchedulesForOfferings } from '@/lib/higher-term';
import { assertEnrollmentWrite } from '@/lib/enrollment-window';
import { assertWindowOpen } from '@/lib/term-windows';
import { assertFinancialClearance } from '@/lib/enrollment-financial-gate';
import { appendAudit } from '@/lib/audit';
import { toShamsi } from '@/lib/shamsi';

/**
 * زمینهٔ انتخاب واحد.
 *
 * 🔒 ترم جاری و ارائه‌ها فقط از **دانشگاه خودِ دانشجو** خوانده می‌شوند. پیش از این،
 * ترم با `WHERE isCurrent = 1` بدون فیلتر دانشگاه انتخاب می‌شد و ارائه هم با
 * `WHERE id = ?` خوانده می‌شد؛ یعنی دانشجوی دانشگاه الف می‌توانست با یک
 * `offeringId` متعلق به دانشگاه ب سبدش بسازد و ثبت نهایی کند.
 */
async function ctx() {
  const user = await requireRole(['STUDENT']);
  const me = await getStudentByUser(user.id);
  if (!me) throw new Error('پروندهٔ دانشجویی شما پیدا نشد. لطفاً دوباره وارد شوید یا با آموزش تماس بگیرید.');
  const myUni = me.universityId ?? null;
  // بدون دانشگاه = نامشخص؛ deny (fail-closed) — نه «همهٔ دانشگاه‌ها»
  const uniCond = myUni == null ? sql`1 = 0` : eq(academic_terms.universityId, myUni);
  const [term] = await db.select().from(academic_terms)
    .where(and(eq(academic_terms.isCurrent, 1), uniCond)).limit(1);
  return { user, me, term, myUni };
}

/** ارائه باید در همان دانشگاهِ دانشجو و همان ترم جاری باشد — وگرنه رد شود */
async function offeringInMyScope(meUni: number | null, termId: number, offeringId: number) {
  if (meUni == null) return null;
  const [o] = await db.select({
    id: course_offerings.id, courseId: course_offerings.courseId,
    universityId: course_offerings.universityId,
    targetDegreeLevelId: course_offerings.targetDegreeLevelId,
    targetMajorId: course_offerings.targetMajorId,
    entryYearStart: course_offerings.entryYearStart,
    entryYearEnd: course_offerings.entryYearEnd,
    entryTermStart: course_offerings.entryTermStart,
    entryTermEnd: course_offerings.entryTermEnd,
  }).from(course_offerings).where(and(
    eq(course_offerings.id, offeringId),
    eq(course_offerings.termId, termId),
    eq(course_offerings.isActive, 1),
    eq(course_offerings.universityId, meUni),
  )).limit(1);
  return o ?? null;
}

function timeOverlap(s1: string, e1: string, s2: string, e2: string) {
  return s1.slice(0, 5) < e2.slice(0, 5) && s2.slice(0, 5) < e1.slice(0, 5);
}

// ────────────────────────────────────────────────────────────────────────────
// عکس فوری سبد — پاسخ عملیات‌های سبد
//
// چرا: پیش از این هر «افزودن/حذف از سبد» با `router.refresh()` کل صفحهٔ انتخاب
// واحد را از نو می‌ساخت (ده‌ها رفت‌وبرگشت سریالی دیتابیس و صدها کیلوبایت
// payload RSC) فقط برای تغییر یک ردیف سبد. اکنون همان اکشن، سبدِ تازه را
// می‌خواند و به کلاینت برمی‌گرداند؛ کلاینت فقط همین قطعهٔ کوچک را جایگزین
// می‌کند. هیچ قاعدهٔ کسب‌وکاری اینجا تکرار یا تغییر نکرده است: سقف واحد از
// همان موتور آیین‌نامه، و تداخل‌ها در کلاینت از روی همین ردیف‌ها محاسبه می‌شوند
// (منطق موجود `cartConflicts` در EnrollClient بدون تغییر بازاستفاده می‌شود).
// ────────────────────────────────────────────────────────────────────────────

const CART_DAY_NAMES = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنج‌شنبه', 'جمعه'];

export type CartScheduleRow = {
  dayOfWeek: number;
  dayName: string;
  startTime: string;
  endTime: string;
  room?: string;
};

export type CartExamRow = {
  examDate: string;
  startTime: string;
  endTime: string;
};

/** یک ردیف سبد با همان شکلی که کارت سبد در کلاینت می‌خواند. */
export type CartRow = {
  /** = offeringId (کلید یکتای ردیف سبد) */
  id: number;
  courseId: number;
  code: string;
  title: string;
  units: number;
  group: number;
  professor: string;
  classSchedules: CartScheduleRow[];
  examSchedule: CartExamRow | null;
};

export type CartSnapshot = {
  cart: CartRow[];
  totalUnits: number;
  effectiveMaxUnits: number;
};

/**
 * پاسخ مشترک عملیات‌های سبد: در موفقیت، سبدِ تازه؛ در خطا فقط پیام.
 * فیلد‌های `{ ok, error }` قبلی حفظ شده‌اند تا فراخوانی‌های موجود کامپایل شوند.
 */
export type CartActionResult = ({ ok: true } & CartSnapshot) | { ok: false; error: string };

/** سقف واحد مؤثر — همان موتور آیین‌نامه؛ در صورت خطا، پیش‌فرضِ هم‌خوان با کلاینت. */
async function effectiveMaxUnitsOf(studentId: number, termId: number | null, isSummer: boolean): Promise<number> {
  try {
    const reg = await evaluateStudentRegulationStatus(studentId, termId);
    const cap = Number(reg?.effectiveMaxUnits);
    if (Number.isFinite(cap) && cap > 0) return cap;
  } catch {
    /* موتور آیین‌نامه در دسترس نبود → سقف پیش‌فرض */
  }
  return isSummer ? 6 : 20;
}

/** خواندن سبدِ فعلی دانشجو از دیتابیس به شکل آمادهٔ نمایش در کلاینت. */
async function loadCartSnapshot(
  studentId: number,
  termId: number | null,
  isSummer: boolean,
): Promise<CartSnapshot> {
  const [cartRows, cap] = await Promise.all([
    db
      .select({ offeringId: cart_items.offeringId })
      .from(cart_items)
      .where(eq(cart_items.studentId, studentId))
      .orderBy(cart_items.createdAt),
    effectiveMaxUnitsOf(studentId, termId, isSummer),
  ]);

  const ids = cartRows.map(r => r.offeringId);
  if (ids.length === 0) return { cart: [], totalUnits: 0, effectiveMaxUnits: cap };

  const [offeringRows, schedRows] = await Promise.all([
    db
      .select({
        id: course_offerings.id,
        courseId: course_offerings.courseId,
        group: course_offerings.groupNumber,
        code: courses.code,
        title: courses.title,
        units: courses.units,
        professorFirstName: users.firstName,
        professorLastName: users.lastName,
      })
      .from(course_offerings)
      .innerJoin(courses, eq(courses.id, course_offerings.courseId))
      .leftJoin(staff, eq(staff.id, course_offerings.professorId))
      .leftJoin(users, eq(users.id, staff.userId))
      .where(inArray(course_offerings.id, ids)),
    db
      .select({
        offeringId: schedules.offeringId,
        scheduleType: schedules.scheduleType,
        dayOfWeek: schedules.dayOfWeek,
        examDate: schedules.examDate,
        startTime: schedules.startTime,
        endTime: schedules.endTime,
        roomName: classrooms.name,
      })
      .from(schedules)
      .leftJoin(classrooms, eq(classrooms.id, schedules.roomId))
      .where(inArray(schedules.offeringId, ids)),
  ]);

  const schedMap = new Map<
    number,
    { classes: CartScheduleRow[]; exam?: CartExamRow }
  >();
  for (const s of schedRows) {
    if (!schedMap.has(s.offeringId)) schedMap.set(s.offeringId, { classes: [] });
    const entry = schedMap.get(s.offeringId)!;
    if (s.scheduleType === 'CLASS' && s.dayOfWeek != null) {
      entry.classes.push({
        dayOfWeek: s.dayOfWeek,
        dayName: CART_DAY_NAMES[s.dayOfWeek] || `روز ${s.dayOfWeek}`,
        startTime: String(s.startTime).slice(0, 5),
        endTime: String(s.endTime).slice(0, 5),
        room: s.roomName || undefined,
      });
    } else if (s.scheduleType === 'EXAM' && s.examDate) {
      entry.exam = {
        examDate: toShamsi(String(s.examDate)),
        startTime: String(s.startTime).slice(0, 5),
        endTime: String(s.endTime).slice(0, 5),
      };
    }
  }

  const offMap = new Map(offeringRows.map(o => [o.id, o]));
  const cart: CartRow[] = [];
  for (const row of cartRows) {
    const o = offMap.get(row.offeringId);
    if (!o) continue;
    const s = schedMap.get(o.id);
    cart.push({
      id: o.id,
      courseId: o.courseId,
      code: o.code,
      title: o.title,
      units: Number(o.units),
      group: o.group,
      professor: `${o.professorFirstName || ''} ${o.professorLastName || ''}`.trim() || 'نامشخص',
      classSchedules: s?.classes ?? [],
      examSchedule: s?.exam ?? null,
    });
  }

  const totalUnits = cart.reduce((sum, c) => sum + c.units, 0);
  return { cart, totalUnits, effectiveMaxUnits: cap };
}

export async function addToCartAction(offeringId: number): Promise<CartActionResult> {
  const og = await assertServerActionOrigin();
  if (!og.ok) return { ok: false, error: og.error };
  const { user, me, term, myUni } = await ctx();
  if (!term) return { ok: false, error: 'ترم جاری فعال نیست' };

  // ⏳ گیت سروری پنجرهٔ انتخاب واحد — UI تنها مرجع نیست
  const gate = await assertEnrollmentWrite(term.id, 'ADD');
  if (!gate.ok) return { ok: false, error: gate.error };
  const tw = await assertWindowOpen({ universityId: myUni, termId: term.id, kind: 'ENROLL', audience: 'STUDENT' });
  if (!tw.ok) return { ok: false, error: tw.error };

  // 🔒 ارائه باید متعلق به دانشگاه و ترمِ خودِ دانشجو باشد
  const targetOff = await offeringInMyScope(myUni, term.id, offeringId);
  if (!targetOff) return { ok: false, error: 'این ارائه برای دانشگاه/نیمسال شما در دسترس نیست' };

  // 🎯 هدف‌گیری (G1): ارائهٔ اختصاصیِ مقطع/رشته/ورودیِ دیگر قابل انتخاب نیست
  if (!offeringVisible(
    { targetDegreeLevelId: targetOff.targetDegreeLevelId, targetMajorId: targetOff.targetMajorId, entryYearStart: targetOff.entryYearStart, entryYearEnd: targetOff.entryYearEnd, entryTermStart: targetOff.entryTermStart, entryTermEnd: targetOff.entryTermEnd },
    { degreeLevelId: me.degreeLevelId, majorId: me.majorId ?? null, entryYear: me.entryYear, entryTerm: me.entryTerm },
  )) {
    return { ok: false, error: 'این ارائه به مقطع/رشته/سال ورودی شما اختصاص ندارد.' };
  }

  // 🗺️ قرارداد چارت: خارج از چارت بلوکه می‌شود (حتی در حالت COURSE_LIST).
  const requireChart = await getBool('ENROLL_REQUIRE_CURRICULUM_CHART').catch(() => true);
  const curriculumScope = await resolveStudentCurriculumScope(me.id);
  if (requireChart || curriculumScope.resolved) {
    const uniTerms = await listTermsForUniversity(myUni).catch(() => [] as any[]);
    const studentTermOrdinal = termOrdinalForEntry({
      entryYear: me.entryYear, entryTerm: me.entryTerm, targetTermCode: term.termCode ?? null, terms: uniTerms as any,
    });
    const prevEnr = await db.select({
      courseId: course_offerings.courseId, grade: enrollments.gradeValue, status: enrollments.status,
      gradingType: courses.gradingType, affectsGpa: courses.affectsGpa, minPassedMark: courses.minPassedMark,
    }).from(enrollments)
      .innerJoin(course_offerings, eq(course_offerings.id, enrollments.offeringId))
      .innerJoin(courses, eq(courses.id, course_offerings.courseId))
      .where(eq(enrollments.studentId, me.id));
    const passed = new Set<number>(); const inProgress = new Set<number>(); const failed = new Set<number>();
    for (const r of prevEnr) {
      const isDesc = r.gradingType === 'DESCRIPTIVE' || r.affectsGpa === 0;
      const minMark = Number(r.minPassedMark ?? 10);
      const grade = r.grade != null ? Number(r.grade) : null;
      const isPassed = r.status === 'EQUIV_PASSED' || (grade != null && (isDesc ? grade !== 0 : grade >= minMark));
      if (isPassed) { passed.add(r.courseId); continue; }
      if (r.status === 'DROPPED') continue;
      if (grade == null && ['REGISTERED', 'FINALIZED', 'WAITLISTED', 'PENDING_COUNCIL'].includes(r.status)) { inProgress.add(r.courseId); continue; }
      failed.add(r.courseId);
    }
    const retakeCourseIds = new Set<number>([...failed].filter(c => !passed.has(c) && !inProgress.has(c)));
    const scoped = scopeOfferingsByCurriculum([{ courseId: targetOff.courseId }], curriculumScope, studentTermOrdinal, retakeCourseIds, requireChart);
    if (scoped.length === 0) {
      return {
        ok: false,
        error: curriculumScope.resolved
          ? 'این درس در قرارداد/چارت تحصیلی مجاز شما نیست (خارج از چارت یا ترم غیرمجاز).'
          : 'برای شما چارت تحصیلی مصوب قابل اعمالی پیدا نشد؛ انتخاب واحد نیازمند تعیین چارت است.',
      };
    }
  }

  {
    // یافتن و حذف سایر گروه‌های همین درس از سبد دانشجو (جایگزینی گروه جدید)
    const otherGroupOfferings = await db
      .select({ id: course_offerings.id })
      .from(course_offerings)
      .where(and(eq(course_offerings.termId, term.id), eq(course_offerings.courseId, targetOff.courseId)));

    const otherIds = otherGroupOfferings.map(o => o.id);
    if (otherIds.length > 0) {
      await db.transaction(tx =>
        tx.delete(cart_items).where(and(eq(cart_items.studentId, me.id), inArray(cart_items.offeringId, otherIds)))
      );
    }
  }

  // درج ارائه جدید در سبد تحت RLS (§۲۱۷۰) با تمدید مهلت
  await db.transaction(tx =>
    tx
      .insert(cart_items)
      .values({ studentId: me.id, offeringId, createdAt: new Date(), universityId: me.universityId })
      .onConflictDoUpdate({
        target: [cart_items.studentId, cart_items.offeringId],
        set: { createdAt: new Date() },
      })
  );

  // سبدِ تازه (بدون refresh کل صفحه) — جایگزینی گروه هم همان‌جا اعمال شده است
  return { ok: true, ...(await loadCartSnapshot(me.id, term.id, term.isSummer === 1)) };
}

export async function removeFromCartAction(offeringId: number): Promise<CartActionResult> {
  const og = await assertServerActionOrigin();
  if (!og.ok) return { ok: false, error: og.error };
  const { me, term } = await ctx();
  await db.transaction(tx =>
    tx.delete(cart_items).where(and(eq(cart_items.studentId, me.id), eq(cart_items.offeringId, offeringId)))
  );
  return { ok: true, ...(await loadCartSnapshot(me.id, term?.id ?? null, term?.isSummer === 1)) };
}

/** خالی کردن کامل سبد انتخاب واحد (حذف همه) */
export async function clearCartAction(): Promise<CartActionResult> {
  const og = await assertServerActionOrigin();
  if (!og.ok) return { ok: false, error: og.error };
  const { me, term } = await ctx();
  await db.transaction(tx =>
    tx.delete(cart_items).where(eq(cart_items.studentId, me.id))
  );
  return { ok: true, ...(await loadCartSnapshot(me.id, term?.id ?? null, term?.isSummer === 1)) };
}

/** چیدمان هوشمند و خودکار دروس ترم بر اساس چارت، ظرفیت و کنترل عدم تداخل زمانی و امتحانی */
export async function autoFillCartFromChartAction(): Promise<{
  ok: boolean;
  count: number;
  units: number;
  message: string;
  conflictsResolved?: number;
}> {
  const og = await assertServerActionOrigin();
  if (!og.ok) return { ok: false, count: 0, units: 0, message: og.error };
  const { user, me, term, myUni } = await ctx();
  if (!term) return { ok: false, count: 0, units: 0, message: 'ترم جاری فعال نیست.' };
  if (myUni == null) return { ok: false, count: 0, units: 0, message: 'دانشگاه شما مشخص نیست.' };

  // ⏳ گیت سروری پنجرهٔ انتخاب واحد — چیدمان خودکار هم نوشتن در سبد است
  const gate = await assertEnrollmentWrite(term.id, 'ADD');
  if (!gate.ok) return { ok: false, count: 0, units: 0, message: gate.error };

  // ── سقف واحد از موتور آیین‌نامه (شامل ممتازی و واحد‌های جبرانی) ──
  // پیش از این عدد ۲۰ سخت‌کد بود؛ دانشجوی ارشد/ممتاز/جبرانی چیدمان نادرست می‌گرفت.
  let maxUnitsLimit = 20;
  let minAllowedUnits = 0;
  try {
    const reg = await evaluateStudentRegulationStatus(me.id, term.id);
    maxUnitsLimit = reg.effectiveMaxUnits;
    minAllowedUnits = reg.minAllowedUnits;
  } catch {
    /* موتور آیین‌نامه در دسترس نبود → سقف پیش‌فرض */
  }

  // ── وضعیت پیش‌نیاز و دروس پاس‌شده (با احتساب کدهای هم‌ارز) ──
  const prereqCtx = await buildPrereqContext(me.id);
  const passesPrereqs = (courseId: number): boolean => {
    const rule = prereqCtx.ruleByCourse.get(courseId);
    if (!rule) return true;
    return evaluateLogicTree(rule, prereqCtx.passed, prereqCtx).ok;
  };

  // ── همهٔ سوابق تحصیلی: پاس‌شده / در حال گذران / مردود (برای تکرار) ──
  const allEnr = await db
    .select({
      courseId: course_offerings.courseId,
      code: courses.code,
      units: courses.units,
      grade: enrollments.gradeValue,
      status: enrollments.status,
      gradingType: courses.gradingType,
      affectsGpa: courses.affectsGpa,
      minPassedMark: courses.minPassedMark,
      offeringId: enrollments.offeringId,
      termId: course_offerings.termId,
    })
    .from(enrollments)
    .innerJoin(course_offerings, eq(course_offerings.id, enrollments.offeringId))
    .innerJoin(courses, eq(courses.id, course_offerings.courseId))
    .where(eq(enrollments.studentId, me.id));

  const passedCourseIdsAll = new Set<number>();
  const inProgressCourseIds = new Set<number>();
  const failedCourseIds = new Set<number>();
  for (const r of allEnr) {
    const isDesc = r.gradingType === 'DESCRIPTIVE' || r.affectsGpa === 0;
    const minMark = Number(r.minPassedMark ?? 10);
    const grade = r.grade != null ? Number(r.grade) : null;
    const isPassed = r.status === 'EQUIV_PASSED' || (grade != null && (isDesc ? grade !== 0 : grade >= minMark));
    if (isPassed) { passedCourseIdsAll.add(r.courseId); continue; }
    if (r.status === 'DROPPED') continue;
    if (grade == null && ['REGISTERED', 'FINALIZED', 'WAITLISTED', 'PENDING_COUNCIL'].includes(r.status)) {
      inProgressCourseIds.add(r.courseId);
      continue;
    }
    failedCourseIds.add(r.courseId);
  }
  const retakeCourseIds = new Set<number>(
    [...failedCourseIds].filter(c => !passedCourseIdsAll.has(c) && !inProgressCourseIds.has(c)),
  );

  // ── دروس ثبت‌شدهٔ همین ترم و درخواست‌های باز (نباید دوباره پیشنهاد شوند و در سقف/تداخل حساب می‌شوند) ──
  const registeredRows = allEnr.filter(
    r => r.termId === term.id && ['REGISTERED', 'PENDING_COUNCIL', 'FINALIZED', 'WAITLISTED'].includes(r.status),
  );
  const registeredCourseIds = new Set(registeredRows.map(r => r.courseId));
  const openReqRows = await db
    .select({
      offeringId: enroll_bypass_requests.offeringId,
      courseId: course_offerings.courseId,
      units: courses.units,
    })
    .from(enroll_bypass_requests)
    .innerJoin(course_offerings, eq(course_offerings.id, enroll_bypass_requests.offeringId))
    .innerJoin(courses, eq(courses.id, course_offerings.courseId))
    .where(and(
      eq(enroll_bypass_requests.studentId, me.id),
      eq(enroll_bypass_requests.termId, term.id),
      inArray(enroll_bypass_requests.status, ['PENDING_MANAGER', 'ESCALATED_EXPERT']),
    ));
  const openReqCourseIds = new Set(openReqRows.map(r => r.courseId));
  const baseUnits =
    registeredRows.reduce((sum, r) => sum + Number(r.units || 0), 0) +
    openReqRows.reduce((sum, r) => sum + Number(r.units || 0), 0);
  const baseOfferingIds = [
    ...new Set([...registeredRows.map(r => r.offeringId), ...openReqRows.map(r => r.offeringId)]),
  ];

  // ── قرارداد چارت: دقیقاً همان کاتالوگِ دانشجو (ترم جاری + ترم‌های پایین‌تر + تکرار + تخصیص مدیر گروه) ──
  const curriculumScope = await resolveStudentCurriculumScope(me.id);
  const requireChart = await getBool('ENROLL_REQUIRE_CURRICULUM_CHART').catch(() => true);
  const ordinalTerms = await listTermsForUniversity(me.universityId, { limit: null }).catch(() => []);
  const currentTermOrdinal = term
    ? termOrdinalForEntry({
        entryYear: me.entryYear,
        entryTerm: me.entryTerm,
        terms: ordinalTerms,
        targetTermCode: term.termCode,
      })
    : null;
  const chartResolved = curriculumScope.resolved;

  // ۱. پاک‌سازی سبد قبلی جهت چیدمان تازه و بدون تداخل
  await db.transaction(tx =>
    tx.delete(cart_items).where(eq(cart_items.studentId, me.id))
  );

  // ۲. دریافت تمام ارائه‌های فعال ترم جاری — فقط دانشگاه خودِ دانشجو
  const offerings = await db
    .select({
      id: course_offerings.id,
      courseId: course_offerings.courseId,
      code: courses.code,
      title: courses.title,
      units: courses.units,
      groupNumber: course_offerings.groupNumber,
      capacity: course_offerings.capacity,
      enrolledCount: course_offerings.enrolledCount,
      targetDegreeLevelId: course_offerings.targetDegreeLevelId,
      targetMajorId: course_offerings.targetMajorId,
      entryYearStart: course_offerings.entryYearStart,
      entryYearEnd: course_offerings.entryYearEnd,
    })
    .from(course_offerings)
    .innerJoin(courses, eq(courses.id, course_offerings.courseId))
    .where(and(
      eq(course_offerings.termId, term.id),
      eq(course_offerings.isActive, 1),
      eq(course_offerings.universityId, myUni),   // 🔒 مرز دانشگاه
    ));

  // 🎯 هدف‌گیری (G1): چیدمان خودکار هم فقط از ارائه‌های قابل‌دیدنِ این دانشجو
  //    (مقطع/رشته/بازهٔ ورودی) انتخاب می‌کند.
  const studentScope = { degreeLevelId: me.degreeLevelId, majorId: me.majorId ?? null, entryYear: me.entryYear, entryTerm: me.entryTerm };
  const visibleOfferings = offerings.filter(o => offeringVisible(o, studentScope));

  // ۳. دریافت زمان‌بندی کلاس‌ها و امتحانات ارائه‌ها
  const allScheds = await db.select().from(schedules);
  const schedMap = new Map<
    number,
    {
      classes: { dayOfWeek: number; startTime: string; endTime: string }[];
      exam?: { examDate: string; startTime: string; endTime: string };
    }
  >();

  for (const s of allScheds) {
    if (!schedMap.has(s.offeringId)) schedMap.set(s.offeringId, { classes: [] });
    const entry = schedMap.get(s.offeringId)!;
    if (s.scheduleType === 'CLASS' && s.dayOfWeek != null) {
      entry.classes.push({ dayOfWeek: s.dayOfWeek, startTime: s.startTime, endTime: s.endTime });
    } else if (s.scheduleType === 'EXAM' && s.examDate) {
      entry.exam = { examDate: String(s.examDate), startTime: s.startTime, endTime: s.endTime };
    }
  }

  const schedsConflict = (aId: number, bId: number): boolean => {
    const a = schedMap.get(aId);
    const b = schedMap.get(bId);
    if (!a || !b) return false;
    for (const c1 of a.classes) {
      for (const c2 of b.classes) {
        if (c1.dayOfWeek === c2.dayOfWeek && timeOverlap(c1.startTime, c1.endTime, c2.startTime, c2.endTime)) return true;
      }
    }
    if (a.exam && b.exam && a.exam.examDate === b.exam.examDate) {
      if (timeOverlap(a.exam.startTime, a.exam.endTime, b.exam.startTime, b.exam.endTime)) return true;
    }
    return false;
  };

  // ۴. دسته‌بندی ارائه‌ها: فقط دروس باقی‌مانده (تیک‌نخورده/پاس‌نشده) و مناسب ترم ورودی دانشجو
  const scopedOfferings = scopeOfferingsByCurriculum(
    visibleOfferings,
    curriculumScope,
    currentTermOrdinal,
    retakeCourseIds,
    requireChart,
  );

  const byCourse = new Map<number, typeof scopedOfferings>();
  const prereqFailedCourseIds = new Set<number>();
  let skippedPrereq = 0;
  for (const off of scopedOfferings) {
    if (registeredCourseIds.has(off.courseId)) continue;      // قبلاً همین ترم ثبت شده
    if (openReqCourseIds.has(off.courseId)) continue;         // درخواست باز برای همین درس دارد
    if (passedCourseIdsAll.has(off.courseId) || prereqCtx.passed.has(off.code)) continue; // قبلاً پاس شده (با هم‌ارز)
    // در حالت ترم‌بندی‌شده فقط دروسِ دارای ترم پیشنهادی (متناسب با ترم ورودی) خودکار چیده می‌شوند؛
    // دروس «بدون ترم» بیرون از چارت ترم‌بندی‌شده‌اند و دستی قابل انتخاب‌اند.
    if (curriculumScope.resolved && curriculumScope.planningMode === 'TERM_MAPPED') {
      if (curriculumScope.recommendedByCourse.get(off.courseId) == null) continue;
    }
    if (me.degreeLevelId === 1 && (off.code.startsWith('21') || off.title.includes('پایان‌نامه'))) continue;
    if (off.title.includes('معرفی به استاد') || off.title.includes('مطالعه فردی')) continue;
    if (!passesPrereqs(off.courseId)) {
      if (!prereqFailedCourseIds.has(off.courseId)) { prereqFailedCourseIds.add(off.courseId); skippedPrereq++; }
      continue;
    }
    if (!byCourse.has(off.courseId)) byCourse.set(off.courseId, []);
    byCourse.get(off.courseId)!.push(off);
  }

  // ۵. الگوریتم انتخاب بهینه گروه‌ها: بدون تداخل کلاسی/امتحانی (با ثبت‌شده‌ها و سبد تازه)، دارای ظرفیت، اولویت شماره گروه کمتر
  const chosenOfferings: typeof scopedOfferings = [];
  let totalUnits = baseUnits;
  let conflictsAvoidedCount = 0;
  let skippedConflict = 0;
  let skippedCapacity = 0;

  const semOfCourse = new Map<number, number | null>();
  if (curriculumScope.resolved) {
    for (const [cid, rec] of curriculumScope.recommendedByCourse.entries()) semOfCourse.set(cid, rec);
  }
  const orderedCourses = [...byCourse.entries()].sort((a, b) => {
    const sa = semOfCourse.get(a[0]) ?? 99;
    const sb = semOfCourse.get(b[0]) ?? 99;
    if (sa !== sb) return sa - sb;
    return a[0] - b[0];
  });

  for (const [courseId, groups] of orderedCourses) {
    const courseUnits = Number(groups[0].units || 0);
    if (totalUnits + courseUnits > maxUnitsLimit) continue;

    // گروه‌های بدون تداخل با دروس ثبت‌شده/درخواست‌های باز و دروسِ چیده‌شده تا این لحظه
    const conflictFree = groups.filter(grp => {
      for (const otherId of baseOfferingIds) {
        if (otherId !== grp.id && schedsConflict(grp.id, otherId)) return false;
      }
      for (const chosen of chosenOfferings) {
        if (chosen.id !== grp.id && schedsConflict(grp.id, chosen.id)) return false;
      }
      return true;
    });
    if (conflictFree.length === 0) {
      skippedConflict++;
      continue;
    }
    if (conflictFree.length < groups.length) conflictsAvoidedCount++;

    // اولویت: گروه دارای ظرفیت خالی، سپس شماره گروه کمتر
    const withCapacity = conflictFree.filter(g => Number(g.enrolledCount) < Number(g.capacity));
    if (withCapacity.length === 0) {
      skippedCapacity++;
      continue;
    }
    withCapacity.sort((a, b) => Number(a.groupNumber) - Number(b.groupNumber));
    const bestGroup = withCapacity[0];
    chosenOfferings.push(bestGroup);
    totalUnits += courseUnits;
  }

  // ۶. ذخیره در سبد دانشجو
  const now = new Date();
  for (const off of chosenOfferings) {
    await db.transaction(tx =>
      tx
        .insert(cart_items)
        .values({ studentId: me.id, offeringId: off.id, createdAt: now, universityId: me.universityId })
        .onConflictDoNothing()
    );
  }

  // پیام شفاف: چه چیزی چیده شد و چرا ممکن است کمتر از سقف باشد
  const baseNote = baseUnits > 0
    ? ` (${baseUnits} واحد از دروس ثبت‌شده/درخواست‌های باز شما نیز در سقف حساب شده است)`
    : '';
  const capNote = `سقف مجاز شما ${maxUnitsLimit} واحد است${baseNote}`;
  const skipParts = [
    skippedConflict > 0 ? `${skippedConflict} درس به دلیل تداخل کلاسی/امتحانی` : '',
    skippedCapacity > 0 ? `${skippedCapacity} درس به دلیل تکمیل ظرفیت همهٔ گروه‌ها` : '',
    skippedPrereq > 0 ? `${skippedPrereq} درس به دلیل تکمیل‌نشدن پیش‌نیاز` : '',
  ].filter(Boolean);
  const skipNote = skipParts.length ? ` چیده نشد: ${skipParts.join('، ')}.` : '';
  if (chosenOfferings.length === 0) {
    return {
      ok: true,
      count: 0,
      units: 0,
      conflictsResolved: 0,
      message: chartResolved
        ? `درسی برای چیدمان خودکار پیدا نشد. ${capNote}.${skipNote} ممکن است دروس واجد شرایط قبلاً گذرانده شده باشند یا همهٔ دروس ترم در سبد/ثبت‌نام شما باشند؛ برای اخذ بدون رعایت پیش‌نیاز از «درخواست بایپس» استفاده کنید.`
        : `درسی برای چیدمان خودکار پیدا نشد. ${capNote}.${skipNote}`,
    };
  }
  const minNote = minAllowedUnits > 0
    ? ` حداقل واحد این ترم ${minAllowedUnits} واحد است.`
    : '';
  const addedUnits = totalUnits - baseUnits;
  return {
    ok: true,
    count: chosenOfferings.length,
    units: addedUnits,
    conflictsResolved: conflictsAvoidedCount,
    message: `چیدمان هوشمند انجام شد: ${chosenOfferings.length} درس (${addedUnits} واحد) از دروس باقی‌ماندهٔ چارتِ مناسب ترم شما، با بررسی ظرفیت، پیش‌نیاز، تداخل کلاسی و امتحانی در سبد شما چیده شد. ${capNote}.${skipNote}${minNote}`,
  };
}

/**
 * ورود به اتاق انتظار — پاسخ فوری با شمارهٔ نوبت (§۱۰۱۶ + §۶۹۰۶).
 *
 * اگر Redis پایین باشد، صف وجود ندارد. در آن حالت *ثبت را رها نمی‌کنیم*:
 * همین‌جا مستقیم روی دیتابیس پردازش می‌شود (`direct`). همهٔ قواعد سخت —
 * سقف واحد، پیش‌نیاز، ظرفیت، تداخل کلاس و امتحان، بدهی مالی — داخل همان
 * `processQueuedSubmit` و روی دیتابیس اعمال می‌شوند؛ صف فقط برای مهار هجوم
 * همزمان است، نه برای درستیِ ثبت. پیش از این، قطعی Redis یعنی «هیچ دانشجویی
 * نمی‌تواند انتخاب واحد کند».
 */
export async function submitCartAction(acceptSameDayRisk = false): Promise<{
  queued: boolean; ticketId: string; position: number; limited?: boolean;
  direct?: boolean; result?: SubmitResult; error?: string;
}> {
  const og = await assertServerActionOrigin();
  if (!og.ok) return { queued: false, ticketId: '', position: 0, error: og.error };
  const { user, me, term } = await ctx();

  // ⏳ گیت سروری پنجرهٔ انتخاب واحد — پیش از ورود به صف (کارگر صف هم مستقل بررسی می‌کند)
  const gate = await assertEnrollmentWrite(term?.id, 'ADD');
  if (!gate.ok) return { queued: false, ticketId: '', position: 0, error: gate.error };

  // سپر نرخ (§۲۰۷۷): بیش از ۵ درخواست ثبت در ثانیه → رد سریع
  if (!(await rateLimitSubmit(user.id))) {
    return { queued: false, ticketId: '', position: 0, limited: true };
  }

  if (!(await redisAvailable())) {
    const result = await processQueuedSubmit(user.id, me.id, acceptSameDayRisk);
    return { queued: false, direct: true, ticketId: '', position: 0, result };
  }

  ensureWorker(); // کارگر صف در همین فرایند Next فعال است

  // فاز ۱۰: اگر کاربر دو امتحانِ هم‌روز (شیفت‌های متفاوت) را با «تأیید عواقب» پذیرفت،
  // همین پرچم در بلیت صف می‌ماند تا در کارگر صف، در ردیف ثبت‌نام ذخیره شود.
  try {
    const { ticket, position } = await enqueueSubmit(user.id, me.id, acceptSameDayRisk);
    return { queued: true, ticketId: ticket.id, position };
  } catch {
    // Redis وسط کار افتاد → همان مسیر مستقیم
    const result = await processQueuedSubmit(user.id, me.id, acceptSameDayRisk);
    return { queued: false, direct: true, ticketId: '', position: 0, result };
  }
}

/** پیش‌نمایش تداخل امتحانی سبد (قبل از ثبت): HARD = قطعی (همان روز + هم‌ساعت)، SOFT = نرم (هم‌روز، ساعت متفاوت) */
export async function previewExamConflictsAction(): Promise<{
  ok: boolean;
  hard: { courseCode: string; title: string; examDate: string; startTime: string; withCourse: string }[];
  soft: { courseCode: string; title: string; examDate: string; startTime: string; withCourse: string }[];
}> {
  const { user, me, term } = await ctx();
  if (!term) return { ok: false, hard: [], soft: [] };
  const cart = await db.select().from(cart_items).where(eq(cart_items.studentId, me.id));
  const cartIds = cart.map(c => c.offeringId);
  const own = await db
    .select({ offeringId: enrollments.offeringId })
    .from(enrollments)
    .where(and(eq(enrollments.studentId, me.id), inArray(enrollments.status, ['REGISTERED', 'PENDING_COUNCIL'])));
  const allIds = [...new Set([...cartIds, ...own.map(o => o.offeringId)])];
  if (allIds.length < 2) return { ok: true, hard: [], soft: [] };

  const rows = await db
    .select({
      offeringId: schedules.offeringId,
      courseCode: courses.code,
      title: courses.title,
      examDate: schedules.examDate,
      startTime: schedules.startTime,
      endTime: schedules.endTime,
    })
    .from(schedules)
    .innerJoin(course_offerings, eq(course_offerings.id, schedules.offeringId))
    .innerJoin(courses, eq(courses.id, course_offerings.courseId))
    .where(and(eq(schedules.scheduleType, 'EXAM'), sql`${schedules.examDate} is not null`, inArray(schedules.offeringId, allIds)));

  const hard: { courseCode: string; title: string; examDate: string; startTime: string; withCourse: string }[] = [];
  const soft: { courseCode: string; title: string; examDate: string; startTime: string; withCourse: string }[] = [];
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      const a = rows[i], b = rows[j];
      if (!a.examDate || String(a.examDate) !== String(b.examDate)) continue;
      const aS = String(a.startTime).slice(0, 5), aE = String(a.endTime).slice(0, 5);
      const bS = String(b.startTime).slice(0, 5), bE = String(b.endTime).slice(0, 5);
      const info = { courseCode: a.courseCode, title: a.title, examDate: String(a.examDate), startTime: aS, withCourse: b.courseCode };
      if (aS < bE && bS < aE) hard.push(info);
      else soft.push(info);
    }
  }
  return { ok: true, hard, soft };
}

import { emergencyDropAction, emergencyDropFormAction } from '../actions';

export { emergencyDropAction, emergencyDropFormAction };

export async function referCouncilAction(offeringId: number, reason?: string): Promise<{ ok: boolean; error?: string }> {
  const og = await assertServerActionOrigin();
  if (!og.ok) return { ok: false, error: og.error };
  const { user, me, term, myUni } = await ctx();
  if (!term) return { ok: false, error: 'ترم جاری یافت نشد.' };
  // ⏳ گیت سروری پنجرهٔ انتخاب واحد — ارجاع به کمیسیون هم ثبت‌نام می‌سازد
  const gate = await assertEnrollmentWrite(term.id, 'ADD');
  if (!gate.ok) return { ok: false, error: gate.error };
  // 🔒 فقط ارائهٔ همین دانشگاه و همین ترم — وگرنه درخواست معرفی به کمیته
  //    برای درسی از دانشگاه/نیمسال دیگر ثبت می‌شد.
  const target = await offeringInMyScope(myUni, term.id, offeringId);
  if (!target) return { ok: false, error: 'این ارائه برای دانشگاه/نیمسال شما در دسترس نیست' };
  const [o] = await db
    .select({ title: courses.title, capacity: course_offerings.capacity, enrolledCount: course_offerings.enrolledCount })
    .from(course_offerings)
    .innerJoin(courses, eq(courses.id, course_offerings.courseId))
    .where(eq(course_offerings.id, target.id));

  // 🚫 گیت مالی — ارجاع به شورا مسیرِ استثنای آموزشی است؛ بدهی با شورا بخشیده نمی‌شود
  const fin = await assertFinancialClearance(me.id, term.id, myUni);
  if (!fin.ok) return { ok: false, error: fin.error };

  // 🚫 فقط دانشجوی ACTIVE
  if (me.status !== 'ACTIVE') {
    return { ok: false, error: 'وضعیت پروندهٔ دانشجویی شما فعال نیست؛ معرفی به شورا امکان‌پذیر نیست.' };
  }

  // 🚫 ظرفیت — تأییدِ شورا ثبت را قطعی می‌کند، پس همین حالا باید صندلیِ خالی باشد
  if (o?.capacity != null && o.capacity > 0 && o.enrolledCount != null && o.enrolledCount >= o.capacity) {
    return { ok: false, error: 'ظرفیت این کلاس تکمیل است؛ معرفی به شورا امکان‌پذیر نیست.' };
  }

  // ثبت PENDING_COUNCIL + پروندهٔ گردش کار + audit (در یک تراکنش READ COMMITTED)
  const [ins] = await db.transaction(async tx => {
    const [row] = await tx
      .insert(enrollments)
      .values({ studentId: me.id, offeringId, status: 'PENDING_COUNCIL' })
      .onConflictDoUpdate({ target: [enrollments.studentId, enrollments.offeringId], set: { status: 'PENDING_COUNCIL' } })
      .returning({ id: enrollments.id });
    await appendAudit(tx, {
      actorUserId: user.id,
      action: 'council_referral',
      entityType: 'enrollments',
      entityId: row?.id ?? null,
      details: JSON.stringify({ offeringId, kind: 'ADD', termId: term.id }),
    });
    return [row];
  });

  const [proc] = await db.select().from(process_definitions).where(eq(process_definitions.code, 'PREREQ_WAIVER')).limit(1);
  if (proc) {
    const [firstStep] = await db
      .select()
      .from(process_steps)
      .where(eq(process_steps.processId, proc.id))
      .orderBy(process_steps.stepOrder)
      .limit(1);
    const tracking = 'WR-' + Date.now().toString().slice(-6) + Math.floor(Math.random() * 90 + 10);
    const [req] = await db.transaction(tx =>
      tx
        .insert(student_requests)
        .values({
          trackingCode: tracking,
          studentId: me.id,
          processId: proc.id,
          currentStepId: firstStep?.id ?? null,
          status: 'SUBMITTED',
          formData: JSON.stringify({ offeringId, offeringTitle: o?.title ?? '', reasons: reason ? [reason] : ['خطای نرم انتخاب واحد'] }),
          relatedEnrollmentId: ins?.id ?? null,
        })
        .returning({ id: student_requests.id })
    );
    if (req && ins) await db.transaction(tx => tx.update(enrollments).set({ workflowRequestId: req.id }).where(eq(enrollments.id, ins.id)));
  }

  await db.transaction(tx =>
    tx.delete(cart_items).where(and(eq(cart_items.studentId, me.id), eq(cart_items.offeringId, offeringId)))
  );
  await db.transaction(tx =>
    tx.insert(notifications).values({
      userId: user.id,
      eventCode: 'COUNCIL_REFERRAL',
      payload: JSON.stringify({ course: o?.title ?? '', termId: term.id }),
    })
  );
  return { ok: true };
}

// ───────────────────── درخواست بدون رعایت محدودیت (پیش‌نیاز/تداخل امتحانی) ─────────────────────
export async function requestBypassAction(
  offeringId: number,
  kind: 'PREREQ' | 'EXAM_CONFLICT',
): Promise<{ ok: boolean; error?: string }> {
  const og = await assertServerActionOrigin();
  if (!og.ok) return { ok: false, error: og.error };
  const { me, term, myUni } = await ctx();
  if (!term) return { ok: false, error: 'ترم جاری یافت نشد.' };
  if (kind !== 'PREREQ' && kind !== 'EXAM_CONFLICT') return { ok: false, error: 'نوع درخواست نامعتبر است.' };

  // ⏳ گیت پنجرهٔ انتخاب واحد — این مسیر پیش‌تر assertEnrollmentWrite را صدا
  // نمی‌زد؛ با پنجرهٔ بسته هم درخواست می‌ساخت و یک صندلی رزرو می‌کرد
  // (bypass پنجرهٔ زمانی + مصرف ظرفیت). اکنون همان گیت مسیر ثبت نهایی اعمال می‌شود.
  const bypassWinGate = await assertEnrollmentWrite(term.id, 'ADD');
  if (!bypassWinGate.ok) return { ok: false, error: bypassWinGate.error };

  const target = await offeringInMyScope(myUni, term.id, offeringId);
  if (!target) return { ok: false, error: 'این ارائه برای دانشگاه/نیمسال شما در دسترس نیست' };

  if (!offeringVisible(
    { targetDegreeLevelId: target.targetDegreeLevelId, targetMajorId: target.targetMajorId, entryYearStart: target.entryYearStart, entryYearEnd: target.entryYearEnd, entryTermStart: target.entryTermStart, entryTermEnd: target.entryTermEnd },
    { degreeLevelId: me.degreeLevelId, majorId: me.majorId ?? null, entryYear: me.entryYear, entryTerm: me.entryTerm },
  )) {
    return { ok: false, error: 'این ارائه به مقطع/رشته/سال ورودی شما اختصاص ندارد.' };
  }

  const requireChart = await getBool('ENROLL_REQUIRE_CURRICULUM_CHART').catch(() => true);
  const curriculumScope = await resolveStudentCurriculumScope(me.id);
  if (requireChart || curriculumScope.resolved) {
    const uniTerms = await listTermsForUniversity(myUni).catch(() => [] as any[]);
    const studentTermOrdinal = termOrdinalForEntry({
      entryYear: me.entryYear, entryTerm: me.entryTerm, targetTermCode: term.termCode ?? null, terms: uniTerms as any,
    });
    const prevEnr = await db.select({
      courseId: course_offerings.courseId, grade: enrollments.gradeValue, status: enrollments.status,
      gradingType: courses.gradingType, affectsGpa: courses.affectsGpa, minPassedMark: courses.minPassedMark,
    }).from(enrollments)
      .innerJoin(course_offerings, eq(course_offerings.id, enrollments.offeringId))
      .innerJoin(courses, eq(courses.id, course_offerings.courseId))
      .where(eq(enrollments.studentId, me.id));
    const passed = new Set<number>(); const inProgress = new Set<number>(); const failed = new Set<number>();
    for (const r of prevEnr) {
      const isDesc = r.gradingType === 'DESCRIPTIVE' || r.affectsGpa === 0;
      const minMark = Number(r.minPassedMark ?? 10);
      const grade = r.grade != null ? Number(r.grade) : null;
      const isPassed = r.status === 'EQUIV_PASSED' || (grade != null && (isDesc ? grade !== 0 : grade >= minMark));
      if (isPassed) { passed.add(r.courseId); continue; }
      if (r.status === 'DROPPED') continue;
      if (grade == null && ['REGISTERED', 'FINALIZED', 'WAITLISTED', 'PENDING_COUNCIL'].includes(r.status)) { inProgress.add(r.courseId); continue; }
      failed.add(r.courseId);
    }
    const retakeCourseIds = new Set<number>([...failed].filter(c => !passed.has(c) && !inProgress.has(c)));
    const scoped = scopeOfferingsByCurriculum([{ courseId: target.courseId }], curriculumScope, studentTermOrdinal, retakeCourseIds, requireChart);
    if (scoped.length === 0) {
      return { ok: false, error: curriculumScope.resolved ? 'این درس در قرارداد/چارت تحصیلی مجاز شما نیست.' : 'برای شما چارت تحصیلی مصوب قابل اعمالی پیدا نشد.' };
    }
  }

  // ✅ برای پیش‌نیاز: درخواست فقط وقتی معنا دارد که واقعاً پیش‌نیاز پاس نشده باشد
  if (kind === 'PREREQ') {
    const prereqCtx = await buildPrereqContext(me.id);
    const node = prereqCtx.ruleByCourse.get(target.courseId);
    if (node && evaluateLogicTree(node, prereqCtx.passed, prereqCtx).ok) {
      return { ok: false, error: 'پیش‌نیاز این درس را پاس کرده‌اید؛ نیازی به درخواست نیست.' };
    }
  }

  // ✅ برای تداخل امتحانی: درخواست فقط وقتی معنا دارد که واقعاً تداخل امتحانی وجود داشته باشد
  if (kind === 'EXAM_CONFLICT') {
    const targetExams = await db.select({
      examDate: schedules.examDate, startTime: schedules.startTime, endTime: schedules.endTime,
    }).from(schedules).where(and(eq(schedules.offeringId, offeringId), eq(schedules.scheduleType, 'EXAM')));
    if (targetExams.length === 0) {
      return { ok: false, error: 'برای این درس جلسهٔ امتحانی ثبت نشده است.' };
    }
    const regRows = await db.select({ offeringId: enrollments.offeringId })
      .from(enrollments)
      .innerJoin(course_offerings, eq(course_offerings.id, enrollments.offeringId))
      .where(and(
        eq(enrollments.studentId, me.id),
        eq(course_offerings.termId, term.id),
        inArray(enrollments.status, ['REGISTERED', 'PENDING_COUNCIL']),
      ));
    const regIds = regRows.map(r => r.offeringId);
    const regExams = regIds.length
      ? await db.select({ examDate: schedules.examDate, startTime: schedules.startTime, endTime: schedules.endTime })
          .from(schedules).where(and(inArray(schedules.offeringId, regIds), eq(schedules.scheduleType, 'EXAM')))
      : [];
    const hasConflict = targetExams.some(te =>
      regExams.some(re =>
        te.examDate && re.examDate &&
        String(te.examDate) === String(re.examDate) &&
        timeOverlap(te.startTime, te.endTime, re.startTime, re.endTime)
      )
    );
    if (!hasConflict) {
      return { ok: false, error: 'تداخل امتحانی برای این درس با دروس ثبت‌شدهٔ شما یافت نشد.' };
    }
  }

  const res = await createBypassRequest({ studentId: me.id, offeringId, kind });
  if (!res.ok) return { ok: false, error: res.error };
  return { ok: true };
}

/** درخواست خودکار اخذ درس از ترم بالاتر — با بررسی کامل شرایط و قواعد انتخاب واحد */
export async function requestHigherTermAction(offeringId: number): Promise<{ ok: boolean; error?: string }> {
  const og = await assertServerActionOrigin();
  if (!og.ok) return { ok: false, error: og.error };
  const { me, term, myUni } = await ctx();
  if (!term) return { ok: false, error: 'ترم جاری یافت نشد.' };

  const gate = await assertEnrollmentWrite(term.id, 'ADD');
  if (!gate.ok) return { ok: false, error: gate.error };

  if (me.status !== 'ACTIVE') {
    return { ok: false, error: 'وضعیت پروندهٔ دانشجویی شما فعال نیست؛ امکان درخواست اخذ از ترم بالاتر وجود ندارد.' };
  }

  const target = await offeringInMyScope(myUni, term.id, offeringId);
  if (!target) return { ok: false, error: 'این ارائه برای دانشگاه/نیمسال شما در دسترس نیست' };
  if (!offeringVisible(
    { targetDegreeLevelId: target.targetDegreeLevelId, targetMajorId: target.targetMajorId, entryYearStart: target.entryYearStart, entryYearEnd: target.entryYearEnd, entryTermStart: target.entryTermStart, entryTermEnd: target.entryTermEnd },
    { degreeLevelId: me.degreeLevelId, majorId: me.majorId ?? null, entryYear: me.entryYear, entryTerm: me.entryTerm },
  )) {
    return { ok: false, error: 'این ارائه به مقطع/رشته/سال ورودی شما اختصاص ندارد.' };
  }

  const [offRow] = await db
    .select({
      id: course_offerings.id,
      courseId: course_offerings.courseId,
      code: courses.code,
      title: courses.title,
      units: courses.units,
      capacity: course_offerings.capacity,
      enrolled: course_offerings.enrolledCount,
    })
    .from(course_offerings)
    .innerJoin(courses, eq(courses.id, course_offerings.courseId))
    .where(eq(course_offerings.id, offeringId))
    .limit(1);
  if (!offRow) return { ok: false, error: 'درس ارائه‌شده یافت نشد.' };

  const state = await loadHigherTermState(me.id, term.id);
  const schedMap = await loadSchedulesForOfferings([offeringId]);
  const check = checkHigherTermOffering(
    state,
    {
      id: offRow.id,
      courseId: offRow.courseId,
      code: offRow.code,
      title: offRow.title,
      units: Number(offRow.units || 0),
      capacity: Number(offRow.capacity || 0),
      enrolled: Number(offRow.enrolled || 0),
    },
    schedMap.get(offeringId),
  );
  if (!check.ok) return { ok: false, error: check.reasons.join(' ') };

  const res = await createBypassRequest({ studentId: me.id, offeringId, kind: 'HIGHER_TERM' });
  if (!res.ok) return { ok: false, error: res.error };
  return { ok: true };
}

export async function cancelBypassAction(requestId: number): Promise<{ ok: boolean; error?: string }> {
  const og = await assertServerActionOrigin();
  if (!og.ok) return { ok: false, error: og.error };
  const { me } = await ctx();
  return cancelBypassRequest(requestId, me.id);
}

