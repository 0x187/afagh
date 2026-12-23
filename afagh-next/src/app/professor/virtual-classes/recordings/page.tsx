import Link from 'next/link';
import { requireRole } from '@/lib/auth';
import { listMyVirtualRecordingsAction } from '@/lib/virtual-class-recording-actions';
import VirtualRecordingsList from '@/components/VirtualRecordingsList';

export const dynamic = 'force-dynamic';

export default async function ProfVirtualClassRecordingsPage() {
  await requireRole(['PROFESSOR']);
  const res = await listMyVirtualRecordingsAction();
  return (
    <div className="max-w-5xl mx-auto space-y-4" dir="rtl">
      <div className="card flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-black text-base sm:text-lg"><span aria-hidden="true">🎬</span> ضبط‌های کلاس‌های آنلاین من</h1>
          <p className="mt-1 text-xs leading-6 text-slate-500">
            فقط ضبط‌های کلاس‌های آنلاین ارائه‌هایی نمایش داده می‌شوند که استاد آن‌ها هستید.
            باز کردن هر ضبط در تاریخچهٔ ممیزی ثبت می‌شود.
          </p>
        </div>
        <Link
          href="/professor/virtual-classes"
          prefetch={false}
          className="px-3 py-1.5 rounded-lg bg-slate-100 text-slate-700 font-bold text-2xs whitespace-nowrap"
        >
          بازگشت به کلاس‌های آنلاین
        </Link>
      </div>
      {res.ok ? (
        <VirtualRecordingsList rows={res.rows} />
      ) : (
        <div className="card p-4 text-rose-700 font-bold text-sm">{res.error}{(res as any).nextStep ? <span className="block mt-1 text-xs opacity-90">{(res as any).nextStep}</span> : null}</div>
      )}
    </div>
  );
}
