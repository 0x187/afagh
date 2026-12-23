import Link from 'next/link';
import { requireRole } from '@/lib/auth';
import { listMyVirtualOfferings } from './actions';
import ProfVirtualClassesClient from './ProfVirtualClassesClient';
import PanelHero from '@/components/PanelHero';

export const dynamic = 'force-dynamic';

export default async function ProfVirtualClassesPage() {
  await requireRole(['PROFESSOR']);
  const res = await listMyVirtualOfferings();
  const rows = res.ok ? (res.rows ?? []) : [];
  const definedCount = rows.filter((r: any) => !!r.classroom).length;
  const pendingCount = rows.length - definedCount;
  const runningCount = rows.filter((r: any) => r.classroom?.isRunning).length;
  const fa = (n: number) => n.toLocaleString('fa-IR');
  return (
    <div className="max-w-5xl mx-auto space-y-4" dir="rtl">
      <PanelHero
        tone="indigo"
        icon="📡"
        eyebrow="کارتابل استاد"
        title="کلاس‌های مجازی"
        subtitle={<>فقط کلاس‌های <b>نیم‌سال انتخاب‌شده در سوئیچر بالا</b> نمایش داده می‌شوند. برای هر ارائه یک کلاس آنلاین تعریف کنید؛ «شروع جلسه» اتاق مدیریت جلسه را برای شما باز می‌کند.</>}
        stats={[
          { label: 'کل کلاس‌های این نیمسال', value: fa(rows.length), tone: 'text-slate-900 dark:text-slate-100' },
          { label: 'تعریف‌شده', value: fa(definedCount), tone: 'text-emerald-700 dark:text-emerald-300' },
          { label: 'در انتظار تعریف', value: fa(pendingCount), tone: 'text-amber-700 dark:text-amber-300' },
          { label: 'در حال برگزاری', value: fa(runningCount), tone: 'text-rose-700 dark:text-rose-300' },
        ]}
      >
        <Link
          href="/professor/virtual-classes/recordings"
          prefetch={false}
          className="inline-flex min-h-[44px] items-center rounded-xl bg-indigo-700 px-3.5 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-indigo-800"
        >
          <span aria-hidden="true">🎬</span> آرشیو ضبط‌ها
        </Link>
      </PanelHero>
      {!res.ok ? (
        <div className="card p-4 text-rose-700 font-bold text-sm">{res.error}{(res as any).nextStep ? <span className="block mt-1 text-xs opacity-90">{(res as any).nextStep}</span> : null}</div>
      ) : (
        <ProfVirtualClassesClient rows={rows} />
      )}
    </div>
  );
}
