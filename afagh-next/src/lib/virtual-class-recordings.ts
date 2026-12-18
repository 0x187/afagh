import 'server-only';
import { and, desc, eq, or, sql, type SQL } from 'drizzle-orm';
import { db } from '@/db';
import {
  course_offerings,
  enrollments,
  offering_professors,
  virtual_class_recordings,
  virtual_classrooms,
} from '@/db/schema';
import { getSessionUser, getStaffByUser, getStudentByUser } from '@/lib/auth';
import { appendAudit } from '@/lib/audit';
import {
  buildVirtualClassAuditDetails,
  canViewVirtualRecording,
} from '@/lib/virtual-class-core';
import { isSafeLinkUrl } from '@/lib/safe-url';

export interface VirtualRecordingSafeRow {
  id: number;
  classroomId: number;
  offeringId: number;
  sessionTitle: string;
  recordingUrl: string;
  durationMinutes: number;
  recordedAt: string | null;
  viewsCount: number;
}

type Viewer =
  | { role: 'ADMIN'; userId: number; universityId: number }
  | { role: 'PROFESSOR'; userId: number; universityId: number; staffId: number }
  | { role: 'STUDENT'; userId: number; universityId: number; studentId: number };

type RecordingFilter = {
  classroomId?: number | null;
  offeringId?: number | null;
  recordingId?: number | null;
};

async function resolveViewer(): Promise<Viewer | null> {
  const user = await getSessionUser();
  if (!user) return null;

  if (user.roles.includes('ADMIN')) {
    if (user.universityId == null) return null;
    return { role: 'ADMIN', userId: user.id, universityId: user.universityId };
  }

  if (user.roles.includes('PROFESSOR')) {
    const staff = await getStaffByUser(user.id);
    const universityId = user.universityId ?? staff?.universityId ?? null;
    if (staff && universityId != null) {
      return { role: 'PROFESSOR', userId: user.id, universityId, staffId: staff.id };
    }
  }

  if (user.roles.includes('STUDENT')) {
    const student = await getStudentByUser(user.id);
    const universityId = user.universityId ?? student?.universityId ?? null;
    if (student && universityId != null) {
      return { role: 'STUDENT', userId: user.id, universityId, studentId: student.id };
    }
  }

  return null;
}

const isValidId = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v > 0;

async function loadVisibleRows(
  viewer: Viewer,
  filter: RecordingFilter,
): Promise<VirtualRecordingSafeRow[]> {
  const conditions: SQL[] = [
    // عایق دانشگاه: کلاس باید دقیقاً متعلق به دانشگاه کاربر باشد؛ NULL هرگز منطبق نمی‌شود.
    eq(virtual_classrooms.universityId, viewer.universityId),
  ];

  if (filter.classroomId != null) {
    conditions.push(eq(virtual_class_recordings.classroomId, filter.classroomId));
  }
  if (filter.offeringId != null) {
    conditions.push(eq(virtual_classrooms.courseOfferingId, filter.offeringId));
  }
  if (filter.recordingId != null) {
    conditions.push(eq(virtual_class_recordings.id, filter.recordingId));
  }

  let coTaught = new Set<number>();
  let enrolled = new Set<number>();

  if (viewer.role === 'PROFESSOR') {
    // مالکیت در سطح کوئری: استاد اصلی ارائه یا استاد مشترک آن
    conditions.push(
      or(
        eq(course_offerings.professorId, viewer.staffId),
        sql`exists (select 1 from offering_professors op where op."offeringId" = ${course_offerings.id} and op."staffId" = ${viewer.staffId})`,
      )!,
    );
    const shared = await db
      .select({ offeringId: offering_professors.offeringId })
      .from(offering_professors)
      .where(eq(offering_professors.staffId, viewer.staffId))
      .limit(2000);
    coTaught = new Set(shared.map(r => r.offeringId));
  } else if (viewer.role === 'STUDENT') {
    // مالکیت در سطح کوئری: دانشجو باید در همان ارائه ثبت‌نام باشد
    conditions.push(
      sql`exists (select 1 from enrollments en where en."offeringId" = ${course_offerings.id} and en."studentId" = ${viewer.studentId})`,
    );
    const mine = await db
      .select({ offeringId: enrollments.offeringId })
      .from(enrollments)
      .where(eq(enrollments.studentId, viewer.studentId))
      .limit(2000);
    enrolled = new Set(mine.map(r => r.offeringId));
  }

  const rows = await db
    .select({
      id: virtual_class_recordings.id,
      classroomId: virtual_class_recordings.classroomId,
      offeringId: virtual_classrooms.courseOfferingId,
      sessionTitle: virtual_class_recordings.sessionTitle,
      recordingUrl: virtual_class_recordings.recordingUrl,
      durationMinutes: virtual_class_recordings.durationMinutes,
      recordedAt: virtual_class_recordings.recordedAt,
      viewsCount: virtual_class_recordings.viewsCount,
      classroomUniversityId: virtual_classrooms.universityId,
      professorId: course_offerings.professorId,
    })
    .from(virtual_class_recordings)
    .innerJoin(virtual_classrooms, eq(virtual_classrooms.id, virtual_class_recordings.classroomId))
    .innerJoin(course_offerings, eq(course_offerings.id, virtual_classrooms.courseOfferingId))
    .where(and(...conditions))
    .orderBy(desc(virtual_class_recordings.recordedAt), desc(virtual_class_recordings.id))
    .limit(filter.recordingId != null || filter.classroomId != null ? 500 : 1000);

  const filtered = rows.filter(r => {
    const isClassProfessor =
      viewer.role === 'PROFESSOR' &&
      (r.professorId === viewer.staffId || coTaught.has(r.offeringId));
    const isEnrolledStudent =
      viewer.role === 'STUDENT' && enrolled.has(r.offeringId);
    return canViewVirtualRecording({
      role: viewer.role,
      userUniversityId: viewer.universityId,
      classroomUniversityId: r.classroomUniversityId,
      isClassProfessor,
      isEnrolledStudent,
    });
  });

  // فقط فیلدهای امن؛ هیچ رمز اتاق/توکن جلسه یا شناسهٔ جلسه برگردانده نمی‌شود.
  return filtered.map(r => ({
    id: r.id,
    classroomId: r.classroomId,
    offeringId: r.offeringId,
    sessionTitle: r.sessionTitle,
    recordingUrl: r.recordingUrl,
    durationMinutes: Number(r.durationMinutes ?? 0),
    recordedAt: r.recordedAt ? new Date(r.recordedAt).toISOString() : null,
    viewsCount: Number(r.viewsCount ?? 0),
  }));
}

function normalizeFilter(filter?: RecordingFilter | null):
  | { ok: true; value: RecordingFilter }
  | { ok: false; error: string } {
  const out: RecordingFilter = {};
  if (filter?.classroomId != null) {
    if (!isValidId(filter.classroomId)) return { ok: false, error: 'شناسهٔ کلاس نامعتبر است.' };
    out.classroomId = filter.classroomId;
  }
  if (filter?.offeringId != null) {
    if (!isValidId(filter.offeringId)) return { ok: false, error: 'شناسهٔ ارائه نامعتبر است.' };
    out.offeringId = filter.offeringId;
  }
  if (filter?.recordingId != null) {
    if (!isValidId(filter.recordingId)) return { ok: false, error: 'شناسهٔ ضبط نامعتبر است.' };
    out.recordingId = filter.recordingId;
  }
  return { ok: true, value: out };
}

/** فهرست ضبط‌های قابل مشاهده برای کاربر جاری (فیلترشده با سیاست نقش/دانشگاه/مالکیت). */
export async function listVisibleVirtualRecordings(
  filter?: { classroomId?: number | null; offeringId?: number | null } | null,
): Promise<{ ok: true; rows: VirtualRecordingSafeRow[] } | { ok: false; error: string }> {
  const norm = normalizeFilter(filter);
  if (!norm.ok) return norm;
  const viewer = await resolveViewer();
  if (!viewer) return { ok: false, error: 'دسترسی به ضبط‌های کلاس مجازی مجاز نیست.' };
  try {
    const rows = await loadVisibleRows(viewer, norm.value);
    return { ok: true, rows };
  } catch {
    return { ok: false, error: 'خطا در خواندن فهرست ضبط‌های کلاس مجازی.' };
  }
}

/**
 * باز کردن یک ضبط پس از احراز مالکیت؛ ثبت ممیزی غیرشخصی
 * (`VIRTUAL_CLASS_RECORDING_VIEW`) هرگز نباید مانع پخش شود.
 */
export async function openVisibleVirtualRecording(
  recordingId: number,
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  if (!isValidId(recordingId)) return { ok: false, error: 'شناسهٔ ضبط نامعتبر است.' };
  const viewer = await resolveViewer();
  if (!viewer) return { ok: false, error: 'دسترسی به این ضبط مجاز نیست.' };

  let rows: VirtualRecordingSafeRow[];
  try {
    rows = await loadVisibleRows(viewer, { recordingId });
  } catch {
    return { ok: false, error: 'خطا در بررسی دسترسی به ضبط کلاس مجازی.' };
  }
  const rec = rows[0];
  if (!rec) return { ok: false, error: 'این ضبط برای شما قابل مشاهده نیست.' };
  if (!isSafeLinkUrl(rec.recordingUrl)) return { ok: false, error: 'نشانی پخش ضبط نامعتبر است.' };

  try {
    await db.transaction(async (tx) => {
      await appendAudit(tx, {
        actorUserId: viewer.userId,
        action: 'VIRTUAL_CLASS_RECORDING_VIEW',
        entityType: 'virtual_class_recording',
        entityId: rec.id,
        details: JSON.stringify(buildVirtualClassAuditDetails({
          event: 'VIEW_RECORDING',
          classroomId: rec.classroomId,
          offeringId: rec.offeringId,
          universityId: viewer.universityId,
          recordingId: rec.id,
          byRole: viewer.role,
          success: true,
        })),
      });
      await tx
        .update(virtual_class_recordings)
        .set({ viewsCount: sql`coalesce(${virtual_class_recordings.viewsCount}, 0) + 1` })
        .where(eq(virtual_class_recordings.id, rec.id));
    });
  } catch {
    // ممیزی/شمارش بازدید نباید مانع باز شدن ضبط شود.
  }

  return { ok: true, url: rec.recordingUrl };
}
