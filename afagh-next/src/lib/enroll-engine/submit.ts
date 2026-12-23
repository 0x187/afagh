import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  academic_terms, cart_items, course_offerings, courses,
  enroll_bypass_requests, enrollments, financial_clearances, financial_terms, notifications, schedules, student_ledger, student_term_states, students,
} from '@/db/schema';
import { withUserRls } from '@/db';
import { ledgerBalance } from '../ledger-balance';
import { evaluateEnrollmentPaymentPolicy, getEnrollmentPaymentPolicy, type PaymentPolicyState } from '../enrollment-payment-policy';
import { offeringVisible } from '../offering-targeting';
import { resolveStudentCurriculumScope, scopeOfferingsByCurriculum } from '../enroll-curriculum-scope';
import { getBool } from '../settings';
import { listTermsForUniversity, termOrdinalForEntry } from '../term-scope';
import { atomicSeat, nextWaitlistPosition, releaseSeat, warmupCapacities } from '../waitingRoom';
import { evaluateStudentRegulationStatus, parseUnits } from '../regulations-engine';
import { buildPrereqContext, evaluateCoreqTree, evaluateLogicTree, type PrereqContext } from './prereqs';
import { assertEnrollmentWrite } from '../enrollment-window';
import { assertAddDropBudget } from '../add-drop-limit';
import { recountOfferings } from '../enrollment-count';

// ═══ خط لولهٔ اعتبارسنجی — سند §۱۰۰۸ ═══
// هر درخواست انتخاب واحد از ۵ فیلتر می‌گذرد:
//   ۱. مالی (Financial Gate)                              §۱۰۰۸-۱
//   ۲. ظرفیت — عملیات اتمیک در Redis (Atomic Operation)     §۱۰۱۴
//      + ۲ب: تکرار همان درس در ترم (خطای سخت)
//   ۳. سقف واحد (Regulation Engine)                        §۱۰۱۰
//   ۴. پیش‌نیاز/هم‌نیاز — درخت منطقی logic_tree (خطای نرم)  §۱۰۱۲
//   ۵. تداخل زمانی کلاس و امتحان (خطای نرم → ارجاع کمیسیون) §۱۰۱۲
const MAX_UNITS = 20;

export type SubmitResult = {
  ok: boolean;
  registered: string[];
  waitlisted: string[];
  hardErrors: string[];
  softErrors: { offeringId: number; msg: string }[];
  /** ردیف‌های سبد که در این ثبت حذف/نادیده شدند (H2 — اطلاعاتی، غیرمسدودکننده) */
  droppedCart?: { offeringId: number; title: string; reason: string }[];
  /** پذیرش‌های ناشی از سیاست PREREQ_FAIL_POLICY — اطلاعاتی، برای ردگیری */
  policyAdmissions?: { offeringId: number; title: string; code: string; policy: string }[];
};

export type SubmitDeps = {
  db?: any;
  withUserRls?: <T>(userId: number, fn: (tx: any) => Promise<T>) => Promise<T>;
  atomicSeat?: (offeringId: number) => Promise<number>;
  releaseSeat?: (offeringId: number) => Promise<void>;
  nextWaitlistPosition?: (offeringId: number) => Promise<number | null>;
  warmupCapacities?: (force?: boolean) => Promise<number>;
  claimSeats?: (ids: number[]) => Promise<Set<number>>;
  readFresh?: (ids: number[]) => Promise<Map<number, { enrolled: number; capacity: number }>>;
  compensateSeat?: (id: number) => Promise<void>;
  evaluateRegulations?: (studentId: number, termId: number) => Promise<{ effectiveMaxUnits: number }>;
  buildPrereq?: (studentId: number) => Promise<PrereqContext>;
  getDebtThreshold?: () => Promise<number>;
  notifyEnrollmentDone?: (args: { userId: number; registered: string[]; waitlisted: string[] }) => Promise<void>;
  resolveCurriculumScope?: (studentId: number) => Promise<any>;
  listTermsForUni?: (universityId: number | null) => Promise<any[]>;
  requireChart?: boolean;
};

export function buildClaimSeatsQuery(exec: any, ids: number[]) {
  return exec.update(course_offerings)
    .set({ enrolledCount: sql`"enrolledCount" + 1` })
    .where(and(inArray(course_offerings.id, ids), sql`"enrolledCount" < "capacity"`))
    .returning({ id: course_offerings.id });
}

/**
 * رزروِ اتمیِ صندلی برای درخواستِ در جریان.
 *
 * این `+1` **قفلِ ظرفیت** است، نه شمارشِ نهایی: لحظه‌ای که ردیفِ enrollment
 * هنوز ساخته نشده، همین افزایش جلوی ثبتِ هم‌زمانِ بیش از ظرفیت را می‌گیرد.
 * پس از درج/به‌روزرسانیِ ردیف، `enrolledCount` از تعریفِ یکتا
 * (`recountOfferings`) بازشماری می‌شود و این `+1` جای خود را به عددِ واقعی
 * می‌دهد؛ آزادسازی هم با بازشماری انجام می‌شود (پایین‌تر).
 */
export async function claimSeatsBatch(exec: any, ids: number[]): Promise<Set<number>> {
  if (ids.length === 0) return new Set<number>();
  const rows = await buildClaimSeatsQuery(exec, ids) as { id: number }[];
  return new Set(rows.map(r => Number(r.id)));
}

export async function readFreshCapacities(exec: any, ids: number[]): Promise<Map<number, { enrolled: number; capacity: number }>> {
  if (ids.length === 0) return new Map();
  const rows = await exec
    .select({ id: course_offerings.id, enrolled: course_offerings.enrolledCount, capacity: course_offerings.capacity })
    .from(course_offerings)
    .where(inArray(course_offerings.id, ids)) as { id: number; enrolled: number; capacity: number }[];
  return new Map(rows.map(r => [Number(r.id), { enrolled: Number(r.enrolled), capacity: Number(r.capacity) }]));
}

/** آزادسازیِ صندلیِ رزروشده — با بازشماریِ کامل، نه `-1` دستی */
export async function compensateSeatDb(exec: any, id: number): Promise<void> {
  await recountOfferings([id], exec).catch(() => {});
}

/**
 * حذف ردیف‌های کهنه/خارج از هدف از سبد (H2) — best-effort.
 * اگر RLS یا خطای گذرا مانع حذف شد، ثبت‌نام متوقف نمی‌شود؛ ردیف در سبد
 * می‌ماند و در submit بعدی دوباره تلاش می‌شود. هرگز نباید خودِ پاک‌سازی
 * باعث شکست ثبت دروس معتبر شود.
 */
async function dropCartRows(exec: any, studentId: number, offeringIds: number[]): Promise<void> {
  if (offeringIds.length === 0) return;
  try {
    await exec.delete(cart_items)
      .where(and(eq(cart_items.studentId, studentId), inArray(cart_items.offeringId, offeringIds)));
  } catch {
    /* best-effort — پاک‌سازی سبد نباید ثبت را بشکند */
  }
}

function overlaps(aS: string, aE: string, bS: string, bE: string, aD: number | null, bD: number | null) {
  if (aD == null || bD == null || aD !== bD) return false;
  return aS < bE && bS < aE;
}

function examOverlaps(a: { examDate: string | null; startTime: string; endTime: string }, b: { examDate: string | null; startTime: string; endTime: string }) {
  if (!a.examDate || !b.examDate || a.examDate !== b.examDate) return false;
  return a.startTime.slice(0, 5) < b.endTime.slice(0, 5) && b.startTime.slice(0, 5) < a.endTime.slice(0, 5);
}

/**
 * پردازش یک آیتم صف ثبت نهایی — بدون context درخواست (در کارگر صف اجرا می‌شود).
 * طبق §۶۹۰۶ فقط نتیجهٔ نهایی در PostgreSQL ثبت می‌شود؛ ظرفیت زنده در Redis می‌ماند.
 */
export async function processQueuedSubmit(userId: number, studentId: number, acceptSameDayRisk = false, deps: SubmitDeps = {}): Promise<SubmitResult> {
  const out: SubmitResult = { ok: true, registered: [], waitlisted: [], hardErrors: [], softErrors: [], droppedCart: [], policyAdmissions: [] };
  const D: typeof db = deps.db ?? db;
  const doRls = deps.withUserRls ?? withUserRls;

  // دانشجوی صاحب این درخواست — مرز دانشگاه از همین‌جا مشتق می‌شود
  const [stu] = await D.select().from(students).where(eq(students.id, studentId)).limit(1);
  if (!stu) { out.ok = false; out.hardErrors.push('پروندهٔ دانشجویی یافت نشد.'); return out; }
  const stuUni = stu.universityId ?? null;

  // 🔒 ترم جاریِ «همان دانشگاه». پیش از این `isCurrent = 1` بدون فیلتر دانشگاه
  //    بود و دانشجوی یک دانشگاه ممکن بود با ترمِ دانشگاه دیگر ثبت کند.
  //    دانشجوی بدون دانشگاه = نامشخص → deny (fail-closed).
  const [term] = await D.select().from(academic_terms).where(and(
    eq(academic_terms.isCurrent, 1),
    stuUni == null ? sql`1 = 0` : eq(academic_terms.universityId, stuUni),
  ));
  if (!term || !term.isEnrollmentOpen) { out.ok = false; out.hardErrors.push('پنجرهٔ انتخاب واحد بسته است.'); return out; }

  // ⏳ گیت سروری پنجرهٔ انتخاب واحد — کارگر صف نباید به UI اعتماد کند.
  //    همین تابع، همان قواعد action‌ها را اعمال می‌کند (پرچم + کلید سراسری + بازهٔ زمانی).
  //    استثنا: اگر پنجرهٔ اصلی انتخاب واحد بسته ولی بازهٔ حذف و اضافه باز باشد،
  //    ثبتِ «اضافه» ادامه می‌یابد اما مشمول سقف ADD_DROP_MAX_CHANGES می‌شود (فیلتر ۴).
  let inAddDrop = false;
  {
    const gate = await assertEnrollmentWrite(term.id, 'ADD', D as any);
    if (!gate.ok) {
      const dropGate = await assertEnrollmentWrite(term.id, 'DROP', D as any);
      if (dropGate.ok) {
        inAddDrop = true;
      } else {
        out.ok = false;
        out.hardErrors.push(gate.error);
        return out;
      }
    }
  }

  // گیت «فعال‌سازی ترم» (اختیاری — تنظیم ENFORCE_TERM_ACTIVATION)
  if (await import('../settings').then(m => m.getBool('ENFORCE_TERM_ACTIVATION')).catch(() => false)) {
    const [ts] = await D.select({ statusCode: student_term_states.statusCode })
      .from(student_term_states)
      .where(and(eq(student_term_states.studentId, studentId), eq(student_term_states.termId, term.id))).limit(1);
    if ((ts?.statusCode ?? '') !== 'ACTIVE') {
      out.hardErrors.push('ابتدا باید برای این ترم «فعال‌سازی» شوید (با آموزش/کارشناس هماهنگ کنید).');
    }
  }

  // ── فیلتر ۱: مالی (§۱۰۰۸) + وضعیت دانشجو ──
  // (رکورد دانشجو در ابتدای تابع خوانده شد؛ اینجا فقط وضعیت بررسی می‌شود)
  if (stu.status !== 'ACTIVE') {
    out.ok = false;
    out.hardErrors.push(stu.status === 'BLOCKED_COMMISSION'
      ? 'حساب شما توسط کمیسیون موارد خاص مسدود است.'
      : 'وضعیت دانشجو برای انتخاب واحد فعال نیست (' + stu.status + ').');
  }

  // بررسی تسویه‌حساب مالی: ترم مالی فعال مرجع «ترم تحصیلی» دارد
  // (financial_terms.academicTermId) و ستون financial_clearances.termId با FK
  // به academic_terms.id اشاره می‌کند. پیش از این، وقتی ترم مالی فعال بود
  // کوئری تسویه‌حساب با financial_terms.id اجرا می‌شد و چون از فضای
  // شناسهٔ ترم تحصیلی خارج بود، هیچ ردیفی پیدا نمی‌شد و گیت برای همهٔ
  // دانشجویان ساکت «تسویه‌نشده» می‌داد (F1).
  let clearanceTermId = term.id;
  const finTerms = await D.select().from(financial_terms)
    .where(and(eq(financial_terms.universityId, stu.universityId ?? 0), eq(financial_terms.isActive, 1)))
    .orderBy(sql`"sortOrder" ASC NULLS LAST`);
  if (finTerms.length > 0) {
    // ترم مالی جاری پیدا شد؛ اگر به ترم تحصیلی وصل است از همان استفاده کن،
    // وگرنه به ترم جاریِ خود دانشجو برگرد (هرگز به شناسهٔ ترم مالی نه).
    clearanceTermId = finTerms[0].academicTermId ?? term.id;
  }
  const [fin] = await D.select().from(financial_clearances)
    .where(and(eq(financial_clearances.studentId, studentId), eq(financial_clearances.termId, clearanceTermId)));

  // ── گیت مالی — سیاست‌محور: غیر-NONE ⇒ ملاک پرداختِ خودِ دانشجو (یک منبع حقیقت:
  //    src/lib/enrollment-payment-policy.ts)؛ NONE ⇒ رفتار کلاسیک (clearance + آستانه) ──
  const payPolicy = await getEnrollmentPaymentPolicy(stu.universityId ?? null);
  const thresholdRaw = await import('../settings').then(m => m.getSetting('ENROLLMENT_DEBT_THRESHOLD'));
  const debtThreshold = Math.max(0, Number(thresholdRaw ?? 0));
  let policyState: PaymentPolicyState | null = null;
  if (payPolicy !== 'NONE') {
    policyState = await evaluateEnrollmentPaymentPolicy({ studentId, termId: term.id, universityId: stu.universityId ?? null });
    if (!policyState.allowed) {
      out.ok = false;
      out.hardErrors.push(policyState.error ?? 'شرایط مالی انتخاب واحد برقرار نیست.');
    }
  } else if (!fin || !fin.isCleared) {
    out.ok = false;
    out.hardErrors.push('تسویه‌حساب مالی این ترم ثبت نشده است. برای انتخاب واحد باید بدهکاری‌تان تسویه شود.');
  }
  {
    // تراز کانونی (واژگان یکتا) روی کل دفتر — همهٔ ترم‌ها، نه فقط ترم
    // تسویه: مثبت = بدهی، بدون هیچ معکوسیتی در علامت تا ریاضیِ گیت با
    // ریاضیِ نمایش (کارنامه/کارتابل) یکی باشد. آستانهٔ صفر fail-closed
    // است: هر بدهیِ مثبت مسدود می‌کند (نمی‌شود با صفر، بررسی را رد کرد).
    const debtRows = await D.select({
      transactionType: student_ledger.transactionType,
      amount: student_ledger.amount,
    }).from(student_ledger)
      .where(eq(student_ledger.studentId, studentId)) as { transactionType: string | null; amount: number | string | null }[];
    const balance = ledgerBalance(debtRows);
    if (balance > debtThreshold) {
      out.ok = false;
      out.hardErrors.push(`مانده بدهکاری شما (${balance.toLocaleString('fa-IR')} ریال) بیش از حد مجاز (${debtThreshold.toLocaleString('fa-IR')} ریال) است. ابتدا بدهکاری را کاهش دهید.`);
    }
  }

  const cart = await D.select().from(cart_items).where(eq(cart_items.studentId, studentId));
  if (cart.length === 0) { out.ok = false; out.hardErrors.push('سبد خالی است.'); return out; }

  const ids = cart.map(c => c.offeringId);
  // 🔒 سبد هم باید به دانشگاه و ترم خودِ دانشجو قفل شود: حتی اگر سطری از راه
  //    رخنه‌ای دیگر وارد سبد شده باشد، اینجا حذف و ثبت نمی‌شود.
  //    + isActive=1: ارائهٔ غیرفعال‌شده (G4) نباید از طریق سبد کهنه ثبت شود.
  const offs = await D
    .select({ id: course_offerings.id, courseId: course_offerings.courseId, code: courses.code, title: courses.title, units: courses.units, capacity: course_offerings.capacity, enrolled: course_offerings.enrolledCount, waitCap: course_offerings.waitlistCapacity, targetDegreeLevelId: course_offerings.targetDegreeLevelId, targetMajorId: course_offerings.targetMajorId, entryYearStart: course_offerings.entryYearStart, entryYearEnd: course_offerings.entryYearEnd, entryTermStart: course_offerings.entryTermStart, entryTermEnd: course_offerings.entryTermEnd })
    .from(course_offerings).innerJoin(courses, eq(courses.id, course_offerings.courseId))
    .where(and(
      inArray(course_offerings.id, ids),
      eq(course_offerings.termId, term.id),
      eq(course_offerings.isActive, 1),
      stuUni == null ? sql`1 = 0` : eq(course_offerings.universityId, stuUni),
    ));
  // ── H2: ردیف‌های کهنهٔ سبد دیگر کل ثبت را متوقف نمی‌کنند ──
  // پیش از این، هر ردیفی که به ترم/دانشگاه جاری تعلق نداشت یا ارائه‌اش
  // غیرفعال شده بود، با یک خطای سخت کل submit را متوقف می‌کرد؛ نتیجه:
  // یک ردیف مرده از ترم قبل، انتخاب واحد ترم جدید را کاملاً قفل می‌کرد.
  // رفتار جدید (تصمیم محصول): ردیف نامرتبط از سبد حذف می‌شود، در
  // `droppedCart` گزارش می‌شود و بقیهٔ سبد ثبت می‌شود (خطای نرم، نه سخت).
  const staleIds = ids.filter(i => !offs.some(o => Number(o.id) === i));
  if (staleIds.length > 0) {
    const staleRows = await D
      .select({
        id: course_offerings.id, title: courses.title,
        termId: course_offerings.termId, isActive: course_offerings.isActive,
        universityId: course_offerings.universityId,
      })
      .from(course_offerings).innerJoin(courses, eq(courses.id, course_offerings.courseId))
      .where(inArray(course_offerings.id, staleIds));
    for (const r of staleRows) {
      const reason = Number(r.isActive) !== 1
        ? 'ارائه غیرفعال شده است'
        : Number(r.termId) !== Number(term.id)
          ? 'به نیمسال جاری تعلق ندارد'
          : 'به دانشگاه شما تعلق ندارد';
      out.droppedCart!.push({ offeringId: Number(r.id), title: r.title, reason });
    }
    await dropCartRows(D, studentId, staleIds);
  }

  // ── فیلتر ۰ب: هدف‌گیری ارائه (مقطع/رشته/بازهٔ ورودی) ──
  // G1: تا پیش از این، کاتالوگ/سبد/هیچ‌کدام هدف‌گیری را اعمال نمی‌کردند؛
  // دانشجوی خارج از هدف روی ارائهٔ اختصاصی ثبت‌نام می‌کرد. گیت سروری:
  // offeringVisible تنها مرجع درست دیده‌شدن است (offering-targeting.ts).
  const visible = offs.filter(o => offeringVisible(
    { targetDegreeLevelId: o.targetDegreeLevelId, targetMajorId: o.targetMajorId, entryYearStart: o.entryYearStart, entryYearEnd: o.entryYearEnd, entryTermStart: o.entryTermStart, entryTermEnd: o.entryTermEnd },
    { degreeLevelId: stu.degreeLevelId, majorId: stu.majorId ?? null, entryYear: stu.entryYear, entryTerm: stu.entryTerm },
  ));
  // H2 (ادامه): ردیفِ فعال اما خارج از هدف هم سبد را قفل نمی‌کند — حذف + گزارش.
  const offTargeted = offs.filter(o => !visible.some(v => v.id === o.id));
  if (offTargeted.length > 0) {
    for (const o of offTargeted) {
      out.droppedCart!.push({
        offeringId: Number(o.id), title: o.title,
        reason: 'مقطع/رشته/سال ورودی با هدف ارائه مطابقت ندارد',
      });
    }
    await dropCartRows(D, studentId, offTargeted.map(o => Number(o.id)));
  }

  // ── فیلتر ۰پ: قرارداد چارت (خارج از چارت بلوکه) ──
  let activeOffs = visible;
  const requireChart = deps.requireChart ?? await getBool('ENROLL_REQUIRE_CURRICULUM_CHART').catch(() => true);
  const resolveScopeFn = deps.resolveCurriculumScope ?? resolveStudentCurriculumScope;
  const listTermsFn = deps.listTermsForUni ?? listTermsForUniversity;
  const curriculumScope = await resolveScopeFn(studentId);
  if (requireChart || curriculumScope.resolved) {
    const uniTerms = await listTermsFn(stuUni).catch(() => [] as any[]);
    const studentTermOrdinal = termOrdinalForEntry({
      entryYear: stu.entryYear,
      entryTerm: stu.entryTerm,
      targetTermCode: term.termCode ?? null,
      terms: uniTerms as any,
    });
    const prevEnr = await D.select({
      courseId: course_offerings.courseId,
      grade: enrollments.gradeValue,
      status: enrollments.status,
      gradingType: courses.gradingType,
      affectsGpa: courses.affectsGpa,
      minPassedMark: courses.minPassedMark,
    })
      .from(enrollments)
      .innerJoin(course_offerings, eq(course_offerings.id, enrollments.offeringId))
      .innerJoin(courses, eq(courses.id, course_offerings.courseId))
      .where(eq(enrollments.studentId, studentId));
    const passed = new Set<number>();
    const inProgress = new Set<number>();
    const failed = new Set<number>();
    for (const r of prevEnr) {
      const isDesc = r.gradingType === 'DESCRIPTIVE' || r.affectsGpa === 0;
      const minMark = Number(r.minPassedMark ?? 10);
      const grade = r.grade != null ? Number(r.grade) : null;
      const isPassed = r.status === 'EQUIV_PASSED' || (grade != null && (isDesc ? grade !== 0 : grade >= minMark));
      if (isPassed) { passed.add(r.courseId); continue; }
      if (r.status === 'DROPPED') continue;
      if (grade == null && ['REGISTERED', 'FINALIZED', 'WAITLISTED', 'PENDING_COUNCIL'].includes(r.status)) {
        inProgress.add(r.courseId); continue;
      }
      failed.add(r.courseId);
    }
    const retakeCourseIds = new Set<number>([...failed].filter(c => !passed.has(c) && !inProgress.has(c)));
    const scoped = scopeOfferingsByCurriculum(activeOffs, curriculumScope, studentTermOrdinal, retakeCourseIds, requireChart);
    const offChart = activeOffs.filter(o => !scoped.some(s => s.id === o.id));
    if (offChart.length > 0) {
      for (const o of offChart) {
        out.droppedCart!.push({
          offeringId: Number(o.id), title: o.title,
          reason: curriculumScope.resolved
            ? 'این درس در قرارداد/چارت تحصیلی مجاز شما نیست (خارج از چارت یا ترم غیرمجاز).'
            : 'برای شما چارت تحصیلی مصوب قابل اعمالی پیدا نشد؛ انتخاب واحد نیازمند تعیین چارت است.',
        });
      }
      await dropCartRows(D, studentId, offChart.map(o => Number(o.id)));
      activeOffs = scoped;
    } else {
      activeOffs = scoped;
    }
  }

  if (activeOffs.length === 0) {
    out.ok = false;
    out.hardErrors.push('هیچ درس قابل ثبت در سبد شما برای این نیمسال نمانده است — ردیف‌های نامرتبط، غیرفعال یا خارج از چارت از سبد حذف شدند.');
    return out;
  }

  // دروس همین ترم که قبلاً ثبت شده‌اند (تکراری نگیریم)
  const current = await D
    .select({ offeringId: enrollments.offeringId, courseId: course_offerings.courseId, code: courses.code, units: courses.units })
    .from(enrollments).innerJoin(course_offerings, eq(course_offerings.id, enrollments.offeringId))
    .innerJoin(courses, eq(courses.id, course_offerings.courseId))
    .where(and(eq(enrollments.studentId, studentId), eq(course_offerings.termId, term.id), inArray(enrollments.status, ['REGISTERED', 'PENDING_COUNCIL'])));
  const already = new Set(current.map(c => c.offeringId));

  // ── درخواست‌های بازِ بدون رعایت محدودیت: صندلی رزرو شده و واحدهایشان در سقف ترم حساب می‌شود ──
  let pendingBypassUnits = 0;
  const pendingBypassOfferingIds = new Set<number>();
  try {
    const pend = await D
      .select({ offeringId: enroll_bypass_requests.offeringId, units: courses.units })
      .from(enroll_bypass_requests)
      .innerJoin(course_offerings, eq(course_offerings.id, enroll_bypass_requests.offeringId))
      .innerJoin(courses, eq(courses.id, course_offerings.courseId))
      .where(and(
        eq(enroll_bypass_requests.studentId, studentId),
        eq(course_offerings.termId, term.id),
        inArray(enroll_bypass_requests.status, ['PENDING_MANAGER', 'ESCALATED_EXPERT']),
      ));
    for (const r of pend) {
      pendingBypassUnits += parseUnits(r.units);
      pendingBypassOfferingIds.add(r.offeringId);
    }
  } catch { /* جدول درخواست‌ها ممکن است در نسخهٔ قدیمی موجود نباشد */ }

  // ── فیلتر ۲ب: تکرار همان درس در ترم (خطای سخت — وفادار به فاز صفر) ──
  const takenCourseIds = new Set(current.map(c => c.courseId));
  for (const o of activeOffs) {
    if (already.has(o.id)) continue;
    if (takenCourseIds.has(o.courseId)) {
      out.hardErrors.push('درس «' + o.title + '» قبلاً در این ترم (در گروهی دیگر) برای شما ثبت شده است.');
      out.ok = false;
    }
  }

  // ── فیلتر ۳: سقف واحد بر اساس موتور آیین‌نامه‌ها (Regulation Engine) ──
  let allowedMaxUnits = MAX_UNITS;
  try {
    const evaluateRegs = deps.evaluateRegulations ?? evaluateStudentRegulationStatus;
    const regStatus = await evaluateRegs(studentId, term.id);
    allowedMaxUnits = regStatus.effectiveMaxUnits;
  } catch (err) {
    console.warn('Failed to evaluate regulation status, falling back to default max units:', err);
  }

  // سقف روی «جمع ترم» اعمال می‌شود: ثبت‌شدهٔ قبلی + سبد جدید (نه فقط سبد جدید)
  const currentUnits = current.reduce((s, c) => s + parseUnits(c.units), 0) + pendingBypassUnits;
  const newUnits = activeOffs.filter(o => !already.has(o.id) && !pendingBypassOfferingIds.has(o.id)).reduce((s, o) => s + Number(o.units), 0);
  const totalUnits = currentUnits + newUnits;
  if (totalUnits > allowedMaxUnits) {
    out.ok = false;
    out.hardErrors.push(`سقف مجاز انتخاب واحد طبق آیین‌نامه آموزشی (${allowedMaxUnits} واحد) رعایت نشده است (ثبت‌شده: ${currentUnits} + جدید: ${newUnits} = مجموع ${totalUnits} واحد).`);
  }

  // ── فیلتر ۵: تداخل کلاس (خطای نرم) ──
  const cartSched = await D.select().from(schedules).where(inArray(schedules.offeringId, ids));
  const regIds = [...already];
  const regSched = regIds.length ? await D.select().from(schedules).where(inArray(schedules.offeringId, regIds)) : [];
  const cartSet = new Set(ids);
  const classClash = new Set<number>();
  const classOnly = (s: typeof cartSched[number]) => s.scheduleType !== 'EXAM';
  for (const a of cartSched.filter(classOnly)) for (const b of [...cartSched, ...regSched].filter(classOnly)) {
    if (a.offeringId === b.offeringId) continue;
    if (!overlaps(a.startTime.slice(0, 5), a.endTime.slice(0, 5), b.startTime.slice(0, 5), b.endTime.slice(0, 5), a.dayOfWeek, b.dayOfWeek)) continue;
    classClash.add(a.offeringId);
    if (cartSet.has(b.offeringId)) classClash.add(b.offeringId);
  }

  // ── فیلتر ۵: تداخل امتحان (فاز ۱۰ — سند طراحی سامانه: تقسیم HARD/SOFT) ──
  //   HARD: همان روز و ساعت هم‌پوشان → ممنوع قطعی (حتی با تأییدیه ثبت نمی‌شود)
  //   SOFT: همان روز و ساعتِ متفاوت → هشدار + تأییدیهٔ دیجیتال (hasAcceptedSameDayExam)
  const examOnly = (s: typeof cartSched[number]) => s.scheduleType === 'EXAM';
  const examHard = new Set<number>();
  const examSoft = new Set<number>();
  const examDateOf = new Map<number, string | null>();
  const allExam = [...cartSched, ...regSched].filter(examOnly);
  for (const a of cartSched.filter(examOnly)) {
    examDateOf.set(a.offeringId, a.examDate);
    for (const b of allExam) {
      if (a.offeringId === b.offeringId) continue;
      if (!a.examDate || a.examDate !== b.examDate) continue;
      if (examOverlaps(a, b)) {
        examHard.add(a.offeringId);
        if (cartSet.has(b.offeringId)) examHard.add(b.offeringId);
      } else {
        examSoft.add(a.offeringId);
        if (cartSet.has(b.offeringId)) examSoft.add(b.offeringId);
      }
    }
  }
  for (const o of activeOffs) {
    if (already.has(o.id)) continue;
    if (classClash.has(o.id)) {
      out.softErrors.push({ offeringId: o.id, msg: 'تداخل زمانی: «' + o.title + '» با کلاس دیگر.' });
    } else if (examHard.has(o.id)) {
      out.hardErrors.push('تداخل قطعی امتحان: «' + o.title + '» با درس دیگری در ' + (examDateOf.get(o.id) ?? 'تاریخ') + ' و همان ساعت امتحان دارد.')
      out.ok = false;
    } else if (examSoft.has(o.id) && !acceptSameDayRisk) {
      out.softErrors.push({
        offeringId: o.id,
        msg: 'تداخل نرم امتحان: «' + o.title + '» با امتحان دیگر در ' + (examDateOf.get(o.id) ?? '') + ' (ساعت متفاوت). برای ثبت، تأییدیهٔ دیجیتال عواقب لازم است.',
      });
    }
  }

  // ── فیلتر ۴: پیش‌نیاز/هم‌نیاز — درخت منطقی (§۱۰۱۲) ──
  //    پیش‌نیاز: خطای نرمِ قابل گذر با درخواست مدیر. سیاست PREREQ_FAIL_POLICY
  //    (STRICT | COREQ_REQUIRED | WAIVED — مقدارِ ناشناخته = STRICT، شکستِ امن):
  //      WAIVED         → پیش‌نیازِ تلاش‌شدهٔ ناموفق (مردودی/حذف) پاس‌انگاشته می‌شود
  //      COREQ_REQUIRED → پیش‌نیازِ تلاش‌شدهٔ ناموفق فقط به‌صورت هم‌نیاز در همین ترم مجاز است
  //    هم‌نیاز (COREQ): خطای سخت — درخواستِ گذرِ پیش‌نیاز آن را پوشش نمی‌دهد.
  const buildCtx = deps.buildPrereq ?? buildPrereqContext;
  const prereq = await buildCtx(studentId);
  const policyRaw = await import('../settings').then(m => m.getSetting('PREREQ_FAIL_POLICY')).catch(() => 'STRICT');
  const policy = ['STRICT', 'COREQ_REQUIRED', 'WAIVED'].includes(String(policyRaw)) ? String(policyRaw) : 'STRICT';

  // ── سقف حذف و اضافه: فقط وقتی پنجرهٔ اصلی بسته و بازهٔ حذف و اضافه باز است
  //    (inAddDrop از گیتِ پنجره بالا می‌آید) — خطای سخت، غیرقابل گذر.
  if (inAddDrop) {
    const budget = await assertAddDropBudget(studentId, term.id);
    if (!budget.ok) {
      out.ok = false;
      out.hardErrors.push(budget.error);
    }
  }

  // کد‌های «همین ترم» برای بررسی هم‌نیاز: ثبت‌شدهٔ فعلی (REGISTERED/PENDING_COUNCIL)
  // + همهٔ درس‌های سبدِ همین ارسال (دستهٔ یکجا).
  const codesThisTerm = new Set<string>([
    ...current.map(c => c.code),
    ...activeOffs.map(o => o.code),
  ]);

  for (const o of activeOffs) {
    if (already.has(o.id)) continue;

    // هم‌نیاز (COREQ): ارزیابیِ درخت با ثبتِ «همین ترم» — AND/OR تودرتو رعایت
    // می‌شود (برگِ درسی = کدش در codesThisTerm؛ برگ غیردرسی = برآورده).
    const coreqRule = prereq.coreqRuleByCourse?.get(o.courseId);
    if (coreqRule) {
      const coreqEv = evaluateCoreqTree(coreqRule, codesThisTerm);
      if (!coreqEv.ok) {
        const nameOf = (c: string) => '«' + (prereq.titles.get(c) ?? c) + '»';
        const groupNames = coreqEv.missingGroups.map(g => [...new Set(g.map(nameOf))].join(' یا '));
        out.ok = false;
        if (groupNames.length === 1) {
          out.hardErrors.push(
            groupNames[0].includes(' یا ')
              ? `برای اخذ «${o.title}» یکی از درس‌های هم‌نیاز ${groupNames[0]} باید در همین ترم اخذ شود.`
              : `برای اخذ «${o.title}» باید درس هم‌نیاز ${groupNames[0]} را نیز در همین ترم بگیرید.`
          );
        } else {
          out.hardErrors.push(`برای اخذ «${o.title}» باید درس‌های هم‌نیاز ${groupNames.join('، ')} را نیز در همین ترم بگیرید.`);
        }
      }
    }

    const rule = prereq.ruleByCourse.get(o.courseId);
    if (!rule) continue;
    const ev = evaluateLogicTree(rule, prereq.passed, prereq);
    if (ev.ok) continue;
    const missingCodes = ev.missing;
    const missing = missingCodes.map(c => prereq.titles.get(c) ?? c).join('، ');

    const allAttempted = missingCodes.length > 0 && missingCodes.every(c => prereq.attempted?.has(c) ?? false);
    if (policy === 'WAIVED' && allAttempted) {
      // پیش‌نیاز‌های ناقص سابقهٔ تلاش دارند → بدون درخواستِ گذر پذیرفته می‌شود (قابل ردگیری)
      out.policyAdmissions!.push({ offeringId: o.id, title: o.title, code: o.code, policy: 'WAIVED' });
      continue;
    }
    if (policy === 'COREQ_REQUIRED' && allAttempted) {
      const notThisTerm = missingCodes.filter(c => !codesThisTerm.has(c));
      if (notThisTerm.length === 0) {
        // پیش‌نیازِ مردوده در همین ترم هم‌نیاز اخذ می‌شود → پذیرشِ ناشی از سیاست (قابل ردگیری)
        out.policyAdmissions!.push({ offeringId: o.id, title: o.title, code: o.code, policy: 'COREQ_REQUIRED' });
        continue;
      }
      const names = notThisTerm.map(c => '«' + (prereq.titles.get(c) ?? c) + '»').join('، ');
      out.ok = false;
      out.hardErrors.push(`پیش‌نیاز ${names} پاس نشده است؛ با توجه به سیاست سازمان، اخذ «${o.title}» فقط به‌صورت هم‌نیاز (همراه همان درس در همین ترم) مجاز است.`);
      continue;
    }
    out.softErrors.push({ offeringId: o.id, msg: 'عدم پیش‌نیاز: «' + o.title + '» نیازمند گذرانده‌شدن «' + missing + '» است.' });
  }

  if (out.hardErrors.length) { out.ok = false; return out; }

  // درخواست باز برای همین گروه: ثبت دستی انجام نمی‌شود؛ از طریق تأیید درخواست ثبت می‌گردد
  for (const o of activeOffs) {
    if (pendingBypassOfferingIds.has(o.id)) {
      out.softErrors.push({
        offeringId: o.id,
        msg: 'برای درس «' + o.title + '» درخواست باز بدون رعایت محدودیت دارید؛ پس از تصمیم مدیر گروه یا کارشناس آموزش به‌صورت خودکار ثبت می‌شود.',
      });
    }
  }

  const doWarmup = deps.warmupCapacities ?? warmupCapacities;
  await doWarmup(false);

  const softSet = new Set(out.softErrors.map(s => s.offeringId));
  type SubmitPlan = {
    o: (typeof offs)[number];
    gotSeat: boolean;
    redisSeatTaken: boolean;
    waitlisted: boolean;
    wlPos: number | null;
    excluded: boolean;
    failMessage: string | null;
  };
  // 🛡 ردیف تکراری سبد (offeringId یکسان) نباید دو صندلی claim کند و
  //    enrolledCount را باد کند؛ پیش از claim/درج یکتا می‌شود.
  const plannedOfferingIds = new Set<number>();
  const plans: SubmitPlan[] = activeOffs
    .filter(o => !already.has(o.id) && !softSet.has(o.id))
    .filter(o => {
      if (plannedOfferingIds.has(o.id)) return false;
      plannedOfferingIds.add(o.id);
      return true;
    })
    .map(o => ({ o, gotSeat: false, redisSeatTaken: false, waitlisted: false, wlPos: null, excluded: false, failMessage: null }));

  const doSeat = deps.atomicSeat ?? atomicSeat;
  const doRelease = deps.releaseSeat ?? releaseSeat;
  const doNextWl = deps.nextWaitlistPosition ?? nextWaitlistPosition;
  const doClaim = deps.claimSeats ?? ((ids: number[]) => claimSeatsBatch(D, ids));
  const doFresh = deps.readFresh ?? ((ids: number[]) => readFreshCapacities(D, ids));
  const doCompensate = deps.compensateSeat ?? ((id: number) => compensateSeatDb(D, id));

  const seatCodes = await Promise.all(plans.map(p => doSeat(p.o.id)));
  const fresh = await doFresh(plans.filter((p, i) => seatCodes[i] === -2).map(p => p.o.id));
  plans.forEach((p, i) => {
    const code = seatCodes[i];
    p.redisSeatTaken = code === 1;
    if (code === 1) {
      p.gotSeat = true;
    } else if (code === -2) {
      const f = fresh.get(p.o.id);
      p.gotSeat = !!f && Number(f.enrolled) < Number(f.capacity);
    } else {
      p.gotSeat = false;
    }
    if (!p.gotSeat && (p.o.waitCap ?? 0) > 0) p.waitlisted = true;
  });
  await Promise.all(plans.filter(p => p.waitlisted).map(async p => {
    p.wlPos = await doNextWl(p.o.id).catch(() => null);
  }));

  const claimed = await doClaim(plans.filter(p => !p.waitlisted).map(p => p.o.id));
  for (const p of plans) {
    if (p.waitlisted) continue;
    if (claimed.has(p.o.id)) continue;
    if (p.redisSeatTaken) await doRelease(p.o.id).catch(() => {});
    if ((p.o.waitCap ?? 0) > 0) {
      p.waitlisted = true;
      p.wlPos = await doNextWl(p.o.id).catch(() => null);
    } else {
      p.excluded = true;
      p.failMessage = 'ظرفیت «' + p.o.title + '» تکمیل است.';
    }
  }

  let txError: unknown = null;
  /** ارائه‌هایی که ردیفشان در تراکنش نوشته شد — برای بازشماریِ شمارنده */
  const seatRecountIds: number[] = [];
  let recountedInTx = false;
  try {
    await doRls(userId, async (tx: any) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('enroll:' || ${String(studentId)}))`);
      const debtNow = await tx.execute(sql`select "transactionType", amount from student_ledger where "studentId" = ${studentId}`);
      const balanceNow = ledgerBalance((debtNow.rows ?? []) as { transactionType: string | null; amount: number | string | null }[]);
      if (balanceNow > debtThreshold) {
        throw new Error(`مانده بدهکاری شما (${balanceNow.toLocaleString('fa-IR')} ریال) بیش از حد مجاز (${debtThreshold.toLocaleString('fa-IR')} ریال) است. ابتدا بدهکاری را کاهش دهید.`);
      }
      // 🚫 بازچکِ سیاست پرداخت در لحظهٔ اجرا — اگر بینِ اعتبارسنجی و اجرا پرداخت/شارژی
      //    عوض شده باشد، همین‌جا مسدود می‌شود (race-safe: قبل از هر درجِ ثبت‌نام).
      if (payPolicy !== 'NONE') {
        const stateNow = await evaluateEnrollmentPaymentPolicy({ studentId, termId: term.id, universityId: stu.universityId ?? null });
        if (!stateNow.allowed) {
          throw new Error(stateNow.error ?? 'شرایط مالی انتخاب واحد برقرار نیست.');
        }
      }
      const takenNow = await tx.execute(sql`
        select c.units as units
        from enrollments e
        join course_offerings co on co.id = e."offeringId"
        join courses c on c.id = co."courseId"
        where e."studentId" = ${studentId} and co."termId" = ${term.id}
          and e.status in ('REGISTERED', 'PENDING_COUNCIL')
      `);
      const takenUnits = ((takenNow.rows ?? []) as { units: string | number | null }[])
        .reduce((s, r) => s + parseUnits(r.units), 0);

      // واحد‌های درخواست‌های باز نیز در سقف حساب می‌شوند (در صورت وجود جدول)
      let pendingUnitsNow = 0;
      await tx.execute(sql.raw('SAVEPOINT bypass_units'));
      try {
        const pendNow = await tx.execute(sql`
          select c.units as units
          from enroll_bypass_requests b
          join course_offerings co on co.id = b."offeringId"
          join courses c on c.id = co."courseId"
          where b."studentId" = ${studentId} and co."termId" = ${term.id}
            and b.status in ('PENDING_MANAGER', 'ESCALATED_EXPERT')
        `);
        pendingUnitsNow = ((pendNow.rows ?? []) as { units: string | number | null }[])
          .reduce((s, r) => s + parseUnits(r.units), 0);
      } catch {
        await tx.execute(sql.raw('ROLLBACK TO SAVEPOINT bypass_units')).catch(() => {});
      }
      const takenTotal = takenUnits + pendingUnitsNow;
      if (takenTotal + newUnits > allowedMaxUnits) {
        throw new Error(`سقف مجاز انتخاب واحد طبق آیین‌نامه آموزشی (${allowedMaxUnits} واحد) رعایت نشده است (ثبت‌شدهٔ هم‌زمان: ${takenTotal} + جدید: ${newUnits}).`);
      }
      // ── قیدِ «یک درس، یک بار در هر نیمسال» ──
      // قبلاً یکتایی فقط روی (studentId, offeringId) بود؛ اگر همان درس روی
      // «ارائه»ی دیگری در همان ترم ثبت می‌شد، دو ردیفِ فعال ساخته می‌شد و
      // کارنامه درس را دوبار چاپ می‌کرد. اینجا در سطحِ «درس» جلوگیری می‌کنیم.
      const wantedOfferingIds = plans.filter((p) => !p.excluded).map((p) => p.o.id);
      if (wantedOfferingIds.length > 0) {
        const dupRes = await tx.execute(sql`
          select c.title as title, co."courseId" as cid
          from enrollments e
          join course_offerings co on co.id = e."offeringId"
          join courses c on c.id = co."courseId"
          where e."studentId" = ${studentId}
            and e.status <> 'DROPPED'
            and co."termId" = ${term.id}
            and co."courseId" in (
              select co2."courseId" from course_offerings co2
              where co2.id in (${sql.join(wantedOfferingIds.map((id) => sql`${id}`), sql`, `)})
            )
          limit 1
        `);
        const dup = ((dupRes.rows ?? []) as { title: string | null }[])[0];
        if (dup) {
          throw new Error(
            `درس «${dup.title ?? 'انتخاب‌شده'}» قبلاً در همین نیمسال ثبت شده است؛ ثبتِ دوبارهٔ یک درس در یک نیمسال مجاز نیست.`,
          );
        }
      }

      for (const p of plans) {
        if (p.excluded) continue;
        await tx.execute(sql.raw('SAVEPOINT enroll_sp'));
        try {
          await tx.insert(enrollments)
            .values({
              studentId, offeringId: p.o.id, status: p.waitlisted ? 'WAITLISTED' : 'REGISTERED',
              waitlistPosition: p.waitlisted ? (p.wlPos ?? 1) : null,
              hasAcceptedSameDayExam: acceptSameDayRisk && examSoft.has(p.o.id) ? 1 : 0,
              universityId: stuUni,
            })
            .onConflictDoUpdate({
              target: [enrollments.studentId, enrollments.offeringId],
              set: {
                status: p.waitlisted ? 'WAITLISTED' : 'REGISTERED',
                waitlistPosition: p.waitlisted ? (p.wlPos ?? 1) : null,
                hasAcceptedSameDayExam: acceptSameDayRisk && examSoft.has(p.o.id) ? 1 : 0,
              },
            });
        } catch (e) {
          await tx.execute(sql.raw('ROLLBACK TO SAVEPOINT enroll_sp')).catch(() => {});
          p.failMessage = 'خطا در ثبت «' + p.o.title + '»: ' + String((e as Error)?.message ?? e);
          continue;
        }
        await tx.execute(sql.raw('RELEASE SAVEPOINT enroll_sp')).catch(() => {});
        seatRecountIds.push(Number(p.o.id));
      }
      // ── شمارندهٔ صندلی: از تعریفِ یکتا بازشماری می‌شود، نه +1/−1 دستی ──
      // داخل همان تراکنش تا شمارنده و ردیف‌های ثبت‌نام با هم commit شوند.
      // SAVEPOINT: اگر نقشِ RLS اجازهٔ UPDATE روی course_offerings را ندهد،
      // تراکنش مسموم نشود و بازشماری پس از commit روی اتصال اصلی انجام گیرد.
      if (seatRecountIds.length > 0) {
        await tx.execute(sql.raw('SAVEPOINT seat_recount'));
        try {
          await recountOfferings(seatRecountIds, tx);
          await tx.execute(sql.raw('RELEASE SAVEPOINT seat_recount')).catch(() => {});
          recountedInTx = true;
        } catch {
          await tx.execute(sql.raw('ROLLBACK TO SAVEPOINT seat_recount')).catch(() => {});
        }
      }
      const winners = plans.filter(p => !p.excluded && !p.failMessage);
      if (winners.length > 0) {
        await tx.delete(cart_items).where(and(eq(cart_items.studentId, studentId), inArray(cart_items.offeringId, winners.map(p => p.o.id))));
      }
      await tx.insert(notifications).values({
        userId, eventCode: 'ENROLLMENT_DONE',
        payload: JSON.stringify({
          registered: winners.filter(p => !p.waitlisted).map(p => p.o.title),
          waitlisted: winners.filter(p => p.waitlisted).map(p => p.o.title),
        }),
      });
    });
  } catch (e) {
    txError = e;
  }
  if (txError !== null) {
    const msg = String((txError as Error)?.message ?? txError);
    for (const p of plans) {
      if (!p.excluded && !p.failMessage) p.failMessage = 'خطا در ثبت «' + p.o.title + '»: ' + msg;
    }
  } else if (!recountedInTx && seatRecountIds.length > 0) {
    // بازشماریِ پس از commit (مسیرِ جایگزین وقتی tx اجازهٔ UPDATE نداشت)
    await recountOfferings(seatRecountIds, D).catch(() => {});
  }
  for (const p of plans) {
    if (p.failMessage && !p.excluded && !p.waitlisted) {
      await doCompensate(p.o.id);
      if (p.redisSeatTaken) await doRelease(p.o.id).catch(() => {});
    }
  }
  for (const p of plans) {
    if (p.failMessage) {
      out.hardErrors.push(p.failMessage);
      out.ok = false;
      continue;
    }
    if (!p.waitlisted) {
      out.registered.push(p.o.title);
    } else {
      out.waitlisted.push(p.o.title);
    }
  }

  const notifyDone = deps.notifyEnrollmentDone ?? (async (args: { userId: number; registered: string[]; waitlisted: string[] }) => {
    const { notifyEnrollmentDone } = await import('../telegram-notifications');
    await notifyEnrollmentDone(args);
  });
  try {
    await notifyDone({ userId, registered: out.registered, waitlisted: out.waitlisted });
  } catch {}

  return out;
}
