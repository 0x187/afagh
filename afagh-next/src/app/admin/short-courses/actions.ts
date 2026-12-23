'use server';

import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { short_term_certificates, short_term_courses, short_term_discounts, short_term_learners, short_term_registrations } from '@/db/schema';
import { requireRole } from '@/lib/auth';
import { auditChain } from '@/lib/audit-chain';
import { getCurrentUniversity } from '@/lib/university-scope';
import { issueShortTermCertificate, revokeCertificate } from '@/lib/verification';
import { invalidateSettingsCache } from '@/lib/settings';
import { createLogger } from '@/lib/logger';

const log = createLogger({ mod: 'short-courses' });

const ok = <T,>(data: T) => ({ ok: true as const, data });
const fail = (error: string) => ({ ok: false as const, error });

/** تعریف دورهٔ آزاد جدید */
export async function createShortCourseAction(input: {
  code: string; title: string; titleEn?: string; category: string;
  hours: number; tuitionPrice: number; capacity: number; instructorName: string;
}) {
  await requireRole(['ADMIN', 'EDU_EXPERT']);
  const code = String(input.code ?? '').trim().toUpperCase();
  const title = String(input.title ?? '').trim();
  const instructorName = String(input.instructorName ?? '').trim();
  if (!code || !title || !instructorName) return fail('کد، عنوان و نام مدرس الزامی است.');

  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return fail('دانشگاه فعال نامشخص است.');
  const [dup] = await db.select({ id: short_term_courses.id }).from(short_term_courses)
    .where(and(eq(short_term_courses.code, code), or(eq(short_term_courses.universityId, uni.id), isNull(short_term_courses.universityId)))).limit(1);
  if (dup) return fail(`کد دوره «${code}» پیش‌تر ثبت شده است.`);

  const [row] = await db.insert(short_term_courses).values({
    universityId: uni.id,
    code, title,
    titleEn: String(input.titleEn ?? '').trim() || null,
    category: String(input.category ?? 'مهندسی و فناوری').trim(),
    hours: Math.max(1, Math.round(Number(input.hours) || 0)),
    tuitionPrice: Math.max(0, Math.round(Number(input.tuitionPrice) || 0)),
    capacity: Math.max(1, Math.round(Number(input.capacity) || 0)),
    instructorName,
  }).returning({ id: short_term_courses.id });

  log.info('short_course_created', { id: row.id, code });
  return ok({ id: row.id, code });
}

/** ثبت شرکت‌کنندهٔ جدید در یک دوره */
export async function addLearnerAction(input: {
  courseId: number; fullName: string; fullNameEn?: string; nationalId?: string; mobile: string;
}) {
  await requireRole(['ADMIN', 'EDU_EXPERT']);
  const mobile = String(input.mobile ?? '').trim();
  const fullName = String(input.fullName ?? '').trim();
  if (!mobile || !fullName) return fail('نام و شمارهٔ همراه الزامی است.');

  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return fail('دانشگاه فعال نامشخص است.');
  const [course] = await db.select({ universityId: short_term_courses.universityId })
    .from(short_term_courses).where(eq(short_term_courses.id, Number(input.courseId))).limit(1);
  if (!course) return fail('دوره یافت نشد.');
  if (course.universityId !== null && course.universityId !== uni.id) return fail('دوره متعلق به دانشگاه دیگری است.');

  const [learner] = await db.insert(short_term_learners).values({
    universityId: uni.id,
    mobile, fullName,
    fullNameEn: String(input.fullNameEn ?? '').trim() || null,
    nationalId: String(input.nationalId ?? '').trim() || null,
  }).returning({ id: short_term_learners.id });

  const trackingCode = `AFQ-${Date.now().toString(36).toUpperCase()}`;
  const [reg] = await db.insert(short_term_registrations).values({
    universityId: uni.id,
    learnerId: learner.id,
    courseId: Number(input.courseId),
    trackingCode,
    paymentStatus: 'PENDING',
  }).returning({ id: short_term_registrations.id });

  log.info('short_term_learner_added', { learnerId: learner.id, registrationId: reg.id });
  return ok({ learnerId: learner.id, registrationId: reg.id, trackingCode });
}

/** ثبت نمره/حضور — همان قاعدهٔ قبولی که در تعریف دوره ذخیره شده */
export async function updateRegistrationAction(input: {
  registrationId: number; attendanceCount?: number; finalGrade?: number | null;
}) {
  await requireRole(['ADMIN', 'EDU_EXPERT']);
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return fail('دانشگاه فعال نامشخص است.');
  const [reg] = await db
    .select({ id: short_term_registrations.id, courseId: short_term_registrations.courseId, totalSessions: short_term_registrations.totalSessions, universityId: short_term_registrations.universityId })
    .from(short_term_registrations)
    .where(eq(short_term_registrations.id, Number(input.registrationId)))
    .limit(1);
  if (!reg) return fail('ثبت‌نام یافت نشد.');
  if (reg.universityId !== null && reg.universityId !== uni.id) return fail('ثبت‌نام متعلق به دانشگاه دیگری است.');

  const [course] = await db.select({ passingGrade: short_term_courses.passingGrade, maxAbsences: short_term_courses.maxAbsences })
    .from(short_term_courses).where(eq(short_term_courses.id, reg.courseId)).limit(1);

  const attendance = input.attendanceCount != null
    ? Math.max(0, Math.round(Number(input.attendanceCount)))
    : undefined;
  const grade = input.finalGrade === null ? null
    : input.finalGrade != null ? Math.round(Number(input.finalGrade) * 100) / 100
    : undefined;

  const passing = Number(course?.passingGrade ?? 12);
  const maxAbsences = Number(course?.maxAbsences ?? 3);

  const patch: Record<string, unknown> = {};
  if (attendance != null) patch.attendanceCount = attendance;
  if (grade !== undefined) patch.finalGrade = grade;

  // قبولی فقط وقتی BOTH شرط برقرار باشد؛ هیچ‌کدام هاردکد نیست
  const finalAttendance = attendance ?? undefined;
  const finalGrade = grade !== undefined ? grade : undefined;
  if (finalAttendance != null && finalGrade != null) {
    const absences = Math.max(0, (reg.totalSessions ?? 0) - finalAttendance);
    patch.isPassed = finalGrade >= passing && absences <= maxAbsences ? 1 : 0;
  }

  await db.update(short_term_registrations).set(patch).where(and(
    eq(short_term_registrations.id, reg.id),
    or(eq(short_term_registrations.universityId, uni.id), isNull(short_term_registrations.universityId)),
  ));
  const [after] = await db.select({ isPassed: short_term_registrations.isPassed, finalGrade: short_term_registrations.finalGrade, attendanceCount: short_term_registrations.attendanceCount })
    .from(short_term_registrations).where(eq(short_term_registrations.id, reg.id)).limit(1);
  return ok({ registrationId: reg.id, isPassed: after.isPassed === 1, finalGrade: Number(after.finalGrade ?? 0), attendanceCount: after.attendanceCount ?? 0 });
}

/** صدور گواهینامهٔ رسمی با اثر انگشت امنیتی */
export async function issueCertificateAction(registrationId: number) {
  const me = await requireRole(['ADMIN', 'EDU_EXPERT']);
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return fail('دانشگاه فعال نامشخص است.');
  const [reg] = await db
    .select({ id: short_term_registrations.id, universityId: short_term_registrations.universityId })
    .from(short_term_registrations)
    .where(eq(short_term_registrations.id, Number(registrationId)))
    .limit(1);
  if (!reg) return fail('ثبت‌نام یافت نشد.');
  if (reg.universityId !== null && reg.universityId !== uni.id) return fail('ثبت‌نام متعلق به دانشگاه دیگری است.');
  try {
    const res = await issueShortTermCertificate(Number(registrationId));
    await db.transaction(async tx => {
      await auditChain(tx, me.id, 'SHORT_TERM_CERTIFICATE_ISSUED', 'short_term_certificate', res.id, {
        registrationId: reg.id,
        certificateNumber: res.certificateNumber,
        reason: 'صدور گواهینامه توسط کارشناس آموزش',
      });
    });
    return ok(res);
  } catch (err) {
    return fail((err as Error)?.message || 'صدور گواهینامه ناموفق بود.');
  }
}

/** باطل‌سازی گواهینامه */
export async function revokeCertificateAction(certificateNumber: string, reason?: string) {
  const me = await requireRole(['ADMIN', 'EDU_EXPERT']);
  const code = String(certificateNumber ?? '').trim().toUpperCase();
  if (!code) return fail('شمارهٔ گواهینامه را وارد کنید.');
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return fail('دانشگاه فعال نامشخص است.');
  const [cert] = await db
    .select({ id: short_term_certificates.id, universityId: short_term_certificates.universityId })
    .from(short_term_certificates)
    .where(eq(short_term_certificates.certificateNumber, code))
    .limit(1);
  if (!cert) return fail('گواهینامه یافت نشد.');
  if (cert.universityId !== null && cert.universityId !== uni.id) return fail('گواهینامه متعلق به دانشگاه دیگری است.');
  const why = String(reason ?? '').trim() || 'باطل‌سازی توسط مدیر آموزش';
  await revokeCertificate(code);
  await db.transaction(async tx => {
    await auditChain(tx, me.id, 'SHORT_TERM_CERTIFICATE_REVOKED', 'short_term_certificate', cert.id, {
      certificateNumber: code,
      reason: why,
    });
  });
  log.info('certificate_revoked', { certificateNumber: code, reason: why });
  return ok({ certificateNumber: code });
}

/** به‌روزرسانی ظرفیت/وضعیت دوره */
export async function updateCourseStatusAction(courseId: number, status: 'OPEN' | 'IN_PROGRESS' | 'COMPLETED') {
  await requireRole(['ADMIN', 'EDU_EXPERT']);
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return fail('دانشگاه فعال نامشخص است.');
  const [row] = await db.select({ universityId: short_term_courses.universityId })
    .from(short_term_courses).where(eq(short_term_courses.id, Number(courseId))).limit(1);
  if (!row) return fail('دوره یافت نشد.');
  if (row.universityId !== null && row.universityId !== uni.id) return fail('دوره متعلق به دانشگاه دیگری است.');
  await db.update(short_term_courses).set({ status }).where(and(
    eq(short_term_courses.id, Number(courseId)),
    or(eq(short_term_courses.universityId, uni.id), isNull(short_term_courses.universityId)),
  ));
  return ok({ courseId: Number(courseId), status });
}

/** همگام‌سازی شمار ثبت‌نام‌شده‌ها با واقعیت جدول (بدون شمارش در Node) */
export async function syncEnrolledCountsAction() {
  await requireRole(['ADMIN', 'EDU_EXPERT']);
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return fail('دانشگاه فعال نامشخص است.');
  await db.execute(sql`
    update short_term_courses c
       set "enrolledCount" = coalesce(x.n, 0)
      from (select "courseId", count(*)::int n from short_term_registrations group by "courseId") x
     where x."courseId" = c.id
       and (c."universityId" = ${uni.id} or c."universityId" is null)
  `);
  invalidateSettingsCache();
  return ok({ synced: true });
}

// ─────────────────────────────────────────────────────────────────────────────
// کد‌های تخفیف دوره‌های آزاد — جدول واقعی short_term_discounts (نه state کلاینت)
// ─────────────────────────────────────────────────────────────────────────────

/** فهرست کد‌های تخفیف (بر اساس دورهٔ اختیاری) */
export async function listDiscountCodesAction(courseId?: number) {
  await requireRole(['ADMIN', 'EDU_EXPERT']);
  const uni = await getCurrentUniversity().catch(() => null);
  const rows = await db.select().from(short_term_discounts)
    .where(and(
      courseId ? eq(short_term_discounts.courseId, Number(courseId)) : undefined,
      uni ? or(eq(short_term_discounts.universityId, uni.id), isNull(short_term_discounts.universityId)) : undefined,
    ))
    .orderBy(short_term_discounts.id);
  return ok(rows.map(r => ({
    id: r.id, code: r.code, courseId: r.courseId, discountPercent: r.discountPercent,
    maxDiscountAmount: r.maxDiscountAmount, maxUsage: r.maxUsage ?? 100,
    usedCount: r.usedCount ?? 0, isActive: r.isActive ?? 1,
  })));
}

/** ساخت کد تخفیف جدید (درصد + سقف مبلغ + سهمیهٔ مصرف) */
export async function createDiscountCodeAction(input: {
  code: string; courseId?: number; discountPercent: number; maxDiscountAmount?: number; maxUsage?: number;
}) {
  await requireRole(['ADMIN', 'EDU_EXPERT']);
  const code = String(input.code ?? '').trim().toUpperCase();
  const percent = Number(input.discountPercent);
  if (!/^[A-Z0-9]{3,20}$/.test(code)) return fail('کد تخفیف باید ۳ تا ۲۰ کاراکتر انگلیسی/رقمی باشد.');
  if (!(percent >= 1 && percent <= 100)) return fail('درصد تخفیف باید بین ۱ تا ۱۰۰ باشد.');
  if (input.maxUsage != null && (!Number.isInteger(Number(input.maxUsage)) || Number(input.maxUsage) < 1)) return fail('سهمیهٔ مصرف باید عدد صحیح مثبت باشد.');
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return fail('دانشگاه فعال نامشخص است.');
  if (input.courseId) {
    const [c] = await db.select({ universityId: short_term_courses.universityId })
      .from(short_term_courses).where(eq(short_term_courses.id, Number(input.courseId))).limit(1);
    if (!c) return fail('دوره یافت نشد.');
    if (c.universityId !== null && c.universityId !== uni.id) return fail('دوره متعلق به دانشگاه دیگری است.');
  }

  try {
    const [row] = await db.insert(short_term_discounts).values({
      universityId: uni.id,
      code,
      courseId: input.courseId ? Number(input.courseId) : null,
      discountPercent: percent,
      maxDiscountAmount: input.maxDiscountAmount ? Number(input.maxDiscountAmount) : null,
      maxUsage: input.maxUsage ? Number(input.maxUsage) : 100,
      isActive: 1,
    }).returning({ id: short_term_discounts.id, code: short_term_discounts.code });
    log.info('discount_code_created', { discountId: row.id, code: row.code });
    return ok({ id: row.id, code: row.code });
  } catch (err) {
    return fail('ساخت کد تخفیف ناموفق بود (ممکن است کد تکراری باشد): ' + (err as Error).message);
  }
}

/** فعال/غیرفعال‌سازی کد تخفیف */
export async function toggleDiscountCodeAction(discountId: number, isActive: boolean) {
  await requireRole(['ADMIN', 'EDU_EXPERT']);
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return fail('دانشگاه فعال نامشخص است.');
  const [cur] = await db.select({ universityId: short_term_discounts.universityId })
    .from(short_term_discounts).where(eq(short_term_discounts.id, Number(discountId))).limit(1);
  if (!cur) return fail('کد تخفیف یافت نشد.');
  if (cur.universityId !== null && cur.universityId !== uni.id) return fail('کد تخفیف متعلق به دانشگاه دیگری است.');
  const [row] = await db.update(short_term_discounts)
    .set({ isActive: isActive ? 1 : 0 })
    .where(and(
      eq(short_term_discounts.id, Number(discountId)),
      or(eq(short_term_discounts.universityId, uni.id), isNull(short_term_discounts.universityId)),
    ))
    .returning({ id: short_term_discounts.id, isActive: short_term_discounts.isActive });
  if (!row) return fail('کد تخفیف یافت نشد.');
  return ok({ id: row.id, isActive: row.isActive });
}

/** تأیید واریز شهریهٔ ثبت‌نام دورهٔ آزاد (کارشناس) — PENDING → PAID */
export async function confirmPaymentAction(input: { registrationId: number; paymentRefId: string; amountPaid: number }) {
  await requireRole(['ADMIN', 'EDU_EXPERT']);
  const regId = Number(input.registrationId);
  const amount = Math.round(Number(input.amountPaid));
  const refId = String(input.paymentRefId ?? '').trim();
  if (!regId || !refId || !(amount >= 0)) return fail('شناسهٔ ثبت‌نام، شمارهٔ پیگیری و مبلغ الزامی است.');

  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return fail('دانشگاه فعال نامشخص است.');
  const [cur] = await db.select({ universityId: short_term_registrations.universityId })
    .from(short_term_registrations).where(eq(short_term_registrations.id, regId)).limit(1);
  if (!cur) return fail('ثبت‌نام یافت نشد.');
  if (cur.universityId !== null && cur.universityId !== uni.id) return fail('ثبت‌نام متعلق به دانشگاه دیگری است.');
  const [row] = await db.update(short_term_registrations)
    .set({ paymentStatus: 'PAID', amountPaid: amount, paymentRefId: refId })
    .where(and(
      eq(short_term_registrations.id, regId),
      or(eq(short_term_registrations.universityId, uni.id), isNull(short_term_registrations.universityId)),
    ))
    .returning({ id: short_term_registrations.id, trackingCode: short_term_registrations.trackingCode });
  if (!row) return fail('ثبت‌نام یافت نشد.');
  log.info('short_term_payment_confirmed', { registrationId: regId, amount, refId });
  return ok({ registrationId: row.id, trackingCode: row.trackingCode });
}
