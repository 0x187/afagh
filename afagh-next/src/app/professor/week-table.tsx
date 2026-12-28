'use client';

import { useState } from 'react';
import PrintStudio from '@/components/print/PrintStudio';
import { professorUniqueOfferings, type ProfessorScheduleRow } from '@/lib/professor-week-grid';
import { collapseCalendarEntries, professorCalendarEntryKey } from '@/lib/professor-calendar-layout';
import { formatJalaliDate } from '@/lib/calendar';
import { useWeekShowTime } from '@/lib/use-week-show-time';
import ProfessorCalendarGrid, { type ProfessorCalendarEntry } from './professor-calendar-grid';

const faNum = (n: any) => (n === null || n === undefined ? '—' : String(n).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]));

type Props = {
  termTitle: string;
  selectedTermTitle: string | null;
  rows: ProfessorScheduleRow[];
  professorName?: string;
  staffCode?: string | number | null;
  universityTitle?: string | null;
  universityLogoUrl?: string | null;
};

export default function ProfessorWeekTable({ termTitle, selectedTermTitle, rows, professorName, staffCode, universityTitle, universityLogoUrl }: Props) {
  const scopeLabel = selectedTermTitle ? `نیمسال «${selectedTermTitle}»` : `نیمسال ${termTitle || 'جاری'}`;
  const offerings = professorUniqueOfferings(rows);
  const scheduled = rows.filter(r => r.hasSchedule);
  const unscheduled = rows.filter(r => !r.hasSchedule);
  const printDate = formatJalaliDate(new Date());
  const { showTime, toggle: toggleShowTime } = useWeekShowTime();
  const [studioOpen, setStudioOpen] = useState(false);

  if (offerings.length === 0) {
    return (
      <div className="hidden sm:block bg-white rounded-3xl p-5 shadow-sm border border-slate-200">
        <h2 className="font-extrabold text-slate-900 text-base">
          جدول نیمسالی کارتابل جاری {termTitle ? `— ${termTitle}` : ''}
        </h2>
        <div className="mt-4 text-center p-6 bg-slate-50 rounded-2xl border border-dashed border-slate-300 text-xs font-bold text-slate-500">
          در {scopeLabel} هیچ کلاسی برای شما تخصیص نیافته است. پس از تخصیص درس توسط مدیر گروه،
          برنامهٔ هفتگی به‌صورت خودکار از جدول زمان‌بندی همین‌جا نمایش داده می‌شود.
        </div>
      </div>
    );
  }

  const entries: ProfessorCalendarEntry[] = collapseCalendarEntries(scheduled).map(r => ({
    key: professorCalendarEntryKey(r),
    id: r.id,
    code: r.code,
    title: r.title,
    groupNumber: r.groupNumber,
    dayOfWeek: r.dayOfWeek,
    startTime: r.startTime,
    endTime: r.endTime,
    roomName: r.roomName,
    buildingName: r.buildingName,
    weekType: r.weekType,
    courseType: r.courseType,
    isCoTaught: r.isCoTaught,
    coRole: r.coRole,
    coPartnerName: r.coPartnerName,
    enrolledCount: r.enrolledCount,
    capacity: r.capacity,
    merged: r.merged ?? false,
  }));

  return (
    <div className="print-area prof-week-print hidden sm:block bg-white rounded-3xl p-5 shadow-sm border border-slate-200 space-y-4">
      <style>{'@page prof-week { size: A4 landscape; margin: 8mm 7mm; } @media print { .prof-week-print { page: prof-week; position: static !important; } }'}</style>
      <div className="prof-week-print-head schedule-print-head hidden print:block">
        <div className="schedule-print-row">
          {universityLogoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={universityLogoUrl} alt="" className="schedule-print-logo" />
          ) : null}
          <div>
            <div className="schedule-print-title font-extrabold">{universityTitle ? `${universityTitle} — ` : ''}برنامه هفتگی تدریس{professorName ? ` — ${professorName}` : ''}{staffCode ? ` (کد پرسنلی ${faNum(staffCode)})` : ''}</div>
            <div className="schedule-print-line"><bdi>{termTitle || 'نیمسال جاری'}</bdi> · همه جلسات (زوج و فرد) · تاریخ چاپ: <span suppressHydrationWarning>{printDate}</span></div>
          </div>
        </div>
      </div>
      <div className="flex flex-nowrap items-center justify-between gap-3 pb-3 border-b border-slate-200 print:hidden">
        <div>
          <h2 className="font-extrabold text-slate-900 text-base">
            جدول نیمسالی کارتابل جاری {termTitle ? `— ${termTitle}` : ''}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            فقط کلاس‌هایی که ساعت ثبت‌شده دارند در جدول دیده می‌شوند؛ بقیه در فهرست پایین همین کارت آمده‌اند.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="min-w-0 truncate text-xs font-bold text-slate-500">
            {faNum(offerings.length)} کلاس · {faNum(scheduled.length)} جلسهٔ زمان‌بندی‌شده
          </span>
          <label className="print:hidden shrink-0 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showTime}
              onChange={toggleShowTime}
              className="h-3.5 w-3.5 accent-indigo-700"
            />
            <span>ساعت روی بلوک</span>
          </label>
          <button
            onClick={() => setStudioOpen(true)}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-white shadow-sm transition-colors hover:bg-slate-900 print:hidden"
          >
            <span aria-hidden="true">🖨️</span> چاپ
          </button>
        </div>
      </div>

      {scheduled.length === 0 ? (
        <div className="text-center p-6 bg-amber-50 rounded-2xl border border-dashed border-amber-300 text-xs font-bold text-amber-900 leading-6">
          {faNum(offerings.length)} کلاس در {scopeLabel} به شما تخصیص یافته است، اما هیچ‌کدام ساعت و روزی
          در جدول زمان‌بندی ندارند؛ بنابراین جدول هفتگی خالی است. فهرست دقیق کلاس‌ها در پایین همین کارت آمده است.
        </div>
      ) : (
        <ProfessorCalendarGrid entries={entries} orientation="days-rows" showTime={showTime} />
      )}

      <PrintStudio
        open={studioOpen}
        onClose={() => setStudioOpen(false)}
        title={`برنامه هفتگی تدریس${termTitle ? ` — ${termTitle}` : ''}`}
        orientation="landscape"
      >
        <div className="schedule-print-head" style={{ marginBottom: '3mm' }}>
          <div className="schedule-print-row">
            {universityLogoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={universityLogoUrl} alt="" className="schedule-print-logo" />
            ) : null}
            <div>
              <div className="schedule-print-title font-extrabold">{universityTitle ? `${universityTitle} — ` : ''}برنامه هفتگی تدریس{professorName ? ` — ${professorName}` : ''}{staffCode ? ` (کد پرسنلی ${faNum(staffCode)})` : ''}</div>
              <div className="schedule-print-line"><bdi>{termTitle || 'نیمسال جاری'}</bdi> · همه جلسات (زوج و فرد) · تاریخ چاپ: <span suppressHydrationWarning>{printDate}</span></div>
            </div>
          </div>
        </div>
        {scheduled.length === 0 ? (
          <div className="text-center p-6 text-xs font-bold leading-6">
            در {scopeLabel} هیچ کلاس زمان‌بندی‌شده‌ای وجود ندارد.
          </div>
        ) : (
          <ProfessorCalendarGrid entries={entries} orientation="days-rows" showTime={showTime} />
        )}
      </PrintStudio>
    </div>
  );
}
