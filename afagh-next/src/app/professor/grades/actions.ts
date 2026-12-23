/**
 * Server Actions ماژول نمرات استاد (گام ۲ نقشهٔ جراحی)
 *
 * هر تغییر نمره از کلاینت این‌جا می‌آید؛ سرور:
 *   ۱) هویت/نقش را با requireRole(['PROFESSOR']) تأیید می‌کند؛
 *   ۲) مقادیر را اعتبارسنجی می‌کند (بازهٔ ۰..۲۰، سقف بارم، ایزوله‌سازی درس مشترک)؛
 *   ۳) در پایگاه داده ثبت می‌کند (Drizzle ORM) — در دمو با خودترمیمی ردیف‌ها؛
 *   ۴) کش مسیر را revalidate می‌کند تا همهٔ بخش‌ها همگام شوند.
 *
 * قرارداد: هر اکشن state قبلی را می‌گیرد (برای useActionState) و همیشه
 * { ok, ... } برمی‌گرداند — هرگز throw نمی‌کند (قابل مصرف در useActionState).
 */
'use server';

import { and, desc, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { createHash } from 'node:crypto';
import { db } from '@/db';
import {
  course_offerings, courses,
  enrollments,
  grade_appeals,
  grade_submission_otps,
  grade_unfinalize_requests,
  offering_professors,
  users,
} from '@/db/schema';
import { getStaffByUser, isDemoMode, requireRole } from '@/lib/auth';
import { globalCompliance } from '@/lib/compliance-integrations';
import { formatJalaliDateTime, formatJalaliTime } from '@/lib/calendar';
import { assertGradeDeadline, assertMidtermGradeWindow } from '@/lib/grades/finalize-lock';
import { legacyOtpDigest, newOtpCode, otpDigest, otpEqual } from '@/lib/otp';
import { rateLimit } from '@/lib/rateLimit';
import { notifyUserMultichannel, sendSms } from '@/lib/messaging';
import {
  examStudentLabel, examSystemUrl, gradeAppealResolvedText,
} from '@/lib/exam-notification-templates';
import { ensureGradePersistence, resolveStudentRow } from '@/lib/demo-grades-seed';
import { logGradeChange, logBulkGradeChange } from '@/lib/grade-change-log';
import { writeAuditEntry } from '@/lib/audit-writer';
import {
  OBJECTION_AUDIT_ACTIONS,
  buildObjectionAuditDetails,
  validateProfessorReply,
} from '@/lib/grade-objection-core';
import { resolveSamaGradeStatusCode } from '@/lib/resolve-sama-code';
import type { StudentGradeField } from './types';
import {
  COMPONENT_SCORE_COLUMN,
  DEFAULT_RUBRIC,
  EXPLICIT_FINAL_SCORE_FIELD,
  SCORE_FIELDS,
  calculateFinalFromComponents,
  isComponentScoreField,
  isExplicitFinalScoreField,
  rubricFieldMax,
  type ComponentScores,
} from './grades-core';

// ─────────────────────────────────────────────────────────────────────────────
// انواع
// ─────────────────────────────────────────────────────────────────────────────

export interface SaveGradeState {
  ok: boolean;
  message?: string;
  error?: string;
  persisted?: boolean;
  savedAt?: string;
}

export interface SaveGradePayload {
  offeringId: number;
  offeringCode: string;
  offeringTitle: string;
  offeringUnits: number;
  termTitle: string;
  studentId: number;        // شناسه در دادهٔ پیش‌نمایش
  studentCode: string;
  fullName: string;
  entryYear: number;
  field: StudentGradeField | typeof EXPLICIT_FINAL_SCORE_FIELD;
  value: number | null;     // null = پاک کردن
  rubricMax: number;        // سقف بارم همان فیلد (برای اعتبارسنجی سمت سرور)
  coTaughtRole?: 'THEORY' | 'LAB'; // نقش فعلی استاد در درس مشترک
  isCoTaught: boolean;
}

function fail(err: unknown): SaveGradeState {
  return { ok: false, error: (err as Error)?.message || 'خطای ناشناختهٔ سرور.' };
}

function invalid(message: string): SaveGradeState {
  return { ok: false, error: message };
}

/** ستون‌های جزء نمره در یک ردیف enrollments (همه numeric ⇒ رشته یا NULL) */
type EnrollmentComponentRow = {
  midtermScore: string | null;
  finalExamScore: string | null;
  homeworkScore: string | null;
  participationScore: string | null;
  theoryProfScore: string | null;
  labProfScore: string | null;
  practicalScore: string | null;
};

/**
 * نگاشت ردیف دیتابیس به هفت جزء نمره (منبع واحد برای هر دو مسیر بازمحاسبه).
 * NULL/نامعتبر ⇒ undefined؛ همان قراردادی که calculateFinalScore با «صفر»
 * رفتار می‌کند.
 */
function componentsOf(row: EnrollmentComponentRow): ComponentScores {
  const num = (v: string | null): number | undefined => {
    if (v === null || v === '') return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };
  return {
    midtermScore: num(row.midtermScore),
    finalExamScore: num(row.finalExamScore),
    homeworkScore: num(row.homeworkScore),
    participationScore: num(row.participationScore),
    theoryProfScore: num(row.theoryProfScore),
    labProfScore: num(row.labProfScore),
    practicalScore: num(row.practicalScore),
  };
}

/**
 * نسبت‌های سروریِ درس مشترک (از serverCoTeach) → زمینهٔ محاسبهٔ نمرهٔ نهایی.
 * برای درس تک‌استادی null برمی‌گردد (جمع بارم).
 */
function ratiosOf(co: {
  isCoTaught: boolean;
  theoryWeightRatio?: number;
  labWeightRatio?: number;
}): { theoryWeightRatio: number; labWeightRatio: number } | null {
  if (!co.isCoTaught || co.theoryWeightRatio === undefined) return null;
  return {
    theoryWeightRatio: co.theoryWeightRatio,
    labWeightRatio: co.labWeightRatio ?? 1 - co.theoryWeightRatio,
  };
}

function mergedTargets(payload: { offeringId: number; memberOfferingIds?: number[] }): number[] {
  return [...new Set([Number(payload.offeringId), ...((payload.memberOfferingIds ?? []).map(Number))])];
}

async function memberOwnershipOk(staffId: number, targets: number[]): Promise<boolean> {
  if (targets.length === 0) return false;
  const offs = await db
    .select({ id: course_offerings.id, professorId: course_offerings.professorId })
    .from(course_offerings)
    .where(inArray(course_offerings.id, targets));
  if (offs.length !== targets.length) return false;
  const coRows = await db
    .select({ offeringId: offering_professors.offeringId })
    .from(offering_professors)
    .where(and(inArray(offering_professors.offeringId, targets), eq(offering_professors.staffId, staffId)));
  const coSet = new Set(coRows.map(r => r.offeringId));
  return offs.every(o => o.professorId === staffId || coSet.has(o.id));
}

/**
 * نقش/وضعیت درس مشترک از پایگاه داده (مرجع — نه ادعای کلاینت).
 * نگاشت نقش از professor-data.ts: ‏PRACTICAL/LAB → بخش عملی، بقیه → تئوری.
 * درس مشترک = حداقل دو ردیف در offering_professors (همان قاعدهٔ coTaughtPartners).
 *
 * نسبت‌های وزنی هم از همین پرس‌وجو (sharePercentage) ساخته می‌شوند تا هر دو
 * مسیر بازمحاسبهٔ نمرهٔ نهایی (ثبت جزء و دکمهٔ صریح محاسبه) دقیقاً یک منبع
 * داشته باشند: سهم استاد با بیشترین درصد = سهم تئوری، باقی = سهم عملی
 * (همان تعریفِ page.tsx در ساخت coTaughtDetails).
 */
async function serverCoTeach(
  offeringId: number,
  staffId: number,
): Promise<{
  isCoTaught: boolean;
  role?: 'THEORY' | 'LAB';
  theoryWeightRatio?: number;
  labWeightRatio?: number;
}> {
  const rows = await db
    .select({
      staffId: offering_professors.staffId,
      role: offering_professors.role,
      sharePercentage: offering_professors.sharePercentage,
    })
    .from(offering_professors)
    .where(eq(offering_professors.offeringId, offeringId));
  if (rows.length < 2) return { isCoTaught: false };
  const mine = rows.find(r => r.staffId === staffId);
  const role = mine && (mine.role === 'PRACTICAL' || mine.role === 'LAB') ? 'LAB' as const : 'THEORY' as const;
  const lead = rows.slice().sort((a, b) => Number(b.sharePercentage ?? 0) - Number(a.sharePercentage ?? 0))[0];
  const theoryWeightRatio = Math.max(0, Math.min(1, Number(lead?.sharePercentage ?? 0) / 100));
  const labWeightRatio = Math.max(0, Math.min(1, 1 - theoryWeightRatio));
  return { isCoTaught: true, role, theoryWeightRatio, labWeightRatio };
}

// ─────────────────────────────────────────────────────────────────────────────
// ذخیرهٔ یک نمره (با پس‌زمینهٔ غیرمزاحم — بدون قفل UI)
// ─────────────────────────────────────────────────────────────────────────────

export async function saveGradeAction(
  _prev: SaveGradeState,
  payload: SaveGradePayload
): Promise<SaveGradeState> {
  try {
    const user = await requireRole(['PROFESSOR']);
    const me = await getStaffByUser(user.id);
    if (!me) return invalid('پروندهٔ هیئت علمی یافت نشد.');

    // 🔒 مالکیت: فقط استادِ خودِ ارائه می‌تواند نمره ثبت کند (همان الگوی submitTemporaryAction)
    if (!(await memberOwnershipOk(me.id, [payload.offeringId]))) return invalid('شما استاد مسئول این درس نیستید.');

    // 🔒 مهلت ثبت نمره (مهلت اختصاصی ارائه یا مهلت ترم — مقایسه در SQL)
    const deadline = await assertGradeDeadline(payload.offeringId);
    if (!deadline.ok) return invalid(deadline.error!);
    if (payload.field === 'midtermScore') {
      const midtermWindow = await assertMidtermGradeWindow(payload.offeringId);
      if (!midtermWindow.ok) return invalid(midtermWindow.error!);
    }

    // 🔒 قفل نهایی: پس از finalize هیچ ویرایشی از این مسیر مجاز نیست.
    // بازگشایی فقط توسط مدیر انجام می‌شود (قلاب آینده: اکشن unfinalize مخصوص ADMIN که
    // gradesFinalizedAt را پاک می‌کند — این‌جا فقط رد می‌کنیم، UI بازگشایی ساخته نمی‌شود).
    const [offeringLock] = await db
      .select({ gradesFinalizedAt: course_offerings.gradesFinalizedAt })
      .from(course_offerings)
      .where(eq(course_offerings.id, payload.offeringId))
      .limit(1);
    if (offeringLock?.gradesFinalizedAt) {
      return invalid('نمرات این ارائه نهایی شده است؛ تغییر فقط با بازگشایی توسط مدیر.');
    }

    // ۱) اعتبارسنجی فیلد
    // هفت جزء نمره + فیلد صریح «نمرهٔ نهایی» (calculatedFinalScore).
    // هر چیز دیگری رد می‌شود؛ پس هیچ رشتهٔ دلخواهی به ستون دیتابیس نمی‌رسد.
    if (!isComponentScoreField(payload.field) && !isExplicitFinalScoreField(payload.field) && !SCORE_FIELDS.includes(payload.field as StudentGradeField)) {
      return invalid('فیلد نمره نامعتبر است.');
    }

    // ۲) اعتبارسنجی عددی: سقف سخت ۰..۲۰.
    // ⚠️ سقف بارم (payload.rubricMax) فقط راهنمای UI است و برای مجوز استفاده نمی‌شود:
    // هیچ جدول بارم سمت سرور وجود ندارد (بارم فقط در DEFAULT_RUBRIC کلاینت است)، پس
    // سرور فقط سقف ۰..۲۰ را اعمال می‌کند. ایزوله‌سازی درس مشترک پایین‌تر از روی
    // نقش پایگاه داده (offering_professors.role) اعمال می‌شود.
    if (payload.value === null) {
      // پاک‌سازی نمره مجاز است
    } else if (!Number.isFinite(payload.value) || payload.value < 0 || payload.value > 20) {
      return invalid('نمره باید بین ۰ تا ۲۰ باشد.');
    }
    // در درس مشترک: ایزوله‌سازی از روی مرجع سرور (نه ادعای کلاینت).
    // ادعای کلاینت فقط می‌تواند محدودیت را بیشتر کند، نه کمتر (تضعیف ممنوع).
    const serverCo = await serverCoTeach(payload.offeringId, me.id);
    const effectiveCoTaught = serverCo.isCoTaught || payload.isCoTaught;
    const effectiveRole = serverCo.role ?? payload.coTaughtRole;
    if (effectiveCoTaught) {
      if (effectiveRole === 'THEORY' && payload.field === 'labProfScore') {
        return invalid('دسترسی: استاد بخش تئوری اجازهٔ تغییر نمرهٔ عملی را ندارد.');
      }
      if (effectiveRole === 'LAB' && payload.field === 'theoryProfScore') {
        return invalid('دسترسی: استاد بخش عملی اجازهٔ تغییر نمرهٔ تئوری را ندارد.');
      }
    }

    // ۳) تضمین ردیف‌های پایه (فقط دمو) — در production داده‌ها seed هستند
    await ensureGradePersistence({
      offeringId: payload.offeringId,
      offeringCode: payload.offeringCode,
      offeringTitle: payload.offeringTitle,
      offeringUnits: payload.offeringUnits,
      termTitle: payload.termTitle,
      professorStaffId: me.id,
      students: [{
        studentId: payload.studentId,
        studentCode: payload.studentCode,
        fullName: payload.fullName,
        entryYear: payload.entryYear,
      }],
    });

    // ۴) ثبت در enrollments — فقط روی ردیفِ ثبت‌نامِ موجود همان دانشجو
    const row = await resolveStudentRow(payload.offeringId, payload.studentCode);
    if (!row) {
      // شاملِ ارائهٔ بدون دانشگاه (resolveStudentRow به‌صورت fail-closed null می‌دهد)
      return invalid('دانشجو با این کد دانشجویی در دانشگاه این ارائه یافت نشد؛ ثبت نمره ممکن نیست.');
    }
    if (!row.enrollment) {
      return invalid('این دانشجو در این ارائه ثبت‌نام نکرده است؛ ثبت نمره ممکن نیست.');
    }
    if (row.enrollment.status === 'DROPPED' || row.enrollment.status === 'REJECTED') {
      return invalid('ثبت‌نام این دانشجو در این ارائه حذف یا رد شده است؛ ثبت نمره ممکن نیست.');
    }
    if (row.enrollment.gradeStatus === 'FINALIZED') {
      return invalid('نمرهٔ این دانشجو قطعی شده است؛ برای تغییر آن درخواست بازگشایی ثبت کنید.');
    }

    // 🔒 قفل نمرهٔ نهایی‌شده در سطح ارائه: این اکشن پیش‌تر با
    //    `onConflictDoUpdate` ردیف را DRAFT می‌کرد، یعنی استاد می‌توانست
    //    نمرهٔ قطعیِ تأییدشده را خودش برگرداند. حالا فقط با درخواست
    //    بازگشاییِ تأییدشده ممکن است.
    {
      const { assertGradeWriteAllowed } = await import('@/lib/grades/finalize-lock');
      const gate = await assertGradeWriteAllowed(payload.offeringId);
      if (!gate.ok) return invalid(gate.error!);
    }

    const storedValue = payload.value === null ? null : String(Number(payload.value.toFixed(2)));
    // ⚠️ هیچ insert/onConflictDoUpdateای این‌جا نیست: insert می‌توانست ردیفِ
    //    حذف‌شده را زنده کند یا (با کد دانشجوی هم‌کد) ردیف دانشجوی دیگری را
    //    بازنویسی کند. فقط به‌روزرسانیِ ردیفِ ثبت‌نامِ همان دانشجو توسط id.
    if (isComponentScoreField(payload.field)) {
      // ── مسیر «جزء نمره» ──
      // ۱) اجزای فعلی همان ردیف را می‌خوانیم (یک SELECT) تا بتوانیم بدون
      //    دو رفت‌وبرگشت، نمرهٔ نهایی را از «همهٔ» اجزا بازمحاسبه کنیم.
      const [existing] = await db
        .select({
          gradeValue: enrollments.gradeValue,
          gradeStatus: enrollments.gradeStatus,
          midtermScore: enrollments.midtermScore,
          finalExamScore: enrollments.finalExamScore,
          homeworkScore: enrollments.homeworkScore,
          participationScore: enrollments.participationScore,
          theoryProfScore: enrollments.theoryProfScore,
          labProfScore: enrollments.labProfScore,
          practicalScore: enrollments.practicalScore,
        })
        .from(enrollments)
        .where(eq(enrollments.id, row.enrollment.id))
        .limit(1);
      if (!existing) return invalid('ردیف ثبت‌نام این دانشجو یافت نشد؛ ثبت نمره ممکن نیست.');

      // ۲) مقدار ذخیره‌شدهٔ همین فیلد را با اجزای بارگذاری‌شده ادغام می‌کنیم.
      //    پاک‌سازی (null) یعنی جزء غایب ⇒ مثل calculateFinalScore، صفر.
      const components = componentsOf(existing);
      components[payload.field] = storedValue === null ? undefined : Number(storedValue);

      // ۳) بازمحاسبه با همان تابع مشترک و نسبت‌های سروری (serverCo بالاتر
      //    از خودِ offering_professors خوانده شد؛ هیچ مقداری از کلاینت نیست).
      const finalValue = calculateFinalFromComponents(components, {
        rubric: DEFAULT_RUBRIC,
        coTaughtRatios: ratiosOf(serverCo),
      });
      const finalGradeValue = String(Number(finalValue.toFixed(2)));

      // ۴) جزء + نمرهٔ بازمحاسبه‌شده در یک UPDATE اتمی؛ وضعیت همیشه DRAFT.
      const column = COMPONENT_SCORE_COLUMN[payload.field];
      // کلید پویا با نگاشت ثابتِ COMPONENT_SCORE_COLUMN ساخته می‌شود؛ cast فقط
      // برای این است که Drizzle کلید محاسبه‌شده را به ستون همان جدول نسبت دهد.
      const componentPatch = {
        [column]: storedValue,
        gradeValue: finalGradeValue,
        gradeStatus: 'DRAFT',
      } as Partial<Record<keyof typeof COMPONENT_SCORE_COLUMN, string | null>> & {
        gradeValue: string;
        gradeStatus: string;
      };
      await db
        .update(enrollments)
        .set(componentPatch)
        .where(eq(enrollments.id, row.enrollment.id));

      await logGradeChange({
        enrollmentId: row.enrollment.id, studentId: row.student.id, offeringId: payload.offeringId,
        action: 'DRAFT',
        oldGradeValue: existing.gradeValue, newGradeValue: finalGradeValue,
        oldGradeStatus: existing.gradeStatus, newGradeStatus: 'DRAFT',
        reason: `ثبت جزء نمره (${payload.field}) و بازمحاسبهٔ نمرهٔ نهایی از اجزا`,
        actorUserId: user.id, actorRole: 'PROFESSOR',
      });
    } else {
      // ── مسیر «نمرهٔ نهاییِ صریح» ──
      // رفتار امروز بدون تغییر: gradeValue + DRAFT (هرگز FINALIZED از این مسیر).
      await db
        .update(enrollments)
        .set({ gradeValue: storedValue, gradeStatus: 'DRAFT' })
        .where(eq(enrollments.id, row.enrollment.id));

      // ثبت تکی در audit log
      await logGradeChange({
        enrollmentId: row.enrollment.id, studentId: row.student.id, offeringId: payload.offeringId,
        action: 'DRAFT', newGradeValue: storedValue, newGradeStatus: 'DRAFT',
        actorUserId: user.id, actorRole: 'PROFESSOR',
      });
    }

    // ۵) همگام‌سازی کش
    revalidatePath('/professor/grades');

    return {
      ok: true,
      persisted: true,
      savedAt: formatJalaliTime(new Date(), { seconds: true }),
    };
  } catch (err) {
    return fail(err);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// ثبت موقت نمرات (رویت توسط دانشجو + مهلت اعتراض)
// ─────────────────────────────────────────────────────────────────────────────

export async function submitTemporaryAction(
  _prev: SaveGradeState,
  payload: { offeringId: number; offeringCode: string; offeringTitle: string; offeringUnits: number; termTitle: string; professorRank: string; memberOfferingIds?: number[] }
): Promise<SaveGradeState> {
  try {
    const user = await requireRole(['PROFESSOR']);
    const me = await getStaffByUser(user.id);
    if (!me) return invalid('پروندهٔ هیئت علمی یافت نشد.');

    const targets = mergedTargets(payload);
    if (!(await memberOwnershipOk(me.id, targets))) return invalid('شما استاد مسئول این درس نیستید.');

    // 🔒 مهلت ثبت نمره (مهلت اختصاصی ارائه یا مهلت ترم — مقایسه در SQL)
    const deadline = await assertGradeDeadline(payload.offeringId);
    if (!deadline.ok) return invalid(deadline.error!);

    // 🔒 قفل نهایی: ثبت موقت مجدد روی ارائهٔ نهایی‌شده ممنوع است (همان قاعدهٔ saveGradeAction).
    // تغییر نمرهٔ نهایی‌شده فقط از مسیر دومرحله‌ای درخواست بازگشایی (unfinalize) می‌گذرد.
    const finalizedLocks = await db
      .select({ id: course_offerings.id, gradesFinalizedAt: course_offerings.gradesFinalizedAt })
      .from(course_offerings)
      .where(inArray(course_offerings.id, targets));
    if (finalizedLocks.some(l => l.gradesFinalizedAt)) {
      return invalid('نمرات این ارائه نهایی شده است؛ ثبت موقت مجدد فقط با بازگشایی توسط مدیر (درخواست بازگشایی) امکان‌پذیر است.');
    }

    await ensureGradePersistence({
      offeringId: payload.offeringId,
      offeringCode: payload.offeringCode,
      offeringTitle: payload.offeringTitle,
      offeringUnits: payload.offeringUnits,
      termTitle: payload.termTitle,
      professorStaffId: me.id,
      students: [],
    });

    await db
      .update(course_offerings)
      .set({ gradesTemporaryAt: new Date() })
      .where(inArray(course_offerings.id, targets));

    // 🔒 ردیف‌های FINALIZED هرگز نباید به TEMPORARY تنزل یابند؛ فقط برای
    //    ردیف‌های غیرقطعی به‌روزرسانی می‌شود و تعدادِ رد‌شده گزارش می‌شود.
    const finalizedRows = await db
      .select({ id: enrollments.id })
      .from(enrollments)
      .where(and(
        inArray(enrollments.offeringId, targets),
        eq(enrollments.gradeStatus, 'FINALIZED'),
      ));
    const skipped = finalizedRows.length;

    await db
      .update(enrollments)
      .set({ gradeStatus: 'TEMPORARY' })
      .where(and(
        inArray(enrollments.offeringId, targets),
        ne(enrollments.gradeStatus, 'FINALIZED'),
      ));

    for (const id of targets) {
      await logBulkGradeChange(id, 'TEMPORARY', user.id, 'PROFESSOR', 'ثبت موقت نمرات توسط استاد');
    }

    revalidatePath('/professor/grades');
    const skippedNote = skipped > 0
      ? `؛ ${skipped.toLocaleString('fa-IR')} ردیف قطعی‌شده بدون تغییر ماند`
      : '';
    return { ok: true, persisted: true, message: `ثبت موقت نمرات انجام شد${skippedNote}.` };
  } catch (err) {
    return fail(err);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// محاسبهٔ صریح نمرهٔ نهایی از اجزای ذخیره‌شده (بدون بازمحاسبهٔ خودکار)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * بازمحاسبهٔ صریح (دستی) نمرهٔ نهایی از اجزای ذخیره‌شده و نوشتن آن در
 * `gradeValue` با وضعیت DRAFT.
 *
 * این اکشن با کلیک استاد روی «محاسبهٔ نمرهٔ نهایی از اجزا» اجرا می‌شود.
 * مسیر ثبت هر جزء (saveGradeAction) هم با «همان» تابع خالص
 * calculateFinalFromComponents بازمحاسبه را انجام می‌دهد؛ این اکشن برای
 * بازمحاسبهٔ دستی/ترمیمی پس از ویرایش‌های مستقیم داده باقی می‌ماند.
 * نسبت‌های درس مشترک در هر دو مسیر از پایگاه داده خوانده می‌شوند و هرگز
 * از کلاینت گرفته نمی‌شوند.
 */
export async function computeFinalFromComponentsAction(
  offeringId: number,
  studentCode: string,
): Promise<SaveGradeState> {
  try {
    const user = await requireRole(['PROFESSOR']);
    const me = await getStaffByUser(user.id);
    if (!me) return invalid('پروندهٔ هیئت علمی یافت نشد.');

    // 🔒 مالکیت (همان قاعدهٔ saveGradeAction)
    if (!(await memberOwnershipOk(me.id, [offeringId]))) return invalid('شما استاد مسئول این درس نیستید.');

    // 🔒 مهلت ثبت نمره
    const deadline = await assertGradeDeadline(offeringId);
    if (!deadline.ok) return invalid(deadline.error!);

    // 🔒 قفل نهایی در سطح ارائه
    const [offeringLock] = await db
      .select({ gradesFinalizedAt: course_offerings.gradesFinalizedAt })
      .from(course_offerings)
      .where(eq(course_offerings.id, offeringId))
      .limit(1);
    if (offeringLock?.gradesFinalizedAt) {
      return invalid('نمرات این ارائه نهایی شده است؛ تغییر فقط با بازگشایی توسط مدیر.');
    }

    const row = await resolveStudentRow(offeringId, studentCode);
    if (!row) {
      return invalid('دانشجو با این کد دانشجویی در دانشگاه این ارائه یافت نشد؛ محاسبهٔ نمره ممکن نیست.');
    }
    if (!row.enrollment) {
      return invalid('این دانشجو در این ارائه ثبت‌نام نکرده است؛ محاسبهٔ نمره ممکن نیست.');
    }
    if (row.enrollment.status === 'DROPPED' || row.enrollment.status === 'REJECTED') {
      return invalid('ثبت‌نام این دانشجو در این ارائه حذف یا رد شده است؛ محاسبهٔ نمره ممکن نیست.');
    }
    // 🔒 قفل ردیف: نمرهٔ قطعی هرگز از این مسیر بازنویسی نمی‌شود.
    if (row.enrollment.gradeStatus === 'FINALIZED') {
      return invalid('نمرهٔ این دانشجو قطعی شده است؛ برای تغییر آن درخواست بازگشایی ثبت کنید.');
    }

    // 🔒 همان گیت مرکزی نوشتنِ نمرهٔ نهایی‌شده
    {
      const { assertGradeWriteAllowed } = await import('@/lib/grades/finalize-lock');
      const gate = await assertGradeWriteAllowed(offeringId);
      if (!gate.ok) return invalid(gate.error!);
    }

    const [stored] = await db
      .select({
        id: enrollments.id,
        gradeValue: enrollments.gradeValue,
        gradeStatus: enrollments.gradeStatus,
        midtermScore: enrollments.midtermScore,
        finalExamScore: enrollments.finalExamScore,
        homeworkScore: enrollments.homeworkScore,
        participationScore: enrollments.participationScore,
        theoryProfScore: enrollments.theoryProfScore,
        labProfScore: enrollments.labProfScore,
        practicalScore: enrollments.practicalScore,
      })
      .from(enrollments)
      .where(eq(enrollments.id, row.enrollment.id))
      .limit(1);
    if (!stored) return invalid('ردیف ثبت‌نام این دانشجو یافت نشد؛ محاسبهٔ نمره ممکن نیست.');

    const components = componentsOf(stored);

    // نسبت‌های درس مشترک و نقش، از همان helper سروریِ saveGradeAction
    // (offering_professors.sharePercentage — هرگز از کلاینت).
    const co = await serverCoTeach(offeringId, me.id);
    const isCoTaught = co.isCoTaught;
    const role: 'THEORY' | 'LAB' = co.role ?? 'THEORY';

    // الزام حداقل جزء کلیدی: بدون آن، «نمرهٔ صفر» ثبت می‌شد.
    if (isCoTaught && role === 'THEORY' && components.theoryProfScore === undefined) {
      return invalid('نمرهٔ بخش تئوری این دانشجو ثبت نشده است؛ ابتدا آن را وارد کنید.');
    }
    if (isCoTaught && role === 'LAB' && components.labProfScore === undefined) {
      return invalid('نمرهٔ بخش عملی این دانشجو ثبت نشده است؛ ابتدا آن را وارد کنید.');
    }
    if (!isCoTaught && [
      components.midtermScore, components.finalExamScore, components.homeworkScore,
      components.participationScore, components.practicalScore,
    ].every(v => v === undefined)) {
      return invalid('هیچ جزئی از نمره برای این دانشجو ثبت نشده است؛ ابتدا اجزا را وارد کنید.');
    }

    // همان تابع مشترک با saveGradeAction (بدون فرمول موازی)
    const finalValue = calculateFinalFromComponents(components, {
      rubric: DEFAULT_RUBRIC,
      coTaughtRatios: ratiosOf(co),
    });
    const gradeValue = String(Number(finalValue.toFixed(2)));

    // ✅ نوشتن صریح نمرهٔ نهایی به‌صورت پیش‌نویس (هرگز FINALIZED از این مسیر)
    await db
      .update(enrollments)
      .set({ gradeValue, gradeStatus: 'DRAFT' })
      .where(eq(enrollments.id, stored.id));

    await logGradeChange({
      enrollmentId: stored.id,
      studentId: row.student.id,
      offeringId,
      action: 'DRAFT',
      oldGradeValue: stored.gradeValue,
      newGradeValue: gradeValue,
      oldGradeStatus: stored.gradeStatus,
      newGradeStatus: 'DRAFT',
      reason: 'محاسبهٔ نمرهٔ نهایی از اجزا (اقدام صریح استاد)',
      actorUserId: user.id,
      actorRole: 'PROFESSOR',
    });

    revalidatePath('/professor/grades');

    const shown = finalValue.toLocaleString('fa-IR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return {
      ok: true,
      persisted: true,
      message: `نمرهٔ نهایی از اجزا محاسبه شد: ${shown} از ۲۰ (پیش‌نویس — برای قطعی‌شدن باید با OTP نهایی شود).`,
      savedAt: formatJalaliTime(new Date(), { seconds: true }),
    };
  } catch (err) {
    return fail(err);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// قفل قطعی نمرات با OTP (تماس با grade_submission_otps)
// ─────────────────────────────────────────────────────────────────────────────

/** درخواست صدور کد OTP — کد واقعی تصادفی؛ فقط هش SHA-256 ذخیره می‌شود + پیامک واقعی */
export async function requestFinalizeOtpAction(
  _prev: SaveGradeState,
  payload: { offeringId: number; memberOfferingIds?: number[] }
): Promise<SaveGradeState & { sent?: boolean; demoOtp?: string }> {
  try {
    const user = await requireRole(['PROFESSOR']);
    const me = await getStaffByUser(user.id);
    if (!me) return invalid('پروندهٔ هیئت علمی یافت نشد.');

    // 🔒 مالکیت: فقط استادِ خودِ ارائه می‌تواند کد بگیرد
    const [off] = await db.select({ professorId: course_offerings.professorId })
      .from(course_offerings).where(eq(course_offerings.id, payload.offeringId)).limit(1);
    if (!off) return invalid('ارائهٔ درس یافت نشد.');
    if (off.professorId !== me.id) return invalid('شما استاد مسئول این درس نیستید.');
    const extraMembers = (payload.memberOfferingIds ?? []).map(Number).filter(id => id !== Number(payload.offeringId));
    if (extraMembers.length > 0 && !(await memberOwnershipOk(me.id, extraMembers))) {
      return invalid('شما استاد مسئول این درس نیستید.');
    }

    // 🔒 سقف صدور: ۳ کد در ۱۵ دقیقه به‌ازای هر (استاد + ارائه) — ضد اسپم و
    //    ضد حملهٔ حدسِ کد روی پیامک. پیش از این هیچ محدودیتی نبود.
    const rl = await rateLimit(`gradeotp:issue:${me.id}:${payload.offeringId}`, 3, 15 * 60);
    if (!rl.ok) {
      return invalid('تعداد درخواست کد بیش از حد مجاز است. چند دقیقهٔ دیگر دوباره تلاش کنید.');
    }

    // 🔐 کد ۶ رقمی با HMAC فلفل‌دار + بافت یکتا (پیش از این: ۵ رقمی با
    //    sha256 ساده ⇒ با یک خواندن از دیتابیس/بکاپ در چند میلی‌ثانیه شکسته می‌شد
    //    و قفل نهایی نمره قابل جعل بود).
    const code = newOtpCode();
    const hash = otpDigest(code, `grade:${me.id}:${payload.offeringId}`);
    // هر کد قبلیِ مصرف‌نشده باطل می‌شود (کد تازه جایگزین می‌شود)
    await db
      .delete(grade_submission_otps)
      .where(and(eq(grade_submission_otps.staffId, me.id), eq(grade_submission_otps.offeringId, payload.offeringId)));
    await db
      .insert(grade_submission_otps)
      .values({
        staffId: me.id,
        offeringId: payload.offeringId,
        otpHash: hash,
        expiresAt: new Date(Date.now() + 5 * 60 * 1000),
      })
      .onConflictDoNothing();

    // پیامک واقعی از طریق سرویس‌دهندهٔ پیکربندی‌شده (Kavenegar/SMS.ir/…)
    const [u] = await db.select({ mobile: users.mobile }).from(users).where(eq(users.id, user.id)).limit(1);
    const otpText = `کد تأیید قفل نهایی نمرات (آفاق): ${code} — تا ۵ دقیقه معتبر است.`;
    if (u?.mobile) await sendSms(u.mobile, otpText).catch(() => { /* SMS خاموش/خاموش — ادامه به messenger */ });
    // علاوه بر SMS، از کانال پیام‌رسان متصل استاد (سروش/بله/…) هم بفرست
    await notifyUserMultichannel({ userId: user.id, eventCode: 'GRADE_FINALIZE_OTP', text: otpText, channels: ['SOROUSH', 'BALE', 'EITAA', 'TELEGRAM'] }).catch(() => { /* messenger خاموش */ });

    // در دمو کد در پاسخ برمی‌گردد تا بدون پیامک هم تست شود
    return { ok: true, sent: true, demoOtp: isDemoMode() ? code : undefined };
  } catch (err) {
    return fail(err);
  }
}

/** قفل نهایی نمرات — تأیید OTP از جدول (هش) + مالکیت درس + هش زنجیره‌ای واقعی نمرات */
export async function finalizeSignedAction(
  _prev: SaveGradeState,
  payload: { offeringId: number; otp: string; code: string; groupNo: number; memberOfferingIds?: number[] }
): Promise<SaveGradeState> {
  try {
    const user = await requireRole(['PROFESSOR']);
    const me = await getStaffByUser(user.id);
    if (!me) return invalid('پروندهٔ هیئت علمی یافت نشد.');

    // 🔒 مالکیت درس
    const [off] = await db.select({ professorId: course_offerings.professorId })
      .from(course_offerings).where(eq(course_offerings.id, payload.offeringId)).limit(1);
    if (!off) return invalid('ارائهٔ درس یافت نشد.');
    if (off.professorId !== me.id) return invalid('شما استاد مسئول این درس نیستید.');
    const targets = mergedTargets(payload);
    const extraMembers = targets.filter(id => id !== Number(payload.offeringId));
    if (extraMembers.length > 0 && !(await memberOwnershipOk(me.id, extraMembers))) {
      return invalid('شما استاد مسئول این درس نیستید.');
    }

    // 🔒 مهلت ثبت نمره (مهلت اختصاصی ارائه یا مهلت ترم — مقایسه در SQL)
    const deadline = await assertGradeDeadline(payload.offeringId);
    if (!deadline.ok) return invalid(deadline.error!);

    // 🔒 بررسی OTP: هش کد ورودی باید با ردیف فعالِ استفاده‌نشده و غیرمنقضی یکی باشد
    const [row] = await db.select().from(grade_submission_otps)
      .where(and(
        eq(grade_submission_otps.staffId, me.id),
        eq(grade_submission_otps.offeringId, payload.offeringId),
        eq(grade_submission_otps.isUsed, 0),
      ))
      .orderBy(desc(grade_submission_otps.id)).limit(1);
    if (!row) return invalid('کد تأییدی فعالی وجود ندارد؛ دوباره درخواست کد بدهید.');
    if (new Date(row.expiresAt).getTime() < Date.now()) return invalid('کد تأیید منقضی شده است؛ کد جدید بگیرید.');
    if (row.lockedAt) return invalid('به دلیل تلاش‌های ناموفق، درخواست امضا قفل شده است.');

    // 🔐 مقایسهٔ HMAC با زمان-ثابت + پذیرش هشِ قدیمیِ در‌جریان
    //    (پیش از این: sha256 ساده با `!==` — هم قابل‌معکوس، هم oracle زمانی).
    const inputHash = otpDigest(payload.otp, `grade:${me.id}:${payload.offeringId}`);
    const legacyHash = legacyOtpDigest(payload.otp);
    if (!otpEqual(inputHash, row.otpHash) && !otpEqual(legacyHash, row.otpHash)) {
      const attempts = (row.attempts ?? 0) + 1;
      await db.update(grade_submission_otps).set({ attempts, lockedAt: attempts >= 5 ? new Date() : null }).where(eq(grade_submission_otps.id, row.id));
      return invalid(`کد تأیید نادرست است. (تلاش ${attempts} از ۵)`);
    }
    await db.update(grade_submission_otps).set({ isUsed: 1 }).where(eq(grade_submission_otps.id, row.id));

    // 🔒 هش زنجیره‌ای واقعی: از خودِ نمرات ذخیره‌شده (ضد دستکاری)
    const grades = await db
      .select({ id: enrollments.id, offeringId: enrollments.offeringId, studentId: enrollments.studentId, gradeValue: enrollments.gradeValue, gradeStatus: enrollments.gradeStatus, samaGradeStatusCode: enrollments.samaGradeStatusCode })
      .from(enrollments)
      .where(inArray(enrollments.offeringId, targets))
      .orderBy(enrollments.offeringId, enrollments.studentId);
    const now = new Date();

    // مادهٔ ۷: اعمال نمرهٔ صفر پیش از ساخت هش زنجیرهای، تا زنجیره با نمرهٔ
    // ذخیرهشده یکسان بماند (تغییر نمره بعد از هش، راستیآزمایی را میشکست).
    const absencePolicy = await globalCompliance().catch(() => null);
    if (absencePolicy?.absence_auto_zero && grades.length > 0) {
      const penaltyRows = await db
        .select({ id: enrollments.id, absencePenalty: enrollments.absencePenalty })
        .from(enrollments)
        .where(inArray(enrollments.id, grades.map(g => g.id)));
      const penalized = new Set(penaltyRows.filter(r => Number(r.absencePenalty) === 1).map(r => r.id));
      for (const g of grades) {
        if (penalized.has(g.id)) (g as { gradeValue: string | null }).gradeValue = '0';
      }
    }
    // 🔒 کامل بودن: نهایی‌سازیِ ردیفِ بدون نمره/کد وضعیت، نمرهٔ ناقص را مهرِ
    //    قطعی می‌زند و بعد از آن فقط با بازگشایی اصلاح می‌شود. این بررسی پس از
    //    اعمال سیاست صفرِ غیبت انجام می‌شود تا ردیف‌های مشمول مادهٔ ۷ مسدود نشوند.
    const incomplete = grades.filter(g => {
      const hasNumericGrade = g.gradeValue !== null && g.gradeValue !== ''
        && Number.isFinite(Number(g.gradeValue));
      return !hasNumericGrade && !g.samaGradeStatusCode;
    });
    if (incomplete.length > 0) {
      return invalid(`${incomplete.length.toLocaleString('fa-IR')} دانشجو بدون نمره یا کد وضعیت مانده‌اند؛ ابتدا تکمیل کنید.`);
    }

    // 🔗 زنجیره‌سازی: هشِ قبلیِ هر ارائه در ورودی هش جدید گنجانده می‌شود تا
    // نهایی‌سازیِ مجدد روی مقادیر دستکاری‌شده، زنجیره را آشکارا ادامه دهد
    // (ستون gradesHash از قبل وجود دارد — نیازی به مهاجرت نیست).
    const prevHashRows = await db
      .select({ id: course_offerings.id, gradesHash: course_offerings.gradesHash })
      .from(course_offerings)
      .where(inArray(course_offerings.id, targets));
    const prevHashById = new Map(prevHashRows.map(r => [r.id, r.gradesHash]));

    // 🔒 اگر یکی از ارائه‌های هدف قبلاً نهایی شده باشد، هیچ‌کدام مهر نمی‌خورد
    //    (جلوگیری از نهایی‌سازیِ نیمه‌کاره در درس مشترک).
    const alreadySealed = await db
      .select({ id: course_offerings.id })
      .from(course_offerings)
      .where(and(inArray(course_offerings.id, targets), isNotNull(course_offerings.gradesFinalizedAt)))
      .limit(1);
    if (alreadySealed.length > 0) return invalid('نمرات این درس قبلاً نهایی شده است.');

    for (const targetId of targets) {
      const memberGrades = grades.filter(gr => gr.offeringId === targetId);
      const chainInput = JSON.stringify({
        offeringId: targetId,
        finalizedAt: now.toISOString(),
        prevHash: prevHashById.get(targetId) ?? null,
        grades: memberGrades.map(gr => [gr.studentId, gr.gradeValue, gr.gradeStatus]),
      });
      const memberHash = 'SHA256:' + createHash('sha256').update(chainInput).digest('hex');
      // 🔒 مهرِ ارائه فقط اگر هنوز نهایی نشده باشد؛ وگرنه مسابقهٔ دو نهایی‌سازی
      //    باعث می‌شد هشِ نفرِ دوم روی نمراتِ مهرشدهٔ نفرِ اول بنشیند.
      const sealed = await db
        .update(course_offerings)
        .set({ gradesFinalizedAt: now, gradesHash: memberHash })
        .where(and(eq(course_offerings.id, targetId), isNull(course_offerings.gradesFinalizedAt)))
        .returning({ id: course_offerings.id });
      if (sealed.length === 0) return invalid('نمرات این درس قبلاً نهایی شده است.');
    }

    // نهایی‌سازی + محاسبه کد وضعیت سما برای هر دانشجو
    for (const g of grades) {
      const samaCode = await resolveSamaGradeStatusCode(g.studentId, g.offeringId, g.gradeValue, g.samaGradeStatusCode ?? null);
      await db
        .update(enrollments)
        .set({ gradeStatus: 'FINALIZED', samaGradeStatusCode: samaCode, gradeValue: g.gradeValue })
        .where(eq(enrollments.id, g.id));

      await logGradeChange({
        enrollmentId: g.id,
        studentId: g.studentId,
        offeringId: g.offeringId,
        action: 'FINALIZED',
        oldGradeValue: g.gradeValue,
        newGradeValue: g.gradeValue,
        oldGradeStatus: g.gradeStatus,
        newGradeStatus: 'FINALIZED',
        newSamaStatusCode: samaCode,
        actorUserId: user.id,
        actorRole: 'PROFESSOR',
        reason: 'نهایی‌سازی نمرات با OTP',
      });
    }

    revalidatePath('/professor/grades');
    return { ok: true, persisted: true };
  } catch (err) {
    return fail(err);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// رسیدگی به اعتراض دانشجو (کارتابل)
// ─────────────────────────────────────────────────────────────────────────────

export interface ResolveAppealPayload {
  appealId: number;
  studentCode: string;
  offeringId: number;
  decision: 'ACCEPTED' | 'REJECTED';
  reply: string;
  newGrade: number; // نمرهٔ محاسبه‌شده از ریزمولفه‌ها (در صورت پذیرش)
  // ریزمولفه‌ها (اختیاری): اگر داده شود، سرور نمرهٔ جدید را خودش از روی آن‌ها
  // بازمحاسبه می‌کند و مقدار newGrade کلاینت فقط سقف پشتیبان است.
  components?: {
    midtermScore?: number;
    homeworkScore?: number;
    participationScore?: number;
    practicalScore?: number;
    finalExamScore?: number;
  } | null;
}

/**
 * بازمحاسبهٔ سروری نمره از ریزمولفه‌ها با سقف بارم مرجع (DEFAULT_RUBRIC).
 * هر مؤلفه باید عدد متناهی ≥۰ باشد؛ در غیر این صورت null (یعنی «قابل بازمحاسبه نیست»).
 */
function recomputeAppealGradeFromComponents(comp: NonNullable<ResolveAppealPayload['components']>): number | null {
  const entries: Array<[StudentGradeField, number | undefined]> = [
    ['midtermScore', comp.midtermScore],
    ['homeworkScore', comp.homeworkScore],
    ['participationScore', comp.participationScore],
    ['practicalScore', comp.practicalScore],
    ['finalExamScore', comp.finalExamScore],
  ];
  let sum = 0;
  let seen = 0;
  for (const [field, v] of entries) {
    if (v === undefined) continue;
    if (!Number.isFinite(v) || (v as number) < 0) return null;
    sum += Math.min(v as number, rubricFieldMax(field, DEFAULT_RUBRIC));
    seen++;
  }
  if (seen === 0) return null;
  return Math.max(0, Math.min(20, Math.round(sum * 100) / 100));
}

export async function resolveAppealAction(
  _prev: SaveGradeState,
  payload: ResolveAppealPayload
): Promise<SaveGradeState> {
  try {
    const user = await requireRole(['PROFESSOR']);
    const me = await getStaffByUser(user.id);
    if (!me) return invalid('پروندهٔ هیئت علمی یافت نشد.');

    // 🔒 مالکیت: فقط استادِ خودِ ارائه می‌تواند به اعتراض رسیدگی کند
    if (!(await memberOwnershipOk(me.id, [payload.offeringId]))) return invalid('شما استاد مسئول این درس نیستید.');

    if (payload.decision !== 'ACCEPTED' && payload.decision !== 'REJECTED') {
      return invalid('تصمیم نامعتبر است.');
    }
    if (payload.decision === 'ACCEPTED' &&
        (!Number.isFinite(payload.newGrade) || payload.newGrade < 0 || payload.newGrade > 20)) {
      return invalid('نمرهٔ جدید باید بین ۰ تا ۲۰ باشد.');
    }
    const replyCheck = validateProfessorReply(payload.reply);
    if (!replyCheck.ok) return invalid(replyCheck.error);
    const cleanReply = replyCheck.value;

    const [appeal] = await db
      .select()
      .from(grade_appeals)
      .where(and(eq(grade_appeals.id, payload.appealId), eq(grade_appeals.status, 'OPEN')))
      .limit(1);
    if (!appeal) return invalid('اعتراض یافت نشد یا قبلاً بسته شده است.');

    // 🔒 تطابق: اعتراض باید متعلق به همین ارائه و همین دانشجو باشد
    // (جدول grade_appeals فقط enrollmentId دارد — تطابق از روی enrollments بررسی می‌شود)
    const [appealEnr] = await db.select({
      id: enrollments.id, studentId: enrollments.studentId, offeringId: enrollments.offeringId,
      gradeValue: enrollments.gradeValue, gradeStatus: enrollments.gradeStatus,
    }).from(enrollments).where(eq(enrollments.id, appeal.enrollmentId)).limit(1);
    if (!appealEnr || appealEnr.offeringId !== payload.offeringId) {
      return invalid('مشخصات اعتراض با این ارائه مطابقت ندارد.');
    }
    // 🔒 قفل نهایی: رسیدگیِ پذیرش روی نمرهٔ FINALIZED ممنوع است — حتی gradeValue هم
    // دست نمی‌خورد. تغییر نمرهٔ نهایی‌شده فقط از مسیر دومرحله‌ای بازگشایی (unfinalize) می‌گذرد.
    if (payload.decision === 'ACCEPTED' && appealEnr.gradeStatus === 'FINALIZED') {
      return invalid('این نمره نهایی شده است؛ تغییر آن فقط با درخواست بازگشایی و تأیید مدیر امکان‌پذیر است.');
    }
    if (payload.decision === 'ACCEPTED') {
      const { assertGradeWriteAllowed } = await import('@/lib/grades/finalize-lock');
      const gate = await assertGradeWriteAllowed(payload.offeringId);
      if (!gate.ok) return invalid(gate.error!);
    }
    const appealStudent = await resolveStudentRow(payload.offeringId, payload.studentCode);
    if (!appealStudent || appealStudent.student.id !== appealEnr.studentId) {
      return invalid('مشخصات اعتراض با این دانشجو مطابقت ندارد.');
    }

    // 🧮 نمرهٔ جدید: بازمحاسبهٔ سروری از ریزمولفه‌ها هرجا موجود باشد (درس تک‌استادی)؛
    // در غیر این صورت مقدار کلاینت با سقف ۰..۲۰. مقدار کلاینت هرگز کورکورانه اعتماد نمی‌شود.
    let serverNewGrade = payload.newGrade;
    if (payload.decision === 'ACCEPTED' && payload.components) {
      const serverCo = await serverCoTeach(payload.offeringId, me.id);
      if (!serverCo.isCoTaught) {
        const recomputed = recomputeAppealGradeFromComponents(payload.components);
        if (recomputed !== null) serverNewGrade = recomputed;
      }
    }
    serverNewGrade = Math.max(0, Math.min(20, Number(Number(serverNewGrade).toFixed(2))));

    const txOutcome = await db.transaction(async tx => {
      const updated = await tx
        .update(grade_appeals)
        .set({
          status: payload.decision,
          professorReply: cleanReply,
          newGrade: payload.decision === 'ACCEPTED' ? String(serverNewGrade) : undefined,
        })
        .where(and(eq(grade_appeals.id, payload.appealId), eq(grade_appeals.status, 'OPEN')))
        .returning({ id: grade_appeals.id });
      if (updated.length === 0) {
        return { ok: false as const, error: 'اعتراض یافت نشد یا قبلاً بسته شده است.' };
      }

      let gradeChanged = false;
      let gradeLog: Parameters<typeof logGradeChange>[0] | null = null;
      if (payload.decision === 'ACCEPTED') {
        const newGradeStr = String(serverNewGrade);
        const [enr] = await tx.select({
          id: enrollments.id, gradeValue: enrollments.gradeValue, gradeStatus: enrollments.gradeStatus,
        }).from(enrollments)
          .where(and(eq(enrollments.studentId, appealEnr.studentId), eq(enrollments.offeringId, payload.offeringId)))
          .limit(1);
        if (enr) {
          // وضعیت نمره دست نمی‌خورد: به‌ویژه نمرهٔ FINALIZED نباید به TEMPORARY تنزل یابد.
          await tx.update(enrollments).set({ gradeValue: newGradeStr }).where(eq(enrollments.id, enr.id));
          const oldNum = enr.gradeValue == null ? null : Number(enr.gradeValue);
          gradeChanged = oldNum == null || Math.abs(oldNum - serverNewGrade) > 0.0001;
          gradeLog = {
            enrollmentId: enr.id, studentId: appealEnr.studentId, offeringId: payload.offeringId,
            action: 'APPEAL', oldGradeValue: enr.gradeValue, newGradeValue: newGradeStr,
            oldGradeStatus: enr.gradeStatus, newGradeStatus: enr.gradeStatus,
            reason: `پذیرش اعتراض: ${cleanReply}`,
            actorUserId: user.id,
            actorRole: 'PROFESSOR',
          };
        }
      }

      await writeAuditEntry(tx, {
        actorUserId: user.id,
        action: OBJECTION_AUDIT_ACTIONS.PROFESSOR_APPEAL_RESOLVE,
        entityType: 'grade_appeal',
        entityId: appeal.id,
        details: buildObjectionAuditDetails({
          requestId: appeal.id,
          universityId: appeal.universityId,
          kind: 'APPEAL',
          source: 'PROFESSOR_GRADE_APPEAL',
          status: payload.decision,
          previousStatus: 'OPEN',
          oldTotal: appeal.oldGrade ?? appealEnr.gradeValue,
          proposedTotal: payload.decision === 'ACCEPTED' ? serverNewGrade : appealEnr.gradeValue,
          decision: payload.decision,
          gradeChanged,
          hasReply: true,
        }),
      });

      return { ok: true as const, data: { gradeLog } };
    });

    if (!txOutcome.ok) return invalid(txOutcome.error);
    if (txOutcome.data.gradeLog) {
      await logGradeChange(txOutcome.data.gradeLog).catch(() => undefined);
    }

    revalidatePath('/professor/grades');
    revalidatePath('/student');

    // اعلان چندکاناله به دانشجو دربارهٔ نتیجهٔ اعتراض به نمرهٔ موقت (آفلاین) —
    // همان قالب کامل: نام درس، نام/شمارهٔ دانشجو، نمرهٔ جدید، پاسخ و لینک سامانه.
    try {
      const stuUserId = appealStudent.student.userId;
      if (stuUserId) {
        const [stuUser] = await db.select({
          name: sql<string>`trim(concat(${users.firstName}, ' ', ${users.lastName}))`,
        }).from(users).where(eq(users.id, stuUserId)).limit(1);
        const [courseRow] = await db.select({ title: courses.title })
          .from(course_offerings).innerJoin(courses, eq(courses.id, course_offerings.courseId))
          .where(eq(course_offerings.id, payload.offeringId)).limit(1);
        const pageUrl = await examSystemUrl('/student/transcript');
        await notifyUserMultichannel({
          userId: stuUserId,
          eventCode: payload.decision === 'ACCEPTED' ? 'GRADE_APPEAL_ACCEPTED' : 'GRADE_APPEAL_REJECTED',
          text: gradeAppealResolvedText({
            course: courseRow?.title ?? '—',
            student: stuUser?.name
              ? examStudentLabel(stuUser.name, appealStudent.student.studentCode)
              : '—',
            decision: payload.decision,
            newGrade: payload.decision === 'ACCEPTED' ? serverNewGrade : null,
            reply: cleanReply,
            pageUrl,
          }),
        }).catch(() => null);
      }
    } catch { /* شکست اعلان، نتیجهٔ ثبت‌شدهٔ اعتراض را باطل نمی‌کند */ }

    return { ok: true, persisted: true };
  } catch (err) {
    return fail(err);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// درخواست بازگشایی نمرات نهایی‌شده (تأیید دومرحله‌ای توسط مدیر)
// ─────────────────────────────────────────────────────────────────────────────

export async function requestUnfinalizeAction(
  offeringId: number,
  reason: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const user = await requireRole(['PROFESSOR']);
    const me = await getStaffByUser(user.id);
    if (!me) return { ok: false, error: 'پروندهٔ هیئت علمی یافت نشد.' };
    if (!(await memberOwnershipOk(me.id, [offeringId]))) {
      return { ok: false, error: 'شما استاد مسئول این درس نیستید.' };
    }
    const [off] = await db
      .select({ id: course_offerings.id, gradesFinalizedAt: course_offerings.gradesFinalizedAt, universityId: course_offerings.universityId })
      .from(course_offerings)
      .where(eq(course_offerings.id, offeringId))
      .limit(1);
    if (!off) return { ok: false, error: 'ارائهٔ درس یافت نشد.' };
    if (!off.gradesFinalizedAt) return { ok: false, error: 'نمرات این ارائه نهایی نشده است.' };
    const clean = (reason ?? '').trim();
    if (clean.length < 10) return { ok: false, error: 'دلیل درخواست الزامی است (حداقل ۱۰ نویسه).' };
    const existing = await db
      .select({ id: grade_unfinalize_requests.id, status: grade_unfinalize_requests.status })
      .from(grade_unfinalize_requests)
      .where(and(
        eq(grade_unfinalize_requests.offeringId, offeringId),
        inArray(grade_unfinalize_requests.status, ['PENDING', 'REVIEWED']),
      ))
      .limit(1);
    if (existing.length > 0) {
      return { ok: false, error: 'برای این ارائه یک درخواست باز در جریان است.' };
    }
    await db.insert(grade_unfinalize_requests).values({
      offeringId,
      requestedByUserId: user.id,
      reason: clean,
      status: 'PENDING',
      universityId: off.universityId,
    });
    revalidatePath('/professor/grades');
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error)?.message || 'خطای ناشناختهٔ سرور.' };
  }
}

export async function getMyUnfinalizeRequests(
  offeringIds: number[],
): Promise<Record<number, { status: string; createdAt: string }>> {
  const out: Record<number, { status: string; createdAt: string }> = {};
  try {
    if (!offeringIds || offeringIds.length === 0) return out;
    const user = await requireRole(['PROFESSOR']);
    const rows = await db
      .select({
        offeringId: grade_unfinalize_requests.offeringId,
        status: grade_unfinalize_requests.status,
        createdAt: grade_unfinalize_requests.createdAt,
      })
      .from(grade_unfinalize_requests)
      .where(and(
        inArray(grade_unfinalize_requests.offeringId, offeringIds),
        eq(grade_unfinalize_requests.requestedByUserId, user.id),
      ))
      .orderBy(desc(grade_unfinalize_requests.id));
    for (const r of rows) {
      if (!(r.offeringId in out)) {
        out[r.offeringId] = {
          status: r.status,
          createdAt: r.createdAt ? formatJalaliDateTime(r.createdAt) : '',
        };
      }
    }
    return out;
  } catch {
    return out;
  }
}
