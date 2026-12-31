import Link from 'next/link';
import { requireRole } from '@/lib/auth';
import { listMyVirtualRecordingsAction } from '@/lib/virtual-class-recording-actions';
import VirtualRecordingsList from '@/components/VirtualRecordingsList';
import PanelHero from '@/components/PanelHero';

export const dynamic = 'force-dynamic';

export default async function ProfVirtualClassRecordingsPage() {
  await requireRole(['PROFESSOR']);
  const res = await listMyVirtualRecordingsAction();
  return (
    <div className="max-w-5xl mx-auto space-y-4" dir="rtl">
      <PanelHero
        tone="indigo"
        icon="🎬"
        eyebrow={undefined}
        title="ضبط جلسات"
        subtitle="فقط ضبط‌های کلاس‌های آنلاین ارائه‌هایی نمایش داده می‌شوند که استاد آن‌ها هستید. باز کردن هر ضبط در تاریخچهٔ ممیزی ثبت می‌شود."
      >
        <Link
          href="/professor/virtual-classes"
          prefetch={false}
          className="inline-flex min-h-[44px] items-center whitespace-nowrap rounded-lg bg-slate-100 px-3 py-1.5 font-bold text-2xs text-slate-700 dark:bg-slate-800 dark:text-slate-200"
        >
          بازگشت به کلاس‌های مجازی
        </Link>
      </PanelHero>
      {res.ok ? (
        <VirtualRecordingsList rows={res.rows} />
      ) : (
        <div className="card p-4 text-rose-700 font-bold text-sm">{res.error}{(res as any).nextStep ? <span className="block mt-1 text-xs opacity-90">{(res as any).nextStep}</span> : null}</div>
      )}
    </div>
  );
}
