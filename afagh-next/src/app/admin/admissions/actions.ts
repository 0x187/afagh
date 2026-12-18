'use server';

import { friendlyErrorMessage } from '@/lib/user-error';
import { actionFail } from '@/lib/error-engine';
import { revalidatePath } from 'next/cache';
import { requireRole } from '@/lib/auth';
import {
  ensureDefaultSanjeshMappings,
  assignStudentNumbers,
  finalRegisterStudents,
  findExistingRecordsForStaging,
  checkFormulaUniqueness,
  parseAndStageSanjeshData,
  registerManualStudent,
  resyncStagingMappings,
} from '@/lib/admissions-engine';
import { executeIrandocCheck } from '@/lib/api-integrations';
import { isEntryMethod } from '@/lib/entry-methods';
import { db } from '@/db';
import { admissions_staging, majors, sanjesh_mappings, student_id_formula_models, student_id_formulas } from '@/db/schema';
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { getCurrentUniversity } from '@/lib/university-scope';
import { validateFormula } from '@/lib/student-id-formula';

/**
 * 🔒 گاردِ مالکیتِ ردیف‌های صف پذیرش — پیش از هر تصمیم/صدور شماره/ثبت قطعی.
 * بدون این، هر کارشناس با دستکاری `stagingIds` می‌توانست ردیف دانشگاه دیگر را
 * شماره‌دهی یا کنسل کند (IDOR چنددانشگاهی).
 */
async function assertStagingScope(ids: number[]): Promise<string | null> {
  const cleanIds = [...new Set(ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!cleanIds.length) return 'ردیفی برای پردازش انتخاب نشده است.';
  const uni = await getCurrentUniversity().catch(() => null);
  const uniId = Number(uni?.id ?? 0);
  if (!Number.isFinite(uniId) || uniId <= 0) return 'دانشگاه فعال نامشخص است.';
  const rows = await db
    .select({ id: admissions_staging.id, universityId: admissions_staging.universityId })
    .from(admissions_staging)
    .where(inArray(admissions_staging.id, cleanIds));
  if (rows.length !== cleanIds.length) return 'برخی ردیف‌ها یافت نشدند.';
  if (rows.some((r) => r.universityId !== null && r.universityId !== uniId)) {
    return 'ردیفی متعلق به دانشگاه دیگری است.';
  }
  return null;
}

export async function stageSanjeshDataAction(rawText: string, entryYear = 1405) {
  await requireRole(['ADMIN', 'EDU_EXPERT']);

  try {
    // 🔒 دانشگاه فعال روی هر ردیف stage می‌خورد (قبلاً NULL می‌ماند و دانشجوی
    //    حاصل به همهٔ دانشگاه‌ها نمایش داده می‌شد).
    const uni = await getCurrentUniversity().catch(() => null);
    const uniId = Number(uni?.id ?? 0);
    if (!Number.isFinite(uniId) || uniId <= 0) {
      return { ok: false, error: 'دانشگاه فعال نامشخص است — ورود فایل سنجش رد شد.' };
    }
    const staged = await parseAndStageSanjeshData(rawText, entryYear, uniId);
    revalidatePath('/admin/admissions');
    revalidatePath('/admin/students');
    return { ok: true, count: staged.length, items: staged };
  } catch (err: any) {
    return actionFail(err, { message: 'خطا در پردازش فایل سنجش.' });
  }
}

export async function listExistingForStagingAction() {
  await requireRole(['ADMIN', 'EDU_EXPERT']);
  try {
    const uni = await getCurrentUniversity().catch(() => null);
    const items = await findExistingRecordsForStaging(uni?.id ?? null);
    return { ok: true, items };
  } catch (err: any) {
    return { ok: false, error: friendlyErrorMessage(err, 'خطا در بارگذاری پرونده‌های موجود.'), items: [] };
  }
}

export async function setStagingDecisionAction(
  stagingId: number,
  decision: 'ALLOW_DUPLICATE' | 'REJECT' | 'CLEAR' | 'REPLACE',
) {
  await requireRole(['ADMIN', 'EDU_EXPERT']);
  try {
    const scopeErr = await assertStagingScope([stagingId]);
    if (scopeErr) return { ok: false, error: scopeErr };
    if (decision === 'REJECT') {
      await db.update(admissions_staging)
        .set({ status: 'REJECTED', decisionNote: 'REJECTED_BY_ADMIN' })
        .where(eq(admissions_staging.id, stagingId));
    } else if (decision === 'ALLOW_DUPLICATE') {
      await db.update(admissions_staging)
        .set({ status: 'RESOLVED', decisionNote: 'ALLOW_DUPLICATE' })
        .where(eq(admissions_staging.id, stagingId));
    } else if (decision === 'REPLACE') {
      await db.update(admissions_staging)
        .set({ status: 'RESOLVED', decisionNote: 'REPLACED' })
        .where(eq(admissions_staging.id, stagingId));
    } else {
      await db.update(admissions_staging)
        .set({ status: 'RESOLVED', decisionNote: null })
        .where(eq(admissions_staging.id, stagingId));
    }
    revalidatePath('/admin/admissions');
    return { ok: true };
  } catch (err: any) {
    return actionFail(err, { message: 'ثبت تصمیم انجام نشد.' });
  }
}

export async function assignStudentNumbersAction(
  stagingIds: number[],
  entryMethod: string,
  starts?: Record<number, number>,
) {
  await requireRole(['ADMIN', 'EDU_EXPERT']);

  try {
    if (!isEntryMethod(entryMethod)) return { ok: false, error: 'روش ورود را انتخاب کنید.' };
    const scopeErr = await assertStagingScope(stagingIds);
    if (scopeErr) return { ok: false, error: scopeErr };
    const result = await assignStudentNumbers(stagingIds, { entryMethod, starts });
    revalidatePath('/admin/admissions');
    revalidatePath('/admin/students');
    return {
      ok: true,
      count: result.imported.length,
      items: result.imported,
      failures: result.failures,
    };
  } catch (err: any) {
    return actionFail(err, { message: 'خطا در صدور شماره دانشجویی.' });
  }
}

export async function finalRegisterStudentsAction(stagingIds: number[]) {
  await requireRole(['ADMIN', 'EDU_EXPERT']);

  try {
    const scopeErr = await assertStagingScope(stagingIds);
    if (scopeErr) return { ok: false, error: scopeErr };
    const result = await finalRegisterStudents(stagingIds);
    revalidatePath('/admin/admissions');
    revalidatePath('/admin/students');
    return {
      ok: true,
      count: result.imported.length,
      items: result.imported,
      failures: result.failures,
    };
  } catch (err: any) {
    return actionFail(err, { message: 'خطا در ثبت قطعی.' });
  }
}


export async function saveSanjeshMappingAction(sanjeshCode: string, internalMajorId: number, quota?: string) {
  await requireRole(['ADMIN']);

  try {
    const uni = await getCurrentUniversity().catch(() => null);
    if (!uni) return { ok: false, error: 'دانشگاه فعال نامشخص است.' };
    const uniScope = (c: any) => or(eq(c, uni.id), isNull(c));
    // رشتهٔ داخلی باید متعلق به همین دانشگاه (یا سراسری) باشد
    const [mj] = await db.select({ universityId: majors.universityId })
      .from(majors).where(eq(majors.id, internalMajorId)).limit(1);
    if (!mj) return { ok: false, error: 'رشتهٔ داخلی یافت نشد.' };
    if (mj.universityId !== null && mj.universityId !== uni.id) {
      return { ok: false, error: 'رشته متعلق به دانشگاه دیگری است.' };
    }
    const [existing] = await db
      .select()
      .from(sanjesh_mappings)
      .where(and(eq(sanjesh_mappings.sanjeshCode, sanjeshCode), uniScope(sanjesh_mappings.universityId)))
      .limit(1);

    if (existing) {
      await db
        .update(sanjesh_mappings)
        .set({ internalMajorId, ...(quota ? { sanjeshQuota: quota } : {}) })
        .where(and(eq(sanjesh_mappings.id, existing.id), uniScope(sanjesh_mappings.universityId)));
    } else {
      await db.insert(sanjesh_mappings).values({
        universityId: uni.id,
        sanjeshCode,
        internalMajorId,
        sanjeshQuota: quota || 'سهمیه عادی',
        internalQuotaCode: 1,
      });
    }

    // به‌روزرسانی رکورد‌های staging متناظر که در حالت انتظار بودند.
    // ⚠ فقط ردیف‌های **همین کد رشته** — پیش‌تر شرط کد نداشت و نگاشت یک کد،
    // همهٔ ردیف‌های در انتظار (حتی رشته‌های دیگر) را به همان رشته می‌چسباند.
    // ردیف‌هایی که با نسخهٔ قدیمی ساخته شده‌اند، JSON ندارند و خط خام در
    // rawSanjeshData دارند؛ کدشان از profileJson.fields خوانده می‌شود.
    await db
      .update(admissions_staging)
      .set({ mappedMajorId: internalMajorId, status: 'RESOLVED' })
      .where(
        and(
          eq(admissions_staging.status, 'PENDING_MAPPING'),
          sql`(
            (CASE WHEN ${admissions_staging.rawSanjeshData} LIKE '{%'
                  THEN ${admissions_staging.rawSanjeshData}::jsonb ->> 'sanjeshCode' END) = ${sanjeshCode}
            OR
            (CASE WHEN ${admissions_staging.profileJson} LIKE '{%'
                  THEN COALESCE(
                    ${admissions_staging.profileJson}::jsonb #>> '{fields,fieldPlaceCode}',
                    ${admissions_staging.profileJson}::jsonb #>> '{fields,fieldCode}'
                  ) END) = ${sanjeshCode}
          )`,
          uniScope(admissions_staging.universityId),
        ),
      );

    // کمربند ایمنی: هر نگاشتِ دیگری که ردیفش عقب مانده هم همگام می‌شود
    await resyncStagingMappings();

    revalidatePath('/admin/admissions');
    return { ok: true };
  } catch (err: any) {
    return actionFail(err, { message: 'خطا در ذخیره نگاشت.' });
  }
}

export async function saveStudentIdFormulaAction(degreeLevelId: number, formula: string) {  await requireRole(['ADMIN']);

  try {
    const uni = await getCurrentUniversity().catch(() => null);
    if (!uni) return { ok: false, error: 'دانشگاه فعال نامشخص است.' };
    const uniScope = (c: any) => or(eq(c, uni.id), isNull(c));
    const [existing] = await db
      .select()
      .from(student_id_formulas)
      .where(and(eq(student_id_formulas.degreeLevelId, degreeLevelId), uniScope(student_id_formulas.universityId)))
      .limit(1);

    const check = await checkFormulaUniqueness(
      formula,
      degreeLevelId,
      uni.id,
      1405,
      (existing?.currentSequence ?? 0) + 1,
    );
    if (!check.ok) return { ok: false, error: check.error };

    if (existing) {
      await db
        .update(student_id_formulas)
        .set({ formula })
        .where(and(eq(student_id_formulas.id, existing.id), uniScope(student_id_formulas.universityId)));
    } else {
      await db.insert(student_id_formulas).values({
        universityId: uni.id,
        degreeLevelId,
        entryYear: 1405,
        formula,
        currentSequence: 0,
      });
    }

    revalidatePath('/admin/admissions');
    return { ok: true };
  } catch (err: any) {
    return actionFail(err, { message: 'خطا در ذخیره فرمول شماره دانشجویی.' });
  }
}

/** افزودن یک «مدل فرمول» به کتابخانه — الگو، نه فرمولِ فعالِ مقطع */
export async function saveFormulaModelAction(title: string, formula: string, note?: string) {
  await requireRole(['ADMIN']);
  try {
    const t = String(title ?? '').trim();
    const f = String(formula ?? '').trim();
    if (!t) return { ok: false, error: 'عنوان مدل الزامی است.' };
    if (!f) return { ok: false, error: 'فرمول الزامی است.' };

    const errs = validateFormula(f);
    if (errs.length > 0) return { ok: false, error: errs.join(' ؛ ') };

    const uni = await getCurrentUniversity().catch(() => null);
    if (!uni) return { ok: false, error: 'دانشگاه فعال نامشخص است.' };

    const [dup] = await db
      .select({ id: student_id_formula_models.id })
      .from(student_id_formula_models)
      .where(
        and(
          eq(student_id_formula_models.title, t),
          or(eq(student_id_formula_models.universityId, uni.id), isNull(student_id_formula_models.universityId)),
        ),
      )
      .limit(1);
    if (dup) return { ok: false, error: `مدلی با عنوان «${t}» از قبل وجود دارد.` };

    await db.insert(student_id_formula_models).values({
      universityId: uni.id,
      title: t,
      formula: f,
      note: note ? String(note).slice(0, 200) : null,
    });

    revalidatePath('/admin/admissions');
    return { ok: true };
  } catch (err: any) {
    return actionFail(err, { message: 'خطا در ذخیرهٔ مدل فرمول.' });
  }
}

/** حذف یک مدل از کتابخانه (فرمول فعالِ مقطع‌ها دست‌نخورده می‌ماند) */
export async function deleteFormulaModelAction(id: number) {
  await requireRole(['ADMIN']);
  try {
    const uni = await getCurrentUniversity().catch(() => null);
    if (!uni) return { ok: false, error: 'دانشگاه فعال نامشخص است.' };
    await db
      .delete(student_id_formula_models)
      .where(
        and(
          eq(student_id_formula_models.id, id),
          or(eq(student_id_formula_models.universityId, uni.id), isNull(student_id_formula_models.universityId)),
        ),
      );
    revalidatePath('/admin/admissions');
    return { ok: true };
  } catch (err: any) {
    return actionFail(err, { message: 'خطا در حذف مدل فرمول.' });
  }
}

export async function registerManualStudentAction(data: {
  nationalCode: string;
  firstName: string;
  lastName: string;
  mobile: string;
  majorId: number;
  degreeLevelId: number;
  entryYear?: number;
  entryTerm?: number;
  quotaType?: string;
  admissionType?: 'NORMAL' | 'TRANSFER' | 'INTERNATIONAL' | 'FREE_COURSE';
  universityId?: number;
}) {
  await requireRole(['ADMIN', 'EDU_EXPERT']);

  try {
    // دانشگاه هدف همیشه دانشگاه فعال سرور است (ورودی کلاینت نادیده گرفته می‌شود)
    const uni = await getCurrentUniversity().catch(() => null);
    if (!uni) return { ok: false, error: 'دانشگاه فعال نامشخص است.' };
    const res = await registerManualStudent({ ...data, universityId: uni.id });
    revalidatePath('/admin/admissions');
    revalidatePath('/admin/students');
    return { ok: true, student: res };
  } catch (err: any) {
    return actionFail(err, { message: 'خطا در ثبت‌نام دستی دانشجو.' });
  }
}

export async function testIrandocCheckAction(params: {
  nationalCode: string;
  trackingCode: string;
  thesisTitle: string;
  maxAllowedThreshold?: number;
}) {
  await requireRole(['ADMIN', 'EDU_EXPERT']);

  try {
    const res = await executeIrandocCheck(params);
    revalidatePath('/admin/admissions');
    revalidatePath('/admin/workflows');
    return { ok: true, result: res };
  } catch (err: any) {
    return actionFail(err, { message: 'خطا در استعلام ایرانداک.' });
  }
}
