'use server';

import { revalidatePath } from 'next/cache';
import { requireRole } from '@/lib/auth';
import { saveSettings } from '@/lib/settings';
import { parseLeaveRule, parseWithdrawalRules, type LeaveRule, type WithdrawalRule } from '@/lib/leave-tuition';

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
