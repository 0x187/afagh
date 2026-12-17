import 'server-only';

/**
 * لایهٔ سرور «فرم‌های چاپی ثبت‌نام/تعهد/تأییدیه» (P2-02):
 * بارگذاری دانشجو فقط در دانشگاه فعال (fail-closed) و ثبت ممیزی تولید فرم.
 * منطق خالص (ماسک، متادیتا، جزئیات ممیزی) در print-forms-core.ts است.
 */
import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { academic_terms, degree_level_configs, majors, students, users } from '@/db/schema';
import { writeAuditEntry } from '@/lib/audit-writer';
import { isRealUniversityId } from '@/lib/university-scope';
import {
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
      nationalCode: users.nationalCode,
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
    nationalCode: row.nationalCode ?? null,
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
