import { requireRole } from '@/lib/auth';
import { getLockState } from '@/lib/finance-time-control';
import SubHeader from '@/components/SubHeader';
import TimeControlClient from './TimeControlClient';

export const dynamic = 'force-dynamic';

const FINANCE = ['ADMIN', 'FINANCE_EXPERT', 'FINANCE'];

/**
 * صفحهٔ «کنترل زمانی دقیق ثبت مالی»: تعیین پنجرهٔ دورهٔ مالی باز
 * (opens_at … closes_at) و قفل دستی. اِعمال قفل در ثبت‌های مالی با
 * assertEntryAllowed() در اکشن‌های مالی انجام می‌شود.
 */
export default async function FinanceTimeControlPage() {
  await requireRole(FINANCE);
  const state = await getLockState();

  return (
    <div className="space-y-4" dir="rtl">
      {/* ── سربرگ premium ── */}
      <SubHeader
        titleLevel={1}
        title={<><span aria-hidden="true">🔒</span> کنترل زمانی دقیق ثبت مالی</>}
        subtitle="ثبت مالی فقط داخل پنجرهٔ دورهٔ مالی باز و بدون قفل مجاز است؛ خارج از آن، همهٔ اکشن‌های مالی با پیام فارسی رد می‌شوند."
      />

      <TimeControlClient initial={state} />
    </div>
  );
}
