'use server';

import { revalidatePath } from 'next/cache';
import { requireRole } from '@/lib/auth';
import { saveSettings } from '@/lib/settings';
import { parseLeaveRule, parseWithdrawalRules, type LeaveRule, type WithdrawalRule } from '@/lib/leave-tuition';
import { chargeLeaveWithdrawalTuition, resolveSpecialTermCharge } from '@/lib/leave-tuition-charge';
import { getSessionUser } from '@/lib/auth';
import { assertServerActionOrigin, requireStudentScope } from '@/lib/security';
import { tuitionAppliesForStudent } from '@/lib/course-modes';
import { requireStudentUni } from './shared';

const FINANCE = ['ADMIN', 'FINANCE_EXPERT', 'FINANCE'];

/**
 * ذخیرهٔ فرمول شهریهٔ مرخصی و انصراف از پنل «تعاریف موتور مالی».
 *
 * ورودی همان‌جا (سمت سرور) دوباره نرمال می‌شود: ضریب ۰..۵ و واحد ۰..۴۰؛
 * پس یک درخواست دستی نمی‌تواند عددِ بی‌معنا (مثل ضریب ۹۹۹) را ذخیره کند.
 */
export async function saveLeaveWithdrawalRulesAction(input: {
  leave: LeaveRule;
  withdrawal: WithdrawalRule[];
}): Promise<{ ok: boolean; error?: string }> {
  try {
    await requireRole(FINANCE);

    // عبور از parse* هم اعتبارسنجی است و هم نرمال‌سازی (clamp)
    const leave = parseLeaveRule(JSON.stringify(input.leave ?? {}));
    const withdrawal = parseWithdrawalRules(JSON.stringify(input.withdrawal ?? []));

    if (withdrawal.length > 30) return { ok: false, error: 'حداکثر ۳۰ ردیف مقطع مجاز است.' };

    await saveSettings({
      TUITION_LEAVE_RULE: JSON.stringify(leave),
      TUITION_WITHDRAWAL_RULES: JSON.stringify(withdrawal),
    });

    revalidatePath('/admin/finance/rules');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'ذخیرهٔ قاعدهٔ مرخصی/انصراف ناموفق بود.' };
  }
}

/**
 * پیش‌نمایشِ فاکتور مرخصی/انصراف — بدون نوشتن در دفتر مالی.
 * کارشناس پیش از صدور، مبلغ و فرمول را می‌بیند.
 */
export async function previewSpecialTermChargeAction(input: {
  studentId: number;
  termId: number;
}): Promise<{
  ok: boolean;
  error?: string;
  /** کد دورهٔ معاف ⇒ فاکتور صفر ریال صادر میشود (همانند مسیر صدور) */
  exempt?: boolean;
  message?: string;
  preview?: {
    kind: 'LEAVE' | 'WITHDRAWAL';
    statusTitle: string;
    formula: string;
    fixed: number;
    variable: number;
    total: number;
    units?: { theory: number; practical: number; general: number };
  } | null;
}> {
  try {
    await requireRole(FINANCE);
    const og = await assertServerActionOrigin();
    if (!og.ok) return { ok: false, error: og.error };
    const sc = await requireStudentScope(input.studentId);
    if (!sc.ok) return { ok: false, error: sc.error };
    const su = await requireStudentUni(input.studentId);
    if (!su.ok) return { ok: false, error: su.error };

    // همان گیت شمول شهریه که در chargeLeaveWithdrawalTuition اعمال میشود
    const ap = await tuitionAppliesForStudent(input.studentId, su.uniId);
    if (!ap.applies) {
      return {
        ok: true,
        exempt: true,
        preview: null,
        message: `کد دوره «${ap.modeCode ?? '—'}» معاف از سیستم شهریه است؛ مبلغ فاکتور ۰ ریال خواهد بود.`,
      };
    }

    const special = await resolveSpecialTermCharge(input.studentId, input.termId);
    if (!special) return { ok: true, exempt: false, preview: null };
    return {
      ok: true,
      exempt: false,
      preview: {
        kind: special.kind,
        statusTitle: special.statusTitle,
        formula: special.charge.formula,
        fixed: special.charge.fixed,
        variable: special.charge.variable,
        total: special.charge.total,
        units: special.units,
      },
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'خطا در پیش‌نمایش فاکتور.' };
  }
}

/**
 * صدور واقعی فاکتور شهریهٔ مرخصی/انصراف در دفتر مالی (`TUITION_CHARGE`).
 * همان اکشنی است که کارشناس مالی از صفحهٔ پروندهٔ دانشجو می‌زند.
 */
export async function chargeSpecialTermTuitionAction(input: {
  studentId: number;
  termId: number;
}): Promise<{ ok: boolean; error?: string; amount?: number; formula?: string; statusTitle?: string; exempt?: boolean; message?: string }> {
  try {
    await requireRole(FINANCE);
    const og = await assertServerActionOrigin();
    if (!og.ok) return { ok: false, error: og.error };
    const sc = await requireStudentScope(input.studentId);
    if (!sc.ok) return { ok: false, error: sc.error };
    const su = await requireStudentUni(input.studentId);
    if (!su.ok) return { ok: false, error: su.error };

    const user = await getSessionUser();
    const res = await chargeLeaveWithdrawalTuition(input.studentId, input.termId, user?.id ?? null);
    revalidatePath('/admin/finance/student/' + input.studentId);
    revalidatePath('/admin/finance/desk');
    return {
      ok: true,
      amount: res.charged,
      formula: res.special.charge.formula,
      statusTitle: res.special.statusTitle,
      exempt: res.exempt,
      message: res.exempt
        ? 'کد دوره معاف از سیستم شهریه است؛ فاکتور با مبلغ ۰ ریال ثبت/بهروزرسانی شد.'
        : undefined,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'خطا در صدور فاکتور.' };
  }
}
