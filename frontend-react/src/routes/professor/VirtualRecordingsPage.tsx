import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';

import { VirtualRecordingsList } from '@/components/VirtualRecordingsList';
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
      <Card>
        <CardContent className="flex flex-col justify-between gap-3 pt-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="text-base font-black sm:text-lg">
              <span aria-hidden="true">🎬</span> ضبط‌های کلاس‌های آنلاین من
            </h1>
            <p className="mt-1 text-xs leading-6 text-muted-foreground">
              فقط ضبط‌های کلاس‌های آنلاین ارائه‌هایی نمایش داده می‌شوند که استاد آن‌ها هستید.
              باز کردن هر ضبط در تاریخچهٔ ممیزی ثبت می‌شود.
            </p>
          </div>
          <Link
            to="/professor/virtual-classes"
            className="whitespace-nowrap rounded-lg bg-muted px-3 py-1.5 text-[11px] font-bold"
          >
            بازگشت به کلاس‌های آنلاین
          </Link>
        </CardContent>
      </Card>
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
