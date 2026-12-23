'use server';

import { revalidatePath } from 'next/cache';
import { and, eq, isNull, or } from 'drizzle-orm';
import { db } from '@/db';
import { academic_terms, majors, term_financial_rules, tuition_rules } from '@/db/schema';
import { requireRole } from '@/lib/auth';
import { assertServerActionOrigin } from '@/lib/security';
import { getCurrentUniversity } from '@/lib/university-scope';
import { mapLegacyFeeRules, normalizeEquivFixedMode, termTypeOf } from '@/lib/tuition-rules';
import { saveSettings } from '@/lib/settings';

const FINANCE = ['ADMIN', 'FINANCE_EXPERT', 'FINANCE'];

export type FeeRuleInput = {
  id?: number;
  degreeLevelId?: number | null;
  majorId?: number | null;
  termType?: string | null;
  offeringType?: string | null;
  fixedTuition: number;
  perUnitTuition: number;
  effectiveFromYear?: number | null;
  isActive?: boolean;
  note?: string | null;
};

const clean = (v: unknown): string | null => {
  const s = String(v ?? '').trim();
  return s === '' || s === 'null' || s === 'undefined' ? null : s;
};
const numOr = (v: unknown, d = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : d;
};

/** ایجاد یا به‌روزرسانی یک قاعدهٔ شهریه (جدول یکپارچهٔ tuition_rules) */
export async function saveFeeRuleAction(input: FeeRuleInput): Promise<{ ok: boolean; error?: string }> {
  const og = await assertServerActionOrigin();
  if (!og.ok) return { ok: false, error: og.error };
  await requireRole(FINANCE);

  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return { ok: false, error: 'دانشگاه فعال نامشخص است.' };

  const fixedTuition = numOr(input.fixedTuition);
  const perUnitTuition = numOr(input.perUnitTuition);
  if (fixedTuition === 0 && perUnitTuition === 0) {
    return { ok: false, error: 'دست‌کم یکی از مقادیر «شهریهٔ ثابت» یا «شهریهٔ هر واحد» باید بزرگ‌تر از صفر باشد.' };
  }

  const requestedDegreeLevelId = input.degreeLevelId ? Number(input.degreeLevelId) : null;
  const majorId = input.majorId ? Number(input.majorId) : null;
  let degreeLevelId = requestedDegreeLevelId;
  if (majorId) {
    const [major] = await db.select({ id: majors.id, degreeLevelId: majors.degreeLevelId }).from(majors)
      .where(and(
        eq(majors.id, majorId),
        or(eq(majors.universityId, uni.id), isNull(majors.universityId)),
      )).limit(1);
    if (!major) return { ok: false, error: 'رشتهٔ انتخاب‌شده در این دانشگاه تعریف نشده است.' };
    if (requestedDegreeLevelId && major.degreeLevelId !== requestedDegreeLevelId) {
      return { ok: false, error: 'رشتهٔ انتخاب‌شده با مقطع انتخابی هم‌خوانی ندارد.' };
    }
    // مقطعِ رشته منبع معتبر است؛ حتی اگر کلاینت آن را خالی فرستاده باشد.
    degreeLevelId = major.degreeLevelId;
  }

  const row = {
    degreeLevelId,
    majorId,
    termType: clean(input.termType),
    offeringType: clean(input.offeringType),
    // در جدول یکپارچه، «شهریهٔ هر واحد» در هر سه سطل (نظری/عملی/عمومی) یکسان می‌نشیند
    fixedAmount: String(fixedTuition),
    perUnitTheory: String(perUnitTuition),
    perUnitPractical: String(perUnitTuition),
    perUnitGeneral: String(perUnitTuition),
    entryYearFrom: input.effectiveFromYear ? Number(input.effectiveFromYear) : null,
    isActive: input.isActive === false ? 0 : 1,
    note: clean(input.note),
    updatedAt: new Date(),
  };

  if (input.id) {
    const [existing] = await db.select({ universityId: tuition_rules.universityId })
      .from(tuition_rules).where(eq(tuition_rules.id, Number(input.id))).limit(1);
    if (!existing) return { ok: false, error: 'قاعده یافت نشد.' };
    if (existing.universityId !== null && existing.universityId !== uni.id) {
      return { ok: false, error: 'قاعده متعلق به دانشگاه دیگری است.' };
    }
    await db.update(tuition_rules).set(row).where(and(
      eq(tuition_rules.id, Number(input.id)),
      or(eq(tuition_rules.universityId, uni.id), isNull(tuition_rules.universityId)),
    ));
  } else {
    await db.insert(tuition_rules).values({ ...row, universityId: uni.id });
  }

  revalidatePath('/admin/tuition');
  return { ok: true };
}

/** حذف یک قاعدهٔ شهریه */
export async function deleteFeeRuleAction(id: number): Promise<{ ok: boolean; error?: string }> {
  const og = await assertServerActionOrigin();
  if (!og.ok) return { ok: false, error: og.error };
  await requireRole(FINANCE);
  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return { ok: false, error: 'دانشگاه فعال نامشخص است.' };
  const [row] = await db.select({ universityId: tuition_rules.universityId })
    .from(tuition_rules).where(eq(tuition_rules.id, Number(id))).limit(1);
  if (!row) return { ok: false, error: 'قاعده یافت نشد.' };
  if (row.universityId !== null && row.universityId !== uni.id) {
    return { ok: false, error: 'قاعده متعلق به دانشگاه دیگری است.' };
  }
  await db.delete(tuition_rules).where(and(
    eq(tuition_rules.id, Number(id)),
    or(eq(tuition_rules.universityId, uni.id), isNull(tuition_rules.universityId)),
  ));
  revalidatePath('/admin/tuition');
  return { ok: true };
}

/**
 * درون‌ریزی قواعد مالی قدیمی (`term_financial_rules`) در موتور جدید (`tuition_rules`).
 *
 * چرا لازم است: ماژول مهاجرت داده‌ها جدول قدیمی را پر می‌کند، ولی موتور شهریه از
 * جدول یکپارچه می‌خواند. بدون این پل، پس از مهاجرت هیچ قاعده‌ای وجود ندارد و شهریه
 * بی‌صدا «صفر» محاسبه می‌شود.
 *
 * رفتار:
 *  - قواعد به ازای (مقطع، نوع ترم) جمع می‌شوند و نرخ آخرین ترم برنده است؛
 *  - `entryYearFrom` خالی می‌ماند: در موتور جدید این فیلد با «سال ورودی دانشجو»
 *    مقایسه می‌شود، ولی جدول قدیمی بُعد ورودی ندارد. پر کردنش از روی سال ترم باعث
 *    می‌شد دانشجویان ورودی قدیمی‌تر نرخ را از دست بدهند؛
 *  - قواعد تکراری (همان مقطع+نوع ترم+سال) دوباره ساخته نمی‌شوند → اجرایش بی‌خطر و تکرارپذیر است؛
 *  - `offeringType` خالی می‌ماند، چون جدول قدیمی این تفکیک را ندارد؛ نرخ خاص
 *    معادل‌سازی (TRANSFER) را مدیر باید خودش در همین صفحه تعریف کند.
 */
export async function importLegacyFeeRulesAction(): Promise<{
  ok: boolean;
  error?: string;
  created?: number;
  skipped?: number;
}> {
  const og = await assertServerActionOrigin();
  if (!og.ok) return { ok: false, error: og.error };
  await requireRole(FINANCE);

  const uni = await getCurrentUniversity().catch(() => null);
  if (!uni) return { ok: false, error: 'دانشگاه فعال نامشخص است.' };
  const legacy = await db
    .select({
      id: term_financial_rules.id,
      degreeLevelId: term_financial_rules.degreeLevelId,
      fixedTuition: term_financial_rules.fixedTuition,
      perUnitTuition: term_financial_rules.perUnitTuition,
      termId: academic_terms.id,
      termCode: academic_terms.termCode,
      termType: academic_terms.termType,
      isSummer: academic_terms.isSummer,
    })
    .from(term_financial_rules)
    .innerJoin(academic_terms, eq(academic_terms.id, term_financial_rules.termId))
    .where(and(
      or(eq(term_financial_rules.universityId, uni.id), isNull(term_financial_rules.universityId)),
      or(eq(academic_terms.universityId, uni.id), isNull(academic_terms.universityId)),
    ));

  const drafts = mapLegacyFeeRules(
    legacy.map((r) => ({
      degreeLevelId: r.degreeLevelId,
      termType: termTypeOf({ termType: r.termType, termCode: r.termCode, isSummer: r.isSummer }),
      termCode: r.termCode,
      fixedTuition: r.fixedTuition,
      perUnitTuition: r.perUnitTuition,
      termSortKey: r.termId ?? 0,
    })),
  );

  let created = 0;
  let skipped = 0;
  for (const d of drafts) {
    // بررسی تکراری: NULL باید با isNull سنجیده شود. (eq(col, -1) هرگز مطابقت
    // نمی‌کند و باعث درج قاعدهٔ تکراری در هر اجرا می‌شد.)
    const exists = await db
      .select({ id: tuition_rules.id })
      .from(tuition_rules)
      .where(
        and(
          or(eq(tuition_rules.universityId, uni.id), isNull(tuition_rules.universityId)),
          d.degreeLevelId == null
            ? isNull(tuition_rules.degreeLevelId)
            : eq(tuition_rules.degreeLevelId, d.degreeLevelId),
          eq(tuition_rules.termType, d.termType),
          isNull(tuition_rules.majorId),
          isNull(tuition_rules.offeringType),
          d.effectiveFromYear == null
            ? isNull(tuition_rules.entryYearFrom)
            : eq(tuition_rules.entryYearFrom, d.effectiveFromYear),
        ),
      )
      .limit(1);
    if (exists.length) { skipped++; continue; }

    await db.insert(tuition_rules).values({
      universityId: uni.id,
      degreeLevelId: d.degreeLevelId,
      majorId: null,
      termType: d.termType,
      offeringType: null,
      entryYearFrom: d.effectiveFromYear,
      entryYearTo: null,
      fixedAmount: String(d.fixedTuition),
      perUnitTheory: String(d.perUnitTuition),
      perUnitPractical: String(d.perUnitTuition),
      perUnitGeneral: String(d.perUnitTuition),
      isActive: 1,
      note: d.note,
      updatedAt: new Date(),
    });
    created++;
  }

  revalidatePath('/admin/tuition');
  return { ok: true, created, skipped };
}

/**
 * ذخیرهٔ سیاست شهریهٔ ثابت معادل‌سازی (تنظیم EQUIV_FIXED_TUITION_MODE).
 * مقدار پیش از ذخیره نرمال‌سازی می‌شود تا مقدار نامعتبر در دیتابیس نماند.
 */
export async function setEquivFixedModeAction(mode: string): Promise<{ ok: boolean; error?: string; saved?: string }> {
  const og = await assertServerActionOrigin();
  if (!og.ok) return { ok: false, error: og.error };
  await requireRole(FINANCE);
  const value = normalizeEquivFixedMode(mode);
  await saveSettings({ EQUIV_FIXED_TUITION_MODE: value });
  revalidatePath('/admin/tuition');
  return { ok: true, saved: value };
}
