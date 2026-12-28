'use client';

import React, { useMemo, useState } from 'react';
import PrintStudio from '@/components/print/PrintStudio';
import Link from 'next/link';
import DropCourseButton from './DropCourseButton';
import { useWeekShowTime } from '@/lib/use-week-show-time';
import ProfessorCalendarGrid, { type ProfessorCalendarEntry } from '../../professor/professor-calendar-grid';
import {
  collapseCalendarEntries,
} from '@/lib/professor-calendar-layout';

import {
  buildStudentCalendarEntries,
  studentStatusLabel,
  studentWeekLabel,
  type StudentCalendarEntry,
  type StudentGridClass,
  type StudentGridWeekType,
  type StudentScheduleCourse,
} from './schedule-entries';
import { formatJalaliDate } from '@/lib/calendar';

// سازگاری عقب‌رو: مصرف‌کننده‌های قبلی همین ماژول همچنان کار می‌کنند.
export { buildStudentCalendarEntries, studentStatusLabel, studentWeekLabel };
export type { StudentCalendarEntry, StudentGridClass, StudentGridWeekType, StudentScheduleCourse };

/* توابع و تایپ‌ها به ./schedule-entries منتقل شدند (بالا re-export شده‌اند). */

const faNum = (n: any) => (n === null || n === undefined ? '—' : String(n).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]));

function toShamsi(dStr: string | null | undefined): string {
  if (!dStr) return '—';
  return formatJalaliDate(dStr);
}

export default function ScheduleClient({
  student,
  term,
  university,
  courses,
  canDropCourses = false,
}: {
  student: {
    name: string;
    studentCode: string;
    majorName: string;
    degreeTitle: string;
    currentTermNo: number;
    entryYear: number;
  };
  term: {
    title: string;
    termCode: string;
  };
  university: {
    title: string;
    logoUrl: string | null;
  };
  courses: StudentScheduleCourse[];
  canDropCourses?: boolean;
}) {
  const totalUnits = useMemo(() => courses.reduce((sum, c) => sum + c.units, 0), [courses]);
  const { showTime, toggle: toggleShowTime } = useWeekShowTime();
  const [studioOpen, setStudioOpen] = useState(false);
  const entries = useMemo(() => buildStudentCalendarEntries(courses), [courses]);
  const collapsed = useMemo(() => collapseCalendarEntries(entries), [entries]);
  const unscheduled = useMemo(() => courses.filter(c => c.classes.length === 0), [courses]);
  const dayOrder = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنج‌شنبه', 'جمعه'];
  const mobileDays = useMemo(() => {
    const map = new Map<string, { day: string; items: { key: string; start: string; end: string; title: string; professor: string; room: string; week: string }[] }>();
    for (const c of courses) {
      for (const cls of c.classes) {
        const day = cls.dayName || 'نامشخص';
        if (!map.has(day)) map.set(day, { day, items: [] });
        const room = cls.room || '';
        map.get(day)!.items.push({
          key: `${c.offeringId}-${day}-${cls.startTime}-${cls.endTime}-${cls.room}`,
          start: cls.startTime,
          end: cls.endTime,
          title: c.title,
          professor: c.professor,
          room,
          week: cls.weekType !== 'ALL' ? studentWeekLabel(cls.weekType) : '',
        });
      }
    }
    for (const g of map.values()) g.items.sort((a, b) => a.start.localeCompare(b.start));
    return [...map.values()].sort((a, b) => {
      const ia = dayOrder.indexOf(a.day);
      const ib = dayOrder.indexOf(b.day);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
  }, [courses]);

  const sortedExams = useMemo(() => {
    return courses
      .filter(c => c.exam != null)
      .map(c => ({
        code: c.code,
        title: c.title,
        group: c.group,
        units: c.units,
        professor: c.professor,
        examDate: c.exam!.examDate,
        startTime: c.exam!.startTime,
        endTime: c.exam!.endTime,
        room: c.exam!.room || '',
      }))
      .sort((a, b) => a.examDate.localeCompare(b.examDate));
  }, [courses]);

  const weekFilterLabel = 'شامل همه جلسات (زوج و فرد)';
  const printDate = formatJalaliDate(new Date());

  return (
    <div className="print-area prof-week-print space-y-5 text-slate-800 font-sans" dir="rtl">
      <style>{'@page prof-week { size: A4 landscape; margin: 8mm 7mm; } @media print { .prof-week-print { page: prof-week; position: static !important; } }'}</style>

      <div className="prof-week-print-head hidden print:block">
        <div style={{ display: 'flex', alignItems: 'center', gap: '8pt' }}>
          {university.logoUrl ? (
            <img src={university.logoUrl} alt="" style={{ height: '28pt', width: '28pt', objectFit: 'contain' }} />
          ) : null}
          <div>
            <div className="font-extrabold">{university.title}</div>
            <div>برنامه هفتگی — {student.name} (شماره دانشجویی <span dir="ltr">{faNum(student.studentCode)}</span> · {student.majorName} · {student.degreeTitle} ترم {faNum(student.currentTermNo)})</div>
          </div>
        </div>
        <div>
          <span>نیمسال: <bdi>{term.title}</bdi>{term.termCode && !String(term.title).includes(String(term.termCode)) ? <> (کد نیمسال: {faNum(term.termCode)})</> : null}</span>
          <span> · {weekFilterLabel} · تاریخ چاپ: <span suppressHydrationWarning>{printDate}</span></span>
        </div>
      </div>

      <div className="flex flex-row items-center justify-between gap-2 bg-white p-3 rounded-2xl border border-slate-200 shadow-sm print:hidden">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="truncate text-xs text-slate-600 font-bold">
            برنامه هفتگی — <bdi>{term.title}</bdi>
          </h1>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <label className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showTime}
              onChange={toggleShowTime}
              className="h-4 w-4 accent-indigo-700"
            />
            <span className="hidden sm:inline">نمایش ساعت روی بلوک</span>
            <span className="sm:hidden">ساعت</span>
          </label>
          <button
            onClick={() => setStudioOpen(true)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-white shadow-sm transition-colors hover:bg-slate-900 print:hidden"
          >
            <span aria-hidden="true">🖨️</span> <span>چاپ</span>
          </button>
        </div>
      </div>

      <div className="print:hidden grid grid-cols-2 sm:grid-cols-4 gap-3 bg-white p-3.5 rounded-2xl border border-slate-200 text-xs shadow-sm">
        <div>
          <span className="text-slate-500 block text-2xs">نام و نام خانوادگی:</span>
          <span className="font-extrabold text-slate-900 text-sm">{student.name}</span>
        </div>
        <div>
          <span className="text-slate-500 block text-2xs">شماره دانشجویی:</span>
          <span className="font-extrabold text-slate-900 text-sm" dir="ltr">
            {faNum(student.studentCode)}
          </span>
        </div>
        <div>
          <span className="text-slate-500 block text-2xs">رشته تحصیلی:</span>
          <span className="font-extrabold text-slate-900">{student.majorName}</span>
        </div>
        <div>
          <span className="text-slate-500 block text-2xs">مقطع و ترم تحصیلی:</span>
          <span className="font-extrabold text-slate-900">
            {student.degreeTitle} (ترم {faNum(student.currentTermNo)})
          </span>
        </div>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between bg-white p-3 rounded-2xl border border-slate-200 shadow-sm print:hidden">
        <span className="text-2xs font-bold text-slate-500">
          الگوی زوج/فرد روی هر جلسه در جدول مشخص شده است.
        </span>
        <span className="text-xs bg-indigo-50 text-indigo-900 border border-indigo-200 px-2.5 py-1 rounded-lg font-bold self-start sm:self-auto">
          مجموع: {faNum(totalUnits)} واحد ({faNum(courses.length)} درس)
        </span>
      </div>

      <div className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200 space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-200">
          <div>
            <h3 className="font-extrabold text-slate-900 text-base">
              جدول هفتگی تشکیل کلاس‌ها
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              شامل استاد، شماره کلاس فیزیکی و ساختمان هر گروه درسی
            </p>
          </div>
        </div>

        {courses.length === 0 ? (
          <div className="text-center p-8 text-xs text-slate-500 font-bold leading-6">
            درسی برای نمایش در برنامه هفتگی وجود ندارد.
          </div>
        ) : entries.length === 0 ? (
          <div className="text-center p-6 bg-amber-50 rounded-2xl border border-dashed border-amber-300 text-xs font-bold text-amber-900 leading-6">
            {faNum(courses.length)} درس در این نیمسال ثبت شده است، اما هیچ‌کدام روز و ساعتی در جدول زمان‌بندی ندارند؛ بنابراین جدول هفتگی خالی است. فهرست دروس در پایین همین صفحه آمده است.
          </div>
        ) : collapsed.length === 0 ? (
          <div className="text-center p-6 bg-slate-50 rounded-2xl border border-dashed border-slate-300 text-xs font-bold text-slate-600 leading-6">
            برای این دروس جلسهٔ قابل‌نمایشی در جدول هفتگی ثبت نشده است.
          </div>
        ) : (
          <>
            {/* موبایل: فهرست روزانه (بدون اسکرول افقی) */}
            <div className="space-y-3 md:hidden print:hidden">
              {mobileDays.map(group => (
                <section key={group.day} className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-3 py-2">
                    <h4 className="text-sm font-black text-slate-900">{group.day}</h4>
                    <span className="text-xs font-bold text-slate-500">{faNum(group.items.length)} جلسه</span>
                  </div>
                  <ul className="divide-y divide-slate-100">
                    {group.items.map(it => (
                      <li key={it.key} className="px-3 py-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <p className="min-w-0 flex-1 break-words text-sm font-bold text-slate-900" dir="rtl">{it.title}</p>
                          <span className="shrink-0 rounded-lg bg-indigo-50 px-2 py-1 text-xs font-black text-indigo-800" dir="ltr">
                            {faNum(it.start)}–{faNum(it.end)}
                          </span>
                        </div>
                        {it.professor ? (
                          <p className="mt-1 text-xs text-slate-600">{it.professor}</p>
                        ) : null}
                        <p className="mt-0.5 text-xs text-slate-500">
                          {it.room || 'محل کلاس ثبت نشده'}
                          {it.week ? <span className="mr-2 rounded bg-amber-50 px-1.5 py-0.5 text-2xs font-bold text-amber-800">{it.week}</span> : null}
                        </p>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>

            {/* دسکتاپ/چاپ: گرید هفتگی */}
            <div className="hidden md:block print:block overflow-x-auto print:overflow-visible -mx-2 px-2 sm:mx-0 sm:px-0 print:mx-0 print:px-0">
              <div className="min-w-[560px] sm:min-w-0 print:min-w-0">
                <ProfessorCalendarGrid entries={collapsed} orientation="days-rows" showCode={false} showBuilding={false} showTime={showTime} />
              </div>
            </div>
          </>
        )}

        {unscheduled.length > 0 && (
          <div className="print:hidden mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 space-y-2">
            <h4 className="text-xs font-extrabold text-amber-900">
              دروس بدون ساعت‌بندی ثبت‌شده ({faNum(unscheduled.length)} درس)
            </h4>
            <ul className="space-y-1 text-2xs font-bold text-amber-900">
              {unscheduled.map(o => (
                <li key={o.offeringId}>
                  {o.code} · {o.title} (گروه {faNum(o.group)} · {faNum(o.units)} واحد)
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="print:hidden bg-white rounded-2xl p-5 shadow-sm border border-slate-200 space-y-4">
        <h3 className="font-extrabold text-slate-900 text-sm">
          فهرست دروس ثبت‌نام‌شده:
        </h3>

        <div className="overflow-x-auto rounded-xl border border-slate-300">
          <table className="w-full text-right text-xs border-collapse rt">
            <caption className="sr-only">فهرست دروس ثبت‌نام‌شده</caption>
            <thead className="bg-slate-100 text-slate-800 border-b border-slate-300">
              <tr>
                <th scope="col" className="p-2 border-l border-slate-300 text-center w-12">ردیف</th>
                <th scope="col" className="p-2 border-l border-slate-300 text-center w-20">کد درس</th>
                <th scope="col" className="p-2 border-l border-slate-300">نام درس</th>
                <th scope="col" className="p-2 border-l border-slate-300 text-center w-16">گروه</th>
                <th scope="col" className="p-2 border-l border-slate-300 text-center w-14">واحد</th>
                <th scope="col" className="p-2 border-l border-slate-300">نوع درس</th>
                <th scope="col" className="p-2 border-l border-slate-300">استاد درس</th>
                <th scope="col" className="p-2 border-l border-slate-300">محل و زمان کلاس</th>
                <th scope="col" className="p-2 border-l border-slate-300 text-center">وضعیت</th>
              </tr>
            </thead>
            <tbody>
              {courses.length === 0 ? (
                <tr>
                  <td colSpan={9} className="p-4 text-center text-slate-400">
                    درسی ثبت نشده است.
                  </td>
                </tr>
              ) : (
                courses.map((c, idx) => (
                  <tr key={c.offeringId} className="border-b border-slate-200 hover:bg-slate-50">
                    <td className="p-2 border-l border-slate-200 text-center font-bold tabular-nums">{faNum(idx + 1)}</td>
                    <td className="p-2 border-l border-slate-200 text-center font-mono whitespace-nowrap tabular-nums" dir="ltr">
                      {c.code}
                    </td>
                    <td className="p-2 border-l border-slate-200 font-extrabold text-slate-900 break-words" dir="rtl">
                      {c.title}
                      {/* خوشهٔ عملیاتِ ردیف — flex-wrap تا در ۳۶۰px دکمه زیرِ
                          لینک برود و ستون را به اسکرول افقی نکشد. */}
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <Link prefetch={false}
                          href={`/student/lesson-plan/${c.offeringId}`}
                          className="inline-block px-2 py-0.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 font-bold text-3xs transition"
                        >
                          <span aria-hidden="true">📋 </span>مشاهده طرح درس
                        </Link>
                        <DropCourseButton
                          enrollmentId={c.enrollmentId}
                          courseTitle={c.title}
                          status={c.status}
                          canDropWindow={canDropCourses}
                        />
                      </div>
                    </td>
                    <td className="p-2 border-l border-slate-200 text-center font-bold tabular-nums whitespace-nowrap">
                      گروه {faNum(c.group)}
                    </td>
                    <td className="p-2 border-l border-slate-200 text-center font-bold font-mono tabular-nums whitespace-nowrap">
                      {faNum(c.units)}
                    </td>
                    <td className="p-2 border-l border-slate-200 text-slate-600">{c.courseType}</td>
                    <td className="p-2 border-l border-slate-200 font-medium break-words" dir="rtl">{c.professor}</td>
                    <td className="p-2 border-l border-slate-200 text-slate-700">
                      {c.classes.length === 0 ? (
                        <span className="text-2xs text-slate-400">زمان‌بندی ثبت نشده</span>
                      ) : (
                        c.classes.map((cls, i) => (
                          <div key={i} className="text-2xs">
                            • {cls.dayName} ساعت {faNum(cls.startTime)} تا {faNum(cls.endTime)} — <b>{cls.room || 'کلاس تئوری'}</b>
                            {cls.weekType !== 'ALL' ? ` (${studentWeekLabel(cls.weekType)})` : ''}
                          </div>
                        ))
                      )}
                    </td>
                    <td className="p-2 border-l border-slate-200 text-center">
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-3xs">
                        {studentStatusLabel(c.status)}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="print:hidden bg-white rounded-2xl p-5 shadow-sm border border-slate-200 space-y-4">
        <h3 className="font-extrabold text-slate-900 text-sm">
          برنامهٔ امتحانات پایان‌نیمسال:
        </h3>

        <div className="overflow-x-auto rounded-xl border border-slate-300">
          <table className="w-full text-right text-xs border-collapse rt">
            <caption className="sr-only">برنامه امتحانات پایان‌نیمسال دانشجو</caption>
            <thead className="bg-slate-100 text-slate-800 border-b border-slate-300">
              <tr>
                <th scope="col" className="p-2 border-l border-slate-300 text-center w-12">ردیف</th>
                <th scope="col" className="p-2 border-l border-slate-300 text-center w-28">تاریخ امتحان</th>
                <th scope="col" className="p-2 border-l border-slate-300 text-center w-28">ساعت آزمون</th>
                <th scope="col" className="p-2 border-l border-slate-300">عنوان درس</th>
                <th scope="col" className="p-2 border-l border-slate-300 text-center w-16">گروه</th>
                <th scope="col" className="p-2 border-l border-slate-300">استاد درس</th>
                <th scope="col" className="p-2 border-l border-slate-300">سالن آزمون</th>
              </tr>
            </thead>
            <tbody>
              {sortedExams.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-4 text-center text-slate-400">
                    برنامه امتحانی برای دروس این ترم ثبت نشده است.
                  </td>
                </tr>
              ) : (
                sortedExams.map((ex, idx) => (
                  <tr key={idx} className="border-b border-slate-200 hover:bg-slate-50">
                    <td className="p-2 border-l border-slate-200 text-center font-bold">{faNum(idx + 1)}</td>
                    <td className="p-2 border-l border-slate-200 text-center font-bold text-indigo-950 font-mono whitespace-nowrap tabular-nums">
                      {toShamsi(ex.examDate)}
                    </td>
                    <td className="p-2 border-l border-slate-200 text-center font-bold text-slate-800 font-mono whitespace-nowrap tabular-nums">
                      {faNum(ex.startTime)} الی {faNum(ex.endTime)}
                    </td>
                    <td className="p-2 border-l border-slate-200 font-extrabold text-slate-900 break-words" dir="rtl">{ex.title}</td>
                    <td className="p-2 border-l border-slate-200 text-center font-bold">
                      گروه {faNum(ex.group)}
                    </td>
                    <td className="p-2 border-l border-slate-200 break-words" dir="rtl">{ex.professor}</td>
                    <td className="p-2 border-l border-slate-200 font-bold text-emerald-800">
                      {ex.room || '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <PrintStudio
        open={studioOpen}
        onClose={() => setStudioOpen(false)}
        title={`برنامه هفتگی — ${student.name}`}
        orientation="landscape"
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8pt', marginBottom: '4mm' }}>
          {university.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={university.logoUrl} alt="" style={{ height: '28pt', width: '28pt', objectFit: 'contain' }} />
          ) : null}
          <div>
            <div className="font-extrabold">{university.title}</div>
            <div>برنامه هفتگی — {student.name} (شماره دانشجویی <span dir="ltr">{faNum(student.studentCode)}</span> · {student.majorName} · {student.degreeTitle} ترم {faNum(student.currentTermNo)})</div>
          </div>
        </div>
        <div className="mb-3">
          <span>نیمسال: <bdi>{term.title}</bdi>{term.termCode && !String(term.title).includes(String(term.termCode)) ? <> (کد نیمسال: {faNum(term.termCode)})</> : null}</span>
          <span> · {weekFilterLabel} · تاریخ چاپ: <span suppressHydrationWarning>{printDate}</span></span>
        </div>
        {collapsed.length === 0 ? (
          <div className="text-center p-6 text-xs font-bold leading-6">برای دروس این نیمسال جلسهٔ قابل‌نمایشی ثبت نشده است.</div>
        ) : (
          <ProfessorCalendarGrid entries={collapsed} orientation="days-rows" showCode={false} showBuilding={false} showTime={showTime} />
        )}
      </PrintStudio>
    </div>
  );
}
