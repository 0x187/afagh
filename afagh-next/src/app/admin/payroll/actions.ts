'use server';

import { revalidatePath } from 'next/cache';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { staff } from '@/db/schema';
import { requireRole } from '@/lib/auth';
import { assertServerActionOrigin } from '@/lib/security';
import { getCurrentUniversity } from '@/lib/university-scope';
import {
  computeTermPayroll, currentTerm, exportBatch, getOverview, getStaffPayslip,
  listPayConfiguration, payMidterm, settleFinal,
} from '@/lib/payroll-engine';

function fail(err: unknown) {
  return { ok: false as const, error: (err as Error)?.message || 'خطای ناشناخته' };
}

export async function payrollOverviewAction() {
  try {
    await requireRole(['ADMIN', 'EDU_EXPERT']);
    const ov = await getOverview();
    return { ok: true as const, term: ov.term, list: ov.list, totals: ov.totals };
  } catch (err) {
    return fail(err);
  }
}

export async function payrollComputeAction() {
  try {
    const og = await assertServerActionOrigin();
    if (!og.ok) return fail(og.error);
    const user = await requireRole(['ADMIN', 'EDU_EXPERT']);
    const res = await computeTermPayroll(user.id);
    revalidatePath('/admin/payroll');
    return { ...res, ok: true as const };
  } catch (err) {
    return fail(err);
  }
}

export async function payrollPayslipAction(staffId: number) {
  try {
    await requireRole(['ADMIN', 'EDU_EXPERT']);
    // 🔒 مرز دانشگاه: فیش حقوقی هر استاد فقط برای کاربران مجاز همان دانشگاه
    //    (پیش‌تر با یک staffId دلخواه، محاسبهٔ حقوق هر استاد خوانده می‌شد).
    const { canActOnUniversity } = await import('@/lib/university-scope');
    const [st] = await db
      .select({ universityId: staff.universityId })
      .from(staff)
      .where(eq(staff.id, staffId))
      .limit(1);
    if (!st) return { ok: false as const, error: 'استاد یافت نشد.' };
    if (st.universityId != null && !(await canActOnUniversity(st.universityId))) {
      return { ok: false as const, error: 'این استاد در دانشگاه شما نیست.' };
    }
    const slip = await getStaffPayslip(staffId);
    return { ok: true as const, ...slip };
  } catch (err) {
    return fail(err);
  }
}

export async function payrollMidtermAction(staffId: number) {
  try {
    const og = await assertServerActionOrigin();
    if (!og.ok) return fail(og.error);
    const user = await requireRole(['ADMIN']);
    const res = await payMidterm(staffId, user.id);
    revalidatePath('/admin/payroll');
    return { ...res, ok: true as const };
  } catch (err) {
    return fail(err);
  }
}

export async function payrollSettleAction(staffId: number) {
  try {
    const og = await assertServerActionOrigin();
    if (!og.ok) return fail(og.error);
    const user = await requireRole(['ADMIN']);
    const res = await settleFinal(staffId, user.id);
    revalidatePath('/admin/payroll');
    return { ...res, ok: true as const };
  } catch (err) {
    return fail(err);
  }
}

export async function payrollExportAction() {
  try {
    const og = await assertServerActionOrigin();
    if (!og.ok) return fail(og.error);
    await requireRole(['ADMIN', 'EDU_EXPERT']);
    const res = await exportBatch();
    return { ...res, ok: true as const };
  } catch (err) {
    return fail(err);
  }
}

export async function payrollConfigAction() {
  try {
    await requireRole(['ADMIN', 'EDU_EXPERT']);
    const uni = await getCurrentUniversity().catch(() => null);
    const term = await currentTerm().catch(() => null);
    const cfg = await listPayConfiguration(uni?.id, term?.id);
    return {
      ok: true as const,
      year: cfg.year,
      termId: term?.id ?? null,
      coefs: cfg.coefs,
      crowded: cfg.crowded,
      sessions: cfg.sessions,
      midterm: cfg.midterm,
      rates: cfg.rates.map(r => ({
        academicRank: r.academicRank, degree: r.degree,
        academicBase: r.academicBase ?? null,
        baseRatePerUnit: Number(r.baseRatePerUnit), effectiveYear: r.effectiveYear,
      })),
      termRates: cfg.termRates.map(t => ({
        id: t.id, staffId: t.staffId,
        academicRank: t.academicRank, academicBase: t.academicBase,
        hourlyRate: Number(t.hourlyRate),
      })),
      rules: cfg.rules.map(r => ({
        id: r.id, offeringType: r.offeringType, professorRole: r.professorRole,
        academicRank: r.academicRank, expression: r.expression,
        classMode: r.classMode, minStudents: r.minStudents, maxStudents: r.maxStudents,
        perStudentHours: r.perStudentHours, title: r.title,
      })),
    };
  } catch (err) {
    return fail(err);
  }
}

// ─────────────────────────────────────────────────────────────────
// نرخ ساعتی حق‌التدریس هر ترم (teaching_term_rates) — رتبه + پایه
// ─────────────────────────────────────────────────────────────────

export async function saveTermRateAction(input: {
  id?: number;
  academicRank: string;
  academicBase?: string | null;
  hourlyRate: number;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const og = await assertServerActionOrigin();
    if (!og.ok) return fail(og.error);
    await requireRole(['ADMIN', 'EDU_EXPERT', 'FINANCE_EXPERT', 'FINANCE']);
    const { db } = await import('@/db');
    const { teaching_term_rates } = await import('@/db/schema');
    const { and, eq, isNull, or } = await import('drizzle-orm');
    const { getCurrentUniversity } = await import('@/lib/university-scope');
    const { currentTerm } = await import('@/lib/payroll-engine');

    const uni = await getCurrentUniversity().catch(() => null);
    if (!uni) return { ok: false, error: 'دانشگاه فعال نامشخص است.' };
    const term = await currentTerm();
    if (!term) return { ok: false, error: 'ترم جاری مشخص نیست.' };

    const rank = String(input.academicRank ?? '').trim();
    if (!rank) return { ok: false, error: 'رتبهٔ علمی الزامی است.' };
    const hourlyRate = Math.round(Number(input.hourlyRate));
    if (!Number.isFinite(hourlyRate) || hourlyRate <= 0) {
      return { ok: false, error: 'نرخ ساعتی باید عددی بزرگ‌تر از صفر باشد.' };
    }
    const base = input.academicBase == null || String(input.academicBase).trim() === ''
      ? null
      : String(input.academicBase).trim();

    const row = {
      academicRank: rank,
      academicBase: base,
      hourlyRate: String(hourlyRate),
      updatedAt: new Date(),
    };

    if (input.id) {
      const [own] = await db.select({ universityId: teaching_term_rates.universityId })
        .from(teaching_term_rates).where(eq(teaching_term_rates.id, Number(input.id))).limit(1);
      if (!own) return { ok: false, error: 'نرخ ترمی یافت نشد.' };
      if (own.universityId !== null && own.universityId !== uni.id) {
        return { ok: false, error: 'نرخ ترمی متعلق به دانشگاه دیگری است.' };
      }
      await db.update(teaching_term_rates).set(row).where(and(
        eq(teaching_term_rates.id, Number(input.id)),
        or(eq(teaching_term_rates.universityId, uni.id), isNull(teaching_term_rates.universityId)),
      ));
    } else {
      await db.insert(teaching_term_rates).values({
        termId: term.id, staffId: null, ...row, universityId: uni.id,
      });
    }
    revalidatePath('/admin/payroll');
    return { ok: true };
  } catch (err) {
    return fail(err);
  }
}

export async function deleteTermRateAction(id: number): Promise<{ ok: boolean; error?: string }> {
  try {
    const og = await assertServerActionOrigin();
    if (!og.ok) return fail(og.error);
    await requireRole(['ADMIN', 'EDU_EXPERT', 'FINANCE_EXPERT', 'FINANCE']);
    const { db } = await import('@/db');
    const { teaching_term_rates } = await import('@/db/schema');
    const { and, eq, isNull, or } = await import('drizzle-orm');
    const { getCurrentUniversity } = await import('@/lib/university-scope');
    const uni = await getCurrentUniversity().catch(() => null);
    if (!uni) return { ok: false, error: 'دانشگاه فعال نامشخص است.' };
    const [own] = await db.select({ universityId: teaching_term_rates.universityId })
      .from(teaching_term_rates).where(eq(teaching_term_rates.id, Number(id))).limit(1);
    if (!own) return { ok: false, error: 'نرخ ترمی یافت نشد.' };
    if (own.universityId !== null && own.universityId !== uni.id) {
      return { ok: false, error: 'نرخ ترمی متعلق به دانشگاه دیگری است.' };
    }
    await db.delete(teaching_term_rates).where(and(
      eq(teaching_term_rates.id, Number(id)),
      or(eq(teaching_term_rates.universityId, uni.id), isNull(teaching_term_rates.universityId)),
    ));
    revalidatePath('/admin/payroll');
    return { ok: true };
  } catch (err) {
    return fail(err);
  }
}

// ─────────────────────────────────────────────────────────────────
// مدیریت ضرایب تدریس (teaching_coefficients)
// ─────────────────────────────────────────────────────────────────

export async function getTeachingCoefficientsAction() {
  try {
    await requireRole(['ADMIN', 'EDU_EXPERT']);
    const { db } = await import('@/db');
    const { teaching_coefficients } = await import('@/db/schema');
    const { or, eq, isNull } = await import('drizzle-orm');
    const { getCurrentUniversity } = await import('@/lib/university-scope');
    const uni = await getCurrentUniversity().catch(() => null);
    const rows = await db.select().from(teaching_coefficients)
      .where(uni ? or(eq(teaching_coefficients.universityId, uni.id), isNull(teaching_coefficients.universityId)) : undefined);
    return { ok: true as const, coefficients: rows };
  } catch (err) {
    return fail(err);
  }
}

export async function updateTeachingCoefficientAction(ruleName: string, multiplier: number) {
  try {
    const og = await assertServerActionOrigin();
    if (!og.ok) return fail(og.error);
    const user = await requireRole(['ADMIN']);
    const { db } = await import('@/db');
    const { teaching_coefficients } = await import('@/db/schema');
    const { and, eq, isNull, or } = await import('drizzle-orm');
    const { getCurrentUniversity } = await import('@/lib/university-scope');
    const uni = await getCurrentUniversity().catch(() => null);
    if (!uni) return fail(new Error('دانشگاه فعال نامشخص است.'));
    const uniScope = or(eq(teaching_coefficients.universityId, uni.id), isNull(teaching_coefficients.universityId));
    const [cur] = await db.select({ universityId: teaching_coefficients.universityId })
      .from(teaching_coefficients).where(and(eq(teaching_coefficients.ruleName, ruleName), uniScope)).limit(1);
    if (!cur) return fail(new Error('ضریب یافت نشد یا متعلق به دانشگاه دیگری است.'));

    await db
      .update(teaching_coefficients)
      .set({ multiplier: String(multiplier) })
      .where(and(eq(teaching_coefficients.ruleName, ruleName), uniScope));

    revalidatePath('/admin/payroll');
    return { ok: true as const };
  } catch (err) {
    return fail(err);
  }
}

export async function upsertTeachingCoefficientAction(ruleName: string, multiplier: number) {
  try {
    const og = await assertServerActionOrigin();
    if (!og.ok) return fail(og.error);
    const user = await requireRole(['ADMIN']);
    const { db } = await import('@/db');
    const { teaching_coefficients } = await import('@/db/schema');
    const { and, eq, isNull, or } = await import('drizzle-orm');
    const { getCurrentUniversity } = await import('@/lib/university-scope');
    const uni = await getCurrentUniversity().catch(() => null);
    if (!uni) return fail(new Error('دانشگاه فعال نامشخص است.'));
    const uniScope = or(eq(teaching_coefficients.universityId, uni.id), isNull(teaching_coefficients.universityId));

    const existing = await db
      .select()
      .from(teaching_coefficients)
      .where(and(eq(teaching_coefficients.ruleName, ruleName), uniScope))
      .limit(1);

    if (existing.length > 0) {
      await db
        .update(teaching_coefficients)
        .set({ multiplier: String(multiplier) })
        .where(and(eq(teaching_coefficients.ruleName, ruleName), uniScope));
    } else {
      await db.insert(teaching_coefficients).values({ universityId: uni.id, ruleName, multiplier: String(multiplier) });
    }
    
    revalidatePath('/admin/payroll');
    return { ok: true as const };
  } catch (err) {
    return fail(err);
  }
}

// ─────────────────────────────────────────────────────────────────
// مدیریت قوانین محاسبه حق‌التدریس (payroll_calculation_rules)
// ─────────────────────────────────────────────────────────────────

export async function getPayrollCalculationRulesAction() {
  try {
    await requireRole(['ADMIN', 'EDU_EXPERT']);
    const { db } = await import('@/db');
    const { payroll_calculation_rules } = await import('@/db/schema');
    const { and, eq, isNull, or } = await import('drizzle-orm');
    const { getCurrentUniversity } = await import('@/lib/university-scope');
    const uni = await getCurrentUniversity().catch(() => null);
    const rows = await db
      .select()
      .from(payroll_calculation_rules)
      .where(and(
        eq(payroll_calculation_rules.isActive, 1),
        uni ? or(eq(payroll_calculation_rules.universityId, uni.id), isNull(payroll_calculation_rules.universityId)) : undefined,
      ));
    return { ok: true as const, rules: rows };
  } catch (err) {
    return fail(err);
  }
}

export type PayrollRuleInput = {
  offeringType?: string | null;
  professorRole?: string | null;
  academicRank?: string | null;
  expression?: string | null;
  departmentId?: number | null;
  courseType?: string | null;
  repeatNumber?: number | null;
  flatBase?: number | null;
  classMode?: string | null;
  minStudents?: number | null;
  maxStudents?: number | null;
  perStudentHours?: number | null;
  title: string;
  isActive?: number;
};

/** نگاشت ورودی اکشن → ستون‌های جدول قوانین (عبارت جایگزینِ ضرایب قدیمی) */
function ruleValues(data: PayrollRuleInput) {
  return {
    offeringType: data.offeringType ?? null,
    professorRole: data.professorRole ?? null,
    academicRank: data.academicRank ?? null,
    expression: data.expression ?? null,
    departmentId: data.departmentId ?? null,
    courseType: data.courseType ?? null,
    repeatNumber: data.repeatNumber ?? null,
    flatBase: data.flatBase?.toString() ?? null,
    classMode: data.classMode ?? 'ANY',
    minStudents: data.minStudents ?? null,
    maxStudents: data.maxStudents ?? null,
    perStudentHours: data.perStudentHours?.toString() ?? null,
    title: data.title,
    isActive: data.isActive ?? 1,
  };
}

export async function createPayrollCalculationRuleAction(data: PayrollRuleInput) {
  try {
    const og = await assertServerActionOrigin();
    if (!og.ok) return fail(og.error);
    const user = await requireRole(['ADMIN']);
    const { db } = await import('@/db');
    const { payroll_calculation_rules } = await import('@/db/schema');
    const { getCurrentUniversity } = await import('@/lib/university-scope');
    const uni = await getCurrentUniversity().catch(() => null);
    if (!uni) return fail(new Error('دانشگاه فعال نامشخص است.'));

    await db.insert(payroll_calculation_rules).values({
      universityId: uni.id,
      ...ruleValues(data),
    });

    revalidatePath('/admin/payroll');
    return { ok: true as const };
  } catch (err) {
    return fail(err);
  }
}

export async function updatePayrollCalculationRuleAction(id: number, data: PayrollRuleInput) {
  try {
    const og = await assertServerActionOrigin();
    if (!og.ok) return fail(og.error);
    const user = await requireRole(['ADMIN']);
    const { db } = await import('@/db');
    const { payroll_calculation_rules } = await import('@/db/schema');
    const { and, eq, isNull, or } = await import('drizzle-orm');
    const { getCurrentUniversity } = await import('@/lib/university-scope');
    const uni = await getCurrentUniversity().catch(() => null);
    if (!uni) return fail(new Error('دانشگاه فعال نامشخص است.'));
    const [cur] = await db.select({ universityId: payroll_calculation_rules.universityId })
      .from(payroll_calculation_rules).where(eq(payroll_calculation_rules.id, id)).limit(1);
    if (!cur) return fail(new Error('قانون یافت نشد.'));
    if (cur.universityId !== null && cur.universityId !== uni.id) {
      return fail(new Error('قانون متعلق به دانشگاه دیگری است.'));
    }

    await db
      .update(payroll_calculation_rules)
      .set({ ...ruleValues(data), updatedAt: new Date() })
      .where(and(
        eq(payroll_calculation_rules.id, id),
        or(eq(payroll_calculation_rules.universityId, uni.id), isNull(payroll_calculation_rules.universityId)),
      ));
    
    revalidatePath('/admin/payroll');
    return { ok: true as const };
  } catch (err) {
    return fail(err);
  }
}

export async function deletePayrollCalculationRuleAction(id: number) {
  try {
    const og = await assertServerActionOrigin();
    if (!og.ok) return fail(og.error);
    const user = await requireRole(['ADMIN']);
    const { db } = await import('@/db');
    const { payroll_calculation_rules } = await import('@/db/schema');
    const { and, eq, isNull, or } = await import('drizzle-orm');
    const { getCurrentUniversity } = await import('@/lib/university-scope');
    const uni = await getCurrentUniversity().catch(() => null);
    if (!uni) return fail(new Error('دانشگاه فعال نامشخص است.'));
    const [cur] = await db.select({ universityId: payroll_calculation_rules.universityId })
      .from(payroll_calculation_rules).where(eq(payroll_calculation_rules.id, id)).limit(1);
    if (!cur) return fail(new Error('قانون یافت نشد.'));
    if (cur.universityId !== null && cur.universityId !== uni.id) {
      return fail(new Error('قانون متعلق به دانشگاه دیگری است.'));
    }

    await db
      .delete(payroll_calculation_rules)
      .where(and(
        eq(payroll_calculation_rules.id, id),
        or(eq(payroll_calculation_rules.universityId, uni.id), isNull(payroll_calculation_rules.universityId)),
      ));
    
    revalidatePath('/admin/payroll');
    return { ok: true as const };
  } catch (err) {
    return fail(err);
  }
}
