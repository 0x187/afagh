import Link from 'next/link';
import { requireRole } from '@/lib/auth';
import { currentTerm } from '@/lib/payroll-engine';
import { getScopedOverview } from '@/lib/payroll-approvals';
import { getCurrentUniversity } from '@/lib/university-scope';
import { getTermScope } from '@/lib/term-scope';
import { getSetting } from '@/lib/settings';
import LivePayrollClient from './LivePayrollClient';
import PayrollEngineClient from './PayrollEngineClient';
import { getPrintIssuer } from '@/lib/print-issuer';

export const dynamic = 'force-dynamic';

type Tab = 'live' | 'simulator';

/**
 * میز کار حق‌التدریس:
 * • «محاسبهٔ واقعی» — دادهٔ زنده از موتور مالی (payroll-engine) روی PostgreSQL
 * • «شبیه‌ساز سناریو» — پیش‌نمایش رابط کاربری با دادهٔ نمونه (بدون نوشتن در دیتابیس)
 */
export default async function PayrollPage(props: { searchParams: Promise<{ tab?: string }> }) {
 // زنجیرهٔ تأیید فیش: مدیر گروه (دامنهٔ گروه خودش) + معاونت آموزشی هم کارتابل را می‌بینند
 const user = await requireRole(['ADMIN', 'EDU_EXPERT', 'VICE_EDU', 'FINANCE_EXPERT', 'FINANCE', 'DEP_HEAD']);
 const isFinance = user.roles.some(r => r === 'FINANCE_EXPERT' || r === 'FINANCE');

 const sp = await props.searchParams;
 const tab: Tab = sp?.tab === 'simulator' ? 'simulator' : 'live';

 if (tab === 'simulator') {
 // نام دانشگاه برای سربرگ ابلاغیه/فیش — از دانشگاه فعال و سپس تنظیمات سراسری (بدون هاردکد)
 const uni = await getCurrentUniversity().catch(() => null);
 const uniTitle = uni?.title && uni.title !== '—'
 ? uni.title
 : (await getSetting('UNIVERSITY_NAME').catch(() => '')) || null;
 // عنوان ترمِ انتخابی از سوییچر سربرگ (کوکی afagh_term) — همان الگوی کارتابل مالی
 const termScope = await getTermScope(uni?.id ?? null).catch(() => null);
 const scopeTermTitle = termScope?.selectedId
 ? (termScope.terms.find((t) => t.id === termScope.selectedId)?.title ?? null)
 : null;
 const issuer = await getPrintIssuer();
 return <PayrollEngineClient universityTitle={uniTitle} termTitle={scopeTermTitle} issuerName={issuer?.name ?? null} issuerRole={issuer?.role ?? null} />;
 }

 const term = await currentTerm();
 // نمای دامنه‌دار: مدیر گروهِ خالص فقط فیش‌های گروه خودش را می‌بیند (داخل getScopedOverview)
 const overview = term ? await getScopedOverview().catch(() => null) : null;

 const tabLink = (href: string, label: string, active: boolean) => (
  <Link
   prefetch={false}
   href={href}
   className={active ? 'inline-flex min-h-[44px] items-center rounded-lg bg-slate-800 px-3 py-1.5 text-white' : 'inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 px-3 py-1.5 text-slate-700 hover:bg-slate-50'}
  >
   {label}
  </Link>
 );

 return (
 <div className="space-y-4 p-4" dir="rtl">
 <h1 className="sr-only">حق‌التدریس و میز کار حقوق</h1>
 <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2 text-sm" aria-label="نمای اصلی حقوق">
          <Link prefetch={false} href="/admin/payroll?tab=live" className={tab === 'live' ? 'inline-flex min-h-[44px] items-center rounded-lg bg-slate-800 px-3 py-1.5 text-white' : 'inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 px-3 py-1.5 text-slate-700 hover:bg-slate-50'}>محاسبهٔ واقعی</Link>
          <Link prefetch={false} href="/admin/payroll?tab=simulator" className={(tab as string) === 'simulator' ? 'inline-flex min-h-[44px] items-center rounded-lg bg-slate-800 px-3 py-1.5 text-white' : 'inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 px-3 py-1.5 text-slate-700 hover:bg-slate-50'}>شبیه‌ساز سناریو (دادهٔ نمونه)</Link>
        </div>
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
          <p className="mb-2 text-2xs font-bold text-slate-500">بخش‌های مرتبط</p>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Link prefetch={false} href="/admin/payroll/coverage" className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-slate-700 hover:bg-slate-50">پوشش فرمول‌ها</Link>
            <Link prefetch={false} href="/admin/payroll/teaching-roles" className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-slate-700 hover:bg-slate-50">نقش تدریس در درس‌ها</Link>
            <Link prefetch={false} href="/admin/payroll/roles" className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-slate-700 hover:bg-slate-50">سمت‌ها و انتساب حکمی</Link>
            <Link prefetch={false} href="/admin/payroll/decrees" className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-slate-700 hover:bg-slate-50">احکام حکومتی</Link>
            <Link prefetch={false} href="/admin/payroll/thesis" className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-slate-700 hover:bg-slate-50">حق‌الزحمه پایان‌نامه</Link>
            <Link prefetch={false} href="/admin/payroll/regulations" className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-slate-700 hover:bg-slate-50">نسخه‌های آیین‌نامه</Link>
            <Link prefetch={false} href="/admin/payroll/exam-payments" className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-slate-700 hover:bg-slate-50">پرداخت‌های امتحانی</Link>
            <Link prefetch={false} href="/admin/payroll/objections" className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-slate-700 hover:bg-slate-50">اعتراض‌ها</Link>
          </div>
        </div>
      </div>
      {isFinance && (
        <Link
          prefetch={false}
          href="/admin/student-finance"
          className="flex items-center justify-between rounded-xl border border-emerald-300 bg-emerald-50 p-3.5 text-sm text-emerald-900 hover:bg-emerald-100 transition-colors"
        >
          <span className="font-bold"><span aria-hidden="true">💳</span> امور مالی دانشجویان — شهریه، دفتر مالی و بدهی دانشجویان</span>
          <span className="font-extrabold">←</span>
        </Link>
      )}

      {!term ? (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-800">
          ترم جاری مشخص نیست. ابتدا در «مدیریت ترم‌ها» یک ترم را به‌عنوان ترم جاری علامت بزنید.
        </div>
      ) : null}

      {term && overview ? (
        <LivePayrollClient initialTerm={overview.term} initialList={overview.list} initialTotals={overview.totals} userRoles={user.roles} />
      ) : null}
    </div>
  );
}
