import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { FormEvent } from 'react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { Skeleton } from '@/components/ui/skeleton';
import { getExamDay, removeExamAbsentees, type ExamDayData } from '@/lib/edu-api';
import { faDigits } from '@/lib/fa';

// ═══ Exam day board — port of admin/exam-day. ═══

function RemoveAbsenteesForm({ row, onDone }: {
  row: ExamDayData['onlineRows'][number];
  onDone: (ok: boolean, message: string) => void;
}) {
  const qc = useQueryClient();
  const [resolution, setResolution] = useState('');
  const mutation = useMutation({
    mutationFn: () => removeExamAbsentees(row.id, resolution),
    onSuccess: async (data) => {
      onDone(true, data.message);
      await qc.invalidateQueries({ queryKey: ['exam-day'] });
    },
    onError: (e: Error) => onDone(false, e.message),
  });
  return (
    <form
      className="flex items-center gap-1"
      onSubmit={(e) => { e.preventDefault(); mutation.mutate(); }}
    >
      <input
        value={resolution}
        onChange={(e) => setResolution(e.target.value)}
        placeholder="شماره مصوبهٔ شورا"
        required
        className="w-32 rounded border border-slate-300 px-1.5 py-1 text-[11px]"
      />
      <button
        type="submit"
        disabled={mutation.isPending}
        className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-[11px] font-bold text-rose-800 disabled:opacity-50"
      >
        حذف {faDigits(row.absent)} غایب
      </button>
    </form>
  );
}

export function AdminExamDayPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryString = searchParams.toString();
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['exam-day', queryString],
    queryFn: () => getExamDay(new URLSearchParams(queryString)),
    retry: false,
  });

  if (isLoading) return <Skeleton className="h-96 w-full" />;
  if (isError || !data) {
    return (
      <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">
        {error instanceof Error ? error.message : 'عملیات ناموفق بود.'}
      </div>
    );
  }

  const f = data.filters;
  const submitDate = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setNotice(null);
    setSearchParams({ date: String(fd.get('date') ?? '') });
  };
  const submitFilters = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const next = new URLSearchParams({ date: data.dateText });
    for (const key of ['q', 'slot', 'only', 'load']) {
      const value = String(fd.get(key) ?? '').trim();
      if (value && value !== 'ALL') next.set(key, value);
    }
    setNotice(null);
    setSearchParams(next);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black text-slate-900">تابلوی روز امتحان</h1>
          <p className="text-xs text-slate-500">
            امتحانهای حضوری/پایان‌ترم و آنلاینِ روزِ انتخابی، با ساعت، درس، استاد و سالن؛
            حاضر/غایب هر آزمون آنلاین از پایشِ همان آزمون.
          </p>
        </div>
        <form key={data.dateText} onSubmit={submitDate} className="flex items-end gap-2">
          <label className="block text-xs font-bold text-slate-600">
            تاریخ (شمسی)
            <input
              name="date"
              defaultValue={data.dateText}
              placeholder="1405/10/20"
              dir="ltr"
              className="mt-1 w-40 rounded-lg border border-slate-300 px-2 py-1.5 text-left text-xs"
            />
          </label>
          <button type="submit" className="mb-0.5 rounded-lg bg-sky-700 px-4 py-2 text-xs font-bold text-white">نمایش</button>
        </form>
      </div>

      <form key={queryString} onSubmit={submitFilters} className="rounded-2xl border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-end gap-3">
          <label className="block text-xs font-bold text-slate-600">
            جستجو (درس · کد · استاد · گروه · سالن)
            <input name="q" defaultValue={f.q} placeholder="مثلاً ریاضی یا 99009" className="mt-1 w-56 rounded-lg border border-slate-300 px-2 py-1.5 text-xs" />
          </label>
          <label className="block text-xs font-bold text-slate-600">
            ساعت
            <select name="slot" defaultValue={f.slot} className="mt-1 w-32 rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
              <option value="">همه</option>
              {data.hallSlots.map((s) => <option key={`h-${s}`} value={s}>{faDigits(s)} حضوری</option>)}
              {data.onlineSlots.map((s) => <option key={`o-${s}`} value={s}>{faDigits(s)} آنلاین</option>)}
            </select>
          </label>
          <label className="block text-xs font-bold text-slate-600">
            نوع امتحان
            <select name="only" defaultValue={f.only} className="mt-1 w-36 rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
              <option value="ALL">همه</option>
              <option value="HALL">حضوری / پایان‌ترم</option>
              <option value="ONLINE">آنلاین</option>
            </select>
          </label>
          <label className="block text-xs font-bold text-slate-600">
            بارگذاری سؤال
            <select name="load" defaultValue={f.load} className="mt-1 w-40 rounded-lg border border-slate-300 px-2 py-1.5 text-xs">
              <option value="ALL">همه</option>
              <option value="LOADED">دارای سؤال</option>
              <option value="EMPTY">بدون سؤال</option>
            </select>
          </label>
          <button type="submit" className="mb-0.5 rounded-lg bg-slate-800 px-4 py-2 text-xs font-bold text-white">اعمال فیلتر</button>
          {data.hasFilter && (
            <Link
              to={`/admin/exam-day?date=${encodeURIComponent(data.dateText)}`}
              className="mb-0.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-600"
            >
              حذف فیلترها
            </Link>
          )}
          <span className="mb-1 text-xs text-slate-500">
            نمایش {faDigits(data.hallRows.length + data.onlineRows.length)} از {faDigits(data.hallTotal + data.onlineTotal)} ردیف
          </span>
        </div>
      </form>

      {notice && (
        <div className={`rounded-xl border px-3 py-2 text-xs ${notice.ok
          ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
          : 'border-rose-300 bg-rose-50 text-rose-800'}`}>
          {notice.text}
        </div>
      )}
      {!data.validDate && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          تاریخ نامعتبر است؛ نمونهٔ درست: 1405/10/20
        </div>
      )}

      {f.only !== 'ONLINE' && (
        <section className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-2">
            <h2 className="text-sm font-black text-slate-800">امتحانات حضوری / پایان‌ترم — {faDigits(data.dateText)}</h2>
            <span className="text-xs text-slate-500">{faDigits(data.hallRows.length)} جلسه</span>
          </div>
          <table className="w-full min-w-[760px] text-right text-xs">
            <caption className="sr-only">امتحانات حضوری پایان‌ترم</caption>
            <thead>
              <tr className="bg-slate-100 text-slate-600">
                <th scope="col" className="p-2.5">ساعت</th>
                <th scope="col" className="p-2.5">درس (کد · عنوان · گروه)</th>
                <th scope="col" className="p-2.5">استاد(ها)</th>
                <th scope="col" className="p-2.5">سالن</th>
                <th scope="col" className="p-2.5">ثبتنامی</th>
              </tr>
            </thead>
            <tbody>
              {data.hallRows.map((r) => (
                <tr key={r.id} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className="whitespace-nowrap p-2.5 text-xs font-bold text-slate-700">
                    {faDigits(r.startTime)} تا {faDigits(r.endTime)}
                  </td>
                  <td className="p-2.5">
                    <div className="font-bold text-slate-800">{r.course}</div>
                    <div className="text-xs text-slate-500">{r.code ? `کد ${r.code} · ` : ''}گروه {faDigits(r.groupNumber)}</div>
                  </td>
                  <td className="p-2.5 text-xs text-slate-600">{r.professors}</td>
                  <td className="p-2.5 text-xs text-slate-600">{r.room ?? '—'}</td>
                  <td className="p-2.5 font-bold text-slate-700">{faDigits(r.enrolled)}</td>
                </tr>
              ))}
              {data.hallRows.length === 0 && (
                <tr><td colSpan={5} className="p-6 text-center text-slate-400">
                  {data.anyData && data.hasFilter ? 'موردی با این فیلترها پیدا نشد.' : 'امتحان حضوری برای این روز ثبت نشده است.'}
                </td></tr>
              )}
            </tbody>
          </table>
        </section>
      )}

      {f.only !== 'HALL' && (
        <section className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-2">
            <h2 className="text-sm font-black text-slate-800">امتحانات آنلاین — {faDigits(data.dateText)}</h2>
            <span className="text-xs text-slate-500">{faDigits(data.onlineRows.length)} آزمون</span>
          </div>
          <table className="w-full min-w-[900px] text-right text-xs">
            <caption className="sr-only">امتحانات آنلاین</caption>
            <thead>
              <tr className="bg-slate-100 text-slate-600">
                <th scope="col" className="p-2.5">ساعت</th>
                <th scope="col" className="p-2.5">درس (کد · عنوان · گروه)</th>
                <th scope="col" className="p-2.5">استاد(ها)</th>
                <th scope="col" className="p-2.5">بارگذاری سؤال</th>
                <th scope="col" className="p-2.5">ثبتنامی</th>
                <th scope="col" className="p-2.5">حاضر / غایب</th>
                <th scope="col" className="p-2.5">وضعیت</th>
                <th scope="col" className="p-2.5 text-center">عملیات</th>
              </tr>
            </thead>
            <tbody>
              {data.onlineRows.map((r) => (
                <tr key={r.id} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className="whitespace-nowrap p-2.5 text-xs text-slate-700">
                    {r.startTime ? faDigits(r.startTime) : '—'} تا {r.endTime ? faDigits(r.endTime) : '—'}
                  </td>
                  <td className="p-2.5">
                    <div className="font-bold text-slate-800">{r.course}</div>
                    <div className="text-xs text-slate-500">
                      {r.code ? `کد ${r.code} · ` : ''}گروه {faDigits(r.groupNumber)} · {r.title}
                    </div>
                  </td>
                  <td className="p-2.5 text-xs text-slate-600">{r.professors}</td>
                  <td className="p-2.5">
                    {r.questions > 0
                      ? <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-xs font-bold text-emerald-800">✓ {faDigits(r.questions)} سؤال</span>
                      : <span className="rounded bg-rose-100 px-1.5 py-0.5 text-xs font-bold text-rose-800">✗ بدون سؤال</span>}
                  </td>
                  <td className="p-2.5 font-bold text-slate-700">{faDigits(r.enrolled)}</td>
                  <td className="p-2.5">
                    <span className="font-bold text-emerald-800">{faDigits(r.present)}</span>
                    {' / '}
                    <span className="font-bold text-rose-700">{faDigits(r.absent)}</span>
                  </td>
                  <td className="p-2.5">
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-bold text-slate-700">{r.statusLabel}</span>
                  </td>
                  <td className="p-2.5 text-center">
                    <div className="flex flex-wrap items-center justify-center gap-1">
                      <Link
                        to={`/admin/online-exams/${r.id}/monitor`}
                        className="rounded border border-indigo-300 bg-indigo-50 px-2 py-1 text-[11px] font-bold text-indigo-800"
                      >
                        پایش / غایبین
                      </Link>
                      {data.isAdmin && r.ended && r.absent > 0
                        ? <RemoveAbsenteesForm row={r} onDone={(ok, text) => setNotice({ ok, text })} />
                        : null}
                    </div>
                  </td>
                </tr>
              ))}
              {data.onlineRows.length === 0 && (
                <tr><td colSpan={8} className="p-6 text-center text-slate-400">
                  {data.anyData && data.hasFilter ? 'موردی با این فیلترها پیدا نشد.' : 'امتحان آنلاین برای این روز تعریف نشده است.'}
                </td></tr>
              )}
            </tbody>
          </table>
        </section>
      )}

      {!data.anyData && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-6 text-center text-sm text-slate-500">
          در این روز امتحانی (حضوری یا آنلاین) تعریف نشده است.
        </div>
      )}

      <p className="text-xs text-slate-500">
        راهنما: «غایب» یعنی ثبتنامیِ ارائه که هیچ تلاشی در آزمون نساخته است. حذفِ غایبین فقط پس از پایان آزمون،
        فقط برای ADMIN و همیشه همراه ثبت مصوبهٔ شورای آموزشی در ممیزی انجام میشود (حذفِ نرمِ قابل بازگشت، وضعیت DROPPED).
        ساعت امتحانات حضوری از تقویم مصوب (`schedules`) خوانده میشود.
      </p>
    </div>
  );
}
