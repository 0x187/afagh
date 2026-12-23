import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';

import { VirtualRecordingsList } from '@/components/VirtualRecordingsList';
import PanelHero from '@/components/PanelHero';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { getMyVirtualRecordings } from '@/lib/virtual-classes-api';

// ═══ /professor/virtual-classes/recordings ═══
export function ProfessorVirtualRecordingsPage() {
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['professor-virtual-recordings'],
    queryFn: () => getMyVirtualRecordings('professor'),
  });

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <PanelHero
        tone="indigo" icon="🎬" eyebrow="کارتابل استاد"
        title="ضبط جلسات"
        subtitle="فقط ضبط‌های کلاس‌های آنلاین ارائه‌هایی نمایش داده می‌شوند که استاد آن‌ها هستید. باز کردن هر ضبط در تاریخچهٔ ممیزی ثبت می‌شود."
      >
        <Link
          to="/professor/virtual-classes"
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-black text-slate-700 shadow-sm transition hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
        >
          بازگشت به کلاس‌های مجازی
        </Link>
      </PanelHero>
      {isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : isError ? (
        <Card>
          <CardContent className="p-4 text-sm font-bold text-rose-700">
            {error instanceof Error ? error.message : 'دریافت ضبط‌ها ناموفق بود.'}
          </CardContent>
        </Card>
      ) : (
        <VirtualRecordingsList rows={data ?? []} />
      )}
    </div>
  );
}
