import { openPrintStudio } from '@/lib/print-settings';
import { useQuery } from '@tanstack/react-query';
import { MapPin } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

import { WeekGrid, type WeekGridEntry } from '@/components/schedule/WeekGrid';
import PanelHero from '@/components/PanelHero';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { collapseCalendarEntries, filterByWeek, type CalendarWeekFilter } from '@/lib/calendar-layout';
import { faDigits, faNumber } from '@/lib/fa';
import { getProfessorSchedule } from '@/lib/professor-api';

// ═══ Professor weekly schedule — port of professor/schedule ═══

const FILTERS: { key: CalendarWeekFilter; label: string }[] = [
  { key: 'ALL', label: 'همه' },
  { key: 'EVEN', label: 'هفته زوج' },
  { key: 'ODD', label: 'هفته فرد' },
];

export function ProfessorSchedulePage() {
  const [filter, setFilter] = useState<CalendarWeekFilter>('ALL');
  const { data, isLoading, isError } = useQuery({ queryKey: ['professor-schedule'], queryFn: getProfessorSchedule, staleTime: 60_000 });

  const entries: WeekGridEntry[] = useMemo(() => {
    const list = (data?.rows ?? [])
      .filter((r) => r.hasSchedule && r.dayOfWeek != null)
      .map((r) => ({
        id: r.id,
        dayOfWeek: r.dayOfWeek,
        startTime: r.startTime,
        endTime: r.endTime,
        weekType: r.weekType,
        code: r.code,
        title: r.title,
        groupNumber: r.group,
        roomName: r.roomName,
        buildingName: r.buildingName,
        professorName: '',
        courseType: r.courseType,
        sharedScheduleGroupKey: null,
      }));
    return filterByWeek(collapseCalendarEntries(list), filter);
  }, [data, filter]);

  if (isLoading) {
    return <div className="space-y-4"><Skeleton className="h-20 w-full" /><Skeleton className="h-96 w-full" /></div>;
  }
  if (isError || !data) {
    return <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">دریافت برنامهٔ استاد ناموفق بود.</CardContent></Card>;
  }

  const p = data.professor;

  return (
    <div className="space-y-4">
      <PanelHero
        tone="indigo" icon="🗓️" eyebrow="کارتابل استاد"
        title="برنامهٔ هفتگی تدریس"
        subtitle={`مشاهدهٔ برنامهٔ کلاس‌های هفتگی و جلسات شما${data.term.title ? ` — ${data.term.title}` : ''}`}
        chips={(
          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
            {p.name} · کد پرسنلی {faDigits(p.staffCode)}
          </span>
        )}
        stats={[
          { label: 'گروه درسی', value: faNumber(new Set(data.rows.map((r) => r.id)).size), tone: 'text-slate-900 dark:text-slate-100' },
          { label: 'واحد', value: faNumber([...new Map(data.rows.map((r) => [r.id, r])).values()].reduce((n, r) => n + r.units, 0)), tone: 'text-indigo-700 dark:text-indigo-300' },
          { label: 'نیمسال', value: data.term.title || '—', tone: 'text-slate-700 dark:text-slate-200' },
        ]}
      />

      {/* میان‌بُرهای سریع؛ در موبایل برچسب کوتاه دارند. */}
      <div className="no-print grid grid-cols-3 gap-2">
        <button type="button" onClick={() => openPrintStudio()}
          className="flex items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs font-bold text-slate-700 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200">
          <span aria-hidden="true">🖨️</span>
          <span className="hidden sm:inline">چاپ برنامه هفتگی</span><span className="sm:hidden">چاپ</span>
        </button>
        <Link to="/professor/attendance"
          className="flex items-center justify-center gap-1 rounded-lg bg-emerald-600 px-2 py-2 text-xs font-bold text-white hover:bg-emerald-700">
          <span aria-hidden="true">📋</span>
          <span className="hidden sm:inline">ثبت حضور و غیاب</span><span className="sm:hidden">حضور و غیاب</span>
        </Link>
        <Link to="/professor/grades"
          className="flex items-center justify-center gap-1 rounded-lg bg-indigo-600 px-2 py-2 text-xs font-bold text-white hover:bg-indigo-700">
          <span aria-hidden="true">📊</span>
          <span className="hidden sm:inline">بارم‌بندی و ثبت نمرات</span><span className="sm:hidden">نمرات</span>
        </Link>
      </div>

      <div className="no-print flex gap-1.5">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            className={`rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition ${filter === f.key ? 'bg-indigo-800 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200'}`}
          >
            {f.label}
          </button>
        ))}
      </div>

      <Card>
        <CardContent className="pt-4">
          <WeekGrid entries={entries} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">فهرست کلاس‌ها</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full border-collapse text-right text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/60 text-muted-foreground">
                <th className="p-2">کد</th>
                <th className="p-2">درس</th>
                <th className="p-2 text-center">گروه</th>
                <th className="p-2 text-center">واحد</th>
                <th className="p-2">زمان</th>
                <th className="p-2">مکان</th>
                <th className="p-2 text-center">ظرفیت</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r, i) => (
                <tr key={`${r.id}-${i}`} className="border-b border-border/50 last:border-0">
                  <td className="p-2 font-mono" dir="ltr">{r.code}</td>
                  <td className="p-2 font-semibold">{r.title}</td>
                  <td className="p-2 text-center">{faDigits(r.group)}</td>
                  <td className="p-2 text-center">{faNumber(r.units)}</td>
                  <td className="p-2">
                    {r.hasSchedule ? `${r.dayName} ${faDigits(r.startTime)}–${faDigits(r.endTime)}` : 'ثبت نشده'}
                  </td>
                  <td className="p-2">
                    <span className="flex items-center gap-1 text-muted-foreground">
                      <MapPin className="size-3" aria-hidden /> {r.roomName || '—'}
                    </span>
                  </td>
                  <td className="p-2 text-center">
                    <Badge variant="secondary">{faNumber(r.enrolledCount)} / {faNumber(r.capacity)}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
