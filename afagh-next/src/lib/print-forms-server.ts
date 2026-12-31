import 'server-only';

/**
 * لایهٔ سرور «فرم‌های چاپی ثبت‌نام/تعهد/تأییدیه» (P2-02):
 * بارگذاری دانشجو فقط در دانشگاه فعال (fail-closed) و ثبت ممیزی تولید فرم.
 * منطق خالص (ماسک، متادیتا، جزئیات ممیزی) در print-forms-core.ts است.
 */
import { and, count, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { academic_terms, admissions_staging, applicant_submissions, audit_logs, degree_level_configs, majors, students, users } from '@/db/schema';
import { writeAuditEntry } from '@/lib/audit-writer';
import { formatJalaliDateTime } from '@/lib/calendar';
import { decryptPii } from '@/lib/pii';
import { isRealUniversityId } from '@/lib/university-scope';
import {
  PRINT_FORM_APPLICANT_ENTITY_TYPE,
  PRINT_FORM_ENTITY_TYPE,
  PRINT_FORM_GENERATED_ACTION,
  PRINT_FORM_VERSION,
  buildPrintFormAuditDetails,
  type PrintCopyKind,
  type PrintFormKind,
  type PrintFormStudentInput,
} from '@/lib/print-forms-core';

export type LoadedPrintFormStudent = PrintFormStudentInput & {
  id: number;
  universityId: number;
};

const STATUS_LABELS: Record<string, string> = {
  ACTIVE: 'مشغول به تحصیل',
  GRADUATED: 'فارغ‌التحصیل',
  SUSPENDED: 'مهمان/معلق',
  WITHDRAWN: 'انصراف',
  EXPELLED: 'اخراج',
  TRANSFERRED: 'انتقال',
  NO_SHOW: 'عدم مراجعه',
};

/**
 * دانشجوی دانشگاه فعال را با شناسهٔ داخلی یا شمارهٔ دانشجویی می‌خواند.
 * بدون دانشگاه واقعی (0/null) همیشه null برمی‌گرداند تا هیچ ردیفی از
 * دانشگاه دیگری لو نرود (fail-closed).
 */
export async function loadPrintFormStudent(input: {
  universityId: number | null | undefined;
  studentId?: number | null;
  studentCode?: string | null;
}): Promise<LoadedPrintFormStudent | null> {
  if (!isRealUniversityId(input.universityId)) return null;
  const universityId = input.universityId;

  const studentId =
    typeof input.studentId === 'number' && Number.isInteger(input.studentId) && input.studentId > 0
      ? input.studentId
      : null;
  const studentCode = String(input.studentCode ?? '').trim();
  if (!studentId && !studentCode) return null;

  const condition = studentId
    ? and(eq(students.universityId, universityId), eq(students.id, studentId))
    : and(eq(students.universityId, universityId), eq(students.studentCode, studentCode));

  const [row] = await db
    .select({
      id: students.id,
      universityId: students.universityId,
      studentCode: students.studentCode,
      entryYear: students.entryYear,
      status: students.status,
      firstName: users.firstName,
      lastName: users.lastName,
      fatherName: users.fatherName,
      nationalCodeEnc: users.nationalCodeEnc,
      birthCertNo: users.birthCertNo,
      birthCertSeries: users.birthCertSeries,
      mobile: users.mobile,
      email: users.email,
      address: users.address,
      postalCode: users.postalCode,
      majorName: majors.name,
      degreeTitle: degree_level_configs.title,
    })
    .from(students)
    .innerJoin(users, eq(users.id, students.userId))
    .leftJoin(majors, eq(majors.id, students.majorId))
    .leftJoin(degree_level_configs, eq(degree_level_configs.id, students.degreeLevelId))
    .where(condition)
    .limit(1);

  if (!row || !isRealUniversityId(row.universityId) || row.universityId !== universityId) return null;

  const [term] = await db
    .select({ title: academic_terms.title })
    .from(academic_terms)
    .where(and(eq(academic_terms.universityId, universityId), eq(academic_terms.isCurrent, 1)))
    .orderBy(desc(academic_terms.sortOrder))
    .limit(1)
    .catch(() => [] as { title: string }[]);

  return {
    id: row.id,
    universityId,
    firstName: row.firstName,
    lastName: row.lastName,
    fullName: `${row.firstName} ${row.lastName}`.trim(),
    fatherName: row.fatherName ?? null,
    nationalCode: decryptPii(row.nationalCodeEnc) || null,
    birthCertNo: row.birthCertNo ?? null,
    birthCertSeries: row.birthCertSeries ?? null,
    mobile: row.mobile ?? null,
    email: row.email ?? null,
    address: row.address ?? null,
    postalCode: row.postalCode ?? null,
    studentCode: row.studentCode,
    major: row.majorName ?? null,
    degree: row.degreeTitle ?? null,
    entryYear: row.entryYear,
    termTitle: term?.title ?? null,
    statusTitle: STATUS_LABELS[row.status] ?? row.status,
  };
}

export type RecordPrintFormGeneratedResult = {
  generatedAtIso: string;
  version: string;
};

/**
 * ثبت ممیزی تولید فرم داخل تراکنش (writeAuditEntry).
 * `generatedAtIso` همان زمان چاپ‌شده روی فرم است تا ردیف ممیزی و فرم یکی باشند؛
 * اگر نامعتبر/خالی باشد زمان حال استفاده می‌شود. جزئیات فقط غیرحساس‌اند.
 */
export async function recordPrintFormGenerated(input: {
  actorUserId: number;
  universityId: number;
  kind: PrintFormKind;
  copy: PrintCopyKind;
  studentId: number;
  generatedAtIso?: string;
}): Promise<RecordPrintFormGeneratedResult> {
  if (!isRealUniversityId(input.universityId)) {
    throw new Error('دانشگاه فعال مشخص نیست.');
  }
  const parsed = input.generatedAtIso ? new Date(input.generatedAtIso) : null;
  const generatedAtIso =
    parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : new Date().toISOString();

  const details = buildPrintFormAuditDetails({
    universityId: input.universityId,
    kind: input.kind,
    copy: input.copy,
    studentId: input.studentId,
    version: PRINT_FORM_VERSION,
    generatedAtIso,
  });

  await db.transaction(async (tx) => {
    await writeAuditEntry(tx, {
      actorUserId: input.actorUserId,
      action: PRINT_FORM_GENERATED_ACTION,
      entityType: 'print_form',
      entityId: input.studentId,
      details: JSON.stringify(details),
    });
  });

  return { generatedAtIso, version: PRINT_FORM_VERSION };
}

function positiveId(value: unknown): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function safeDecryptPii(value: string | null | undefined): string {
  try {
    return decryptPii(value) || '';
  } catch {
    return '';
  }
}

export type LoadedApplicantPrintFormStudent = LoadedPrintFormStudent & {
  applicantSubmissionId: number;
  trackingCode: string;
};

/**
 * خواندن داوطلب از پروندهٔ خودش برای فرم‌های چاپی (فقط نشست معتبر داوطلب).
 * شمارهٔ دانشجویی هنوز صادر نشده؛ کد رهگیری به‌عنوان شناسهٔ نمایشی مبنا است
 * و در صفحهٔ داوطلب با برچسب «کد رهگیری» نشان داده می‌شود. بدون دانشگاه
 * معتبر یا کد رهگیری، null برمی‌گردد (fail-closed).
 */
export async function loadApplicantPrintFormStudent(input: {
  submissionId: number | null | undefined;
  universityId: number | null | undefined;
}): Promise<LoadedApplicantPrintFormStudent | null> {
  if (!isRealUniversityId(input.universityId)) return null;
  const universityId = input.universityId;
  const submissionId = positiveId(input.submissionId);
  if (!submissionId) return null;

  const [sub] = await db
    .select({
      id: applicant_submissions.id,
      universityId: applicant_submissions.universityId,
      stagingId: applicant_submissions.stagingId,
      trackingCode: applicant_submissions.trackingCode,
      status: applicant_submissions.status,
      nationalCodeEnc: applicant_submissions.nationalCodeEnc,
      mobileEnc: applicant_submissions.mobileEnc,
      fullName: applicant_submissions.fullName,
      formJson: applicant_submissions.formJson,
    })
    .from(applicant_submissions)
    .where(and(
      eq(applicant_submissions.id, submissionId),
      eq(applicant_submissions.universityId, universityId),
    ))
    .limit(1);
  if (!sub || sub.universityId !== universityId) return null;
  const trackingCode = String(sub.trackingCode ?? '').trim();
  if (!trackingCode) return null;

  let staging:
    | {
        fullName: string | null;
        nationalCodeEnc: string | null;
        mobileEnc: string | null;
        mappedMajorId: number | null;
        degreeLevelId: number | null;
        entryYear: number | null;
      }
    | undefined;
  if (sub.stagingId) {
    [staging] = await db
      .select({
        fullName: admissions_staging.fullName,
        nationalCodeEnc: admissions_staging.nationalCodeEnc,
        mobileEnc: admissions_staging.mobileEnc,
        mappedMajorId: admissions_staging.mappedMajorId,
        degreeLevelId: admissions_staging.degreeLevelId,
        entryYear: admissions_staging.entryYear,
      })
      .from(admissions_staging)
      .where(and(
        eq(admissions_staging.id, sub.stagingId),
        eq(admissions_staging.universityId, universityId),
      ))
      .limit(1);
  }

  const snapshot = (
    sub.formJson && typeof sub.formJson === 'object' ? sub.formJson : {}
  ) as Record<string, unknown>;

  // raw nationalCode/mobile removed from staging (0191); backfill completed.
  const nationalCode =
    safeDecryptPii(sub.nationalCodeEnc) ||
    safeDecryptPii(staging?.nationalCodeEnc) ||
    String(snapshot.nationalCode ?? '').trim();
  const fullName = String(staging?.fullName ?? sub.fullName ?? snapshot.fullName ?? '').trim();
  const mobile =
    safeDecryptPii(sub.mobileEnc) ||
    safeDecryptPii(staging?.mobileEnc) ||
    String(snapshot.mobile ?? '').trim();

  const majorId = positiveId(staging?.mappedMajorId) ?? positiveId(snapshot.majorId);
  const degreeLevelId = positiveId(staging?.degreeLevelId) ?? positiveId(snapshot.degreeLevelId);
  const entryYear = positiveId(staging?.entryYear) ?? positiveId(snapshot.entryYear);

  let majorName: string | null = null;
  if (majorId) {
    const [m] = await db
      .select({ name: majors.name })
      .from(majors)
      .where(eq(majors.id, majorId))
      .limit(1);
    majorName = m?.name ?? null;
  }

  let degreeTitle: string | null = null;
  if (degreeLevelId) {
    const [d] = await db
      .select({ title: degree_level_configs.title })
      .from(degree_level_configs)
      .where(eq(degree_level_configs.id, degreeLevelId))
      .limit(1);
    degreeTitle = d?.title ?? null;
  }

  return {
    id: sub.id,
    universityId,
    applicantSubmissionId: sub.id,
    trackingCode,
    fullName,
    fatherName: null,
    nationalCode: nationalCode || null,
    birthCertNo: null,
    birthCertSeries: null,
    mobile: mobile || null,
    email: null,
    address: null,
    postalCode: null,
    studentCode: trackingCode,
    major: majorName,
    degree: degreeTitle,
    entryYear,
    termTitle: null,
    statusTitle: sub.status === 'SUBMITTED' ? 'ثبت نهایی شده' : 'در حال تکمیل',
  };
}

/** ثبت ممیزی تولید فرم چاپی توسط خود داوطلب (بدون PII و با دامنهٔ دانشگاه/پرونده). */
export async function recordApplicantPrintFormGenerated(input: {
  universityId: number;
  submissionId: number;
  kind: PrintFormKind;
  copy: PrintCopyKind;
  generatedAtIso?: string;
}): Promise<RecordPrintFormGeneratedResult> {
  if (!isRealUniversityId(input.universityId)) {
    throw new Error('دانشگاه فعال مشخص نیست.');
  }
  const submissionId = positiveId(input.submissionId);
  if (!submissionId) throw new Error('پروندهٔ داوطلب مشخص نیست.');

  const parsed = input.generatedAtIso ? new Date(input.generatedAtIso) : null;
  const generatedAtIso =
    parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : new Date().toISOString();

  const details = {
    ...buildPrintFormAuditDetails({
      universityId: input.universityId,
      kind: input.kind,
      copy: input.copy,
      studentId: null,
      version: PRINT_FORM_VERSION,
      generatedAtIso,
    }),
    applicantSubmissionId: submissionId,
  };

  await db.transaction(async (tx) => {
    await writeAuditEntry(tx, {
      actorUserId: null,
      action: PRINT_FORM_GENERATED_ACTION,
      entityType: PRINT_FORM_APPLICANT_ENTITY_TYPE,
      entityId: submissionId,
      details: JSON.stringify(details),
    });
  });

  return { generatedAtIso, version: PRINT_FORM_VERSION };
}

export type PrintFormGenerationHistoryItem = {
  id: number;
  kind: string;
  copy: string;
  version: string;
  generatedAtIso: string;
  generatedAtJalali: string;
};

function unwrapAuditDetails(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const outer = JSON.parse(raw) as Record<string, unknown>;
    let inner: unknown = outer;
    if (outer && typeof outer === 'object' && outer.auditFormat === 'afagh-audit-v2') {
      inner = typeof outer.data === 'string' ? JSON.parse(outer.data) : outer.data;
    }
    return inner && typeof inner === 'object' ? (inner as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * شمارش و فهرست کوتاه تولید فرم‌های چاپی دانشجو از روی audit_logs
 * (`PRINT_FORM_GENERATED`) — فقط دامنهٔ دانشگاه/دانشجو و دادهٔ غیرحساس.
 */
export async function loadPrintFormGenerationHistory(input: {
  universityId: number | null | undefined;
  studentId: number | null | undefined;
  limit?: number;
}): Promise<{ total: number; recent: PrintFormGenerationHistoryItem[] }> {
  if (!isRealUniversityId(input.universityId)) return { total: 0, recent: [] };
  const universityId = input.universityId;
  const studentId = positiveId(input.studentId);
  if (!studentId) return { total: 0, recent: [] };

  const where = and(
    eq(audit_logs.action, PRINT_FORM_GENERATED_ACTION),
    eq(audit_logs.entityType, PRINT_FORM_ENTITY_TYPE),
    eq(audit_logs.entityId, studentId),
  );
  const limit = Math.min(Math.max(Math.trunc(Number(input.limit) || 10), 1), 50);
  const [countRow, rows] = await Promise.all([
    db.select({ n: count() }).from(audit_logs).where(where),
    db
      .select({ id: audit_logs.id, details: audit_logs.details, createdAt: audit_logs.createdAt })
      .from(audit_logs)
      .where(where)
      .orderBy(desc(audit_logs.id))
      .limit(limit),
  ]);

  const recent: PrintFormGenerationHistoryItem[] = [];
  for (const row of rows) {
    const d = unwrapAuditDetails(row.details);
    if (!d) continue;
    if (Number(d.universityId) !== universityId) continue;
    if (d.studentId != null && Number(d.studentId) !== studentId) continue;
    const kind = String(d.kind ?? '').trim() || 'REGISTRATION';
    const copy = String(d.copy ?? '').trim() === 'UNOFFICIAL' ? 'UNOFFICIAL' : 'OFFICIAL';
    const version = String(d.version ?? '').trim() || PRINT_FORM_VERSION;
    const generatedAtIso = String(d.generatedAtIso ?? '').trim();
    const parsed = generatedAtIso ? new Date(generatedAtIso) : (row.createdAt ? new Date(row.createdAt) : null);
    const when = parsed && !Number.isNaN(parsed.getTime()) ? parsed : null;
    recent.push({
      id: row.id,
      kind,
      copy,
      version,
      generatedAtIso: when ? when.toISOString() : '',
      generatedAtJalali: when ? formatJalaliDateTime(when) : '—',
    });
  }

  return { total: Number(countRow[0]?.n ?? 0), recent };
}
