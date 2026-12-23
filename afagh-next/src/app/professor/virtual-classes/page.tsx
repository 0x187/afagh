import Link from 'next/link';
import { requireRole } from '@/lib/auth';
import { listMyVirtualOfferings } from './actions';
import ProfVirtualClassesClient from './ProfVirtualClassesClient';
import PanelHero from '@/components/PanelHero';

export const dynamic = 'force-dynamic';

export default async function ProfVirtualClassesPage() {
  await requireRole(['PROFESSOR']);
  const res = await listMyVirtualOfferings();
  return (
    <div className="max-w-5xl mx-auto space-y-4" dir="rtl">
      <PanelHero
        tone="indigo"
        icon="📡"
        eyebrow="کارتابل استاد"
        title="کلاس‌های مجازی"
        subtitle={
          <>
            فقط کلاس‌های <b>نیم‌سال انتخاب‌شده در سوئیچر بالا</b> نمایش داده می‌شوند. برای هر ارائه، یک کلاس آنلاین
            تعریف کنید تا دانشجویان آن را در داشبورد خود ببینند و با یک کلیک وارد شوند. «شروع جلسه» اتاق مدیریت
            جلسه را برای شما باز می‌کند.
          </>
        }
      >
        <Link
          href="/professor/virtual-classes/recordings"
          prefetch={false}
          className="inline-block rounded-lg bg-indigo-50 px-3 py-1.5 font-bold text-2xs text-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-200"
        >
          <span aria-hidden="true">🎬</span> آرشیو ضبط‌های کلاس‌های من
        </Link>
      </PanelHero>
      {res.ok ? (
        <ProfVirtualClassesClient rows={res.rows} />
      ) : (
        <div className="card p-4 text-rose-700 font-bold text-sm">{res.error}{(res as any).nextStep ? <span className="block mt-1 text-xs opacity-90">{(res as any).nextStep}</span> : null}</div>
      )}
    </div>
  );
}