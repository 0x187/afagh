import { useQuery } from '@tanstack/react-query';
import type { FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { Skeleton } from '@/components/ui/skeleton';
import { getEnrollmentKPI } from '@/lib/edu-api';
import { faDigits, faNumber } from '@/lib/fa';

// ═══ Enrollment KPI — port of admin/reports/enrollment-kpi. ═══

const STATUS_OPTIONS = [
  { value: 'REGISTERED', label: 'ثبت‌شده' },
  { value: 'FINALIZED', label: 'نهایی‌شده' },
  { value: 'PENDING_COUNCIL', label: 'در انتظار شورا' },
  { value: 'WAITLISTED', label: 'لیست انتظار' },
  { value: 'DROPPED', label: 'حذف‌شده' },
];

const faUnit = (n: number) =>
  faDigits(n.toLocaleString('en-US', { maximumFractionDigits: 2 }).replace('.', '٫'));

export function AdminEnrollmentKpiPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryString = searchParams.toString();
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['enrollment-kpi', queryString],
    queryFn: () => getEnrollmentKPI(new URLSearchParams(queryString)),
    retry: false,
  });

  if (isLoading) return <Skeleton className="h-96 w-full" />;
  if (isError || !data) {
    return (
      <div className="rounded-2xl border border-rose-300 bg-rose-50 p-4 text-xs font-extrabold text-rose-800">
        {error instanceof Error ? error.message : 'خطا در خواندن گزارش.'}
      </div>
    );
  }
  if (data.noUniversity) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center p-6">
        <div className="max-w-md space-y-2 rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm">
          <div className="text-2xl" aria-hidden>🔒</div>
          <h2 className="font-extrabold text-slate-900">دانشگاه فعال مشخص نیست</h2>
          <p className="text-xs font-bold leading-relaxed text-slate-600">
            برای دیدن آمار ثبت‌نام ترم باید یک دانشگاه فعالِ مجاز انتخاب شود.
            اگر چند دانشگاه دارید، از سوییچرِ سربرگ دانشگاه را انتخاب کنید.
          </p>
          <Link to="/admin/reports" className="mt-1 inline-block text-xs font-extrabold text-indigo-800 hover:underline">
            بازگشت به مرکز گزارش‌ها
          </Link>
        </div>
      </div>
    );
  }

  const { summary, table } = data;
  const facultyNameById = new Map(data.faculties.map((f) => [f.id, f.name ?? '']));
  const cards = [
    { label: 'کل ثبت‌نام‌ها', value: faNumber(summary.total), hint: `${faNumber(table.length)} گروه دانشکده/رشته/مقطع`, border: 'border-slate-200', tone: 'text-slate-900' },
    { label: 'ثبت‌نام قطعی', value: faNumber(summary.activeSeats), hint: `ثبت‌شده ${faNumber(summary.registered)} · نهایی‌شده ${faNumber(summary.finalized)}`, border: 'border-emerald-200', tone: 'text-emerald-700' },
    { label: 'در انتظار شورا', value: faNumber(summary.pendingCouncil), hint: 'ارجاع‌شده برای تصمیم شورا', border: 'border-amber-200', tone: 'text-amber-700' },
    { label: 'لیست انتظار', value: faNumber(summary.waitlisted), hint: 'بدون اشغال صندلی', border: 'border-sky-200', tone: 'text-sky-700' },
    { label: 'حذف‌شده', value: faNumber(summary.dropped), hint: 'حذف نرم (DROPPED)', border: 'border-rose-200', tone: 'text-rose-700' },
    { label: 'دانشجویان یکتا', value: faNumber(summary.uniqueStudents), hint: 'در ردیف‌های فیلترشده', border: 'border-indigo-200', tone: 'text-indigo-800' },
    { label: 'ارائه‌های دارای ثبت‌نام', value: faNumber(summary.uniqueOfferings), hint: 'کلاس/گروه یکتا', border: 'border-violet-200', tone: 'text-violet-800' },
    { label: 'مجموع واحد', value: faUnit(summary.totalUnits), hint: 'بدون ثبت‌نام‌های حذف‌شده', border: 'border-teal-200', tone: 'text-teal-800' },
  ];
  const selectClass = 'mt-1 block w-full min-w-[9rem] rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-bold text-slate-800';
  const labelClass = 'text-xs font-extrabold text-slate-600';

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const next = new URLSearchParams();
    for (const key of ['term', 'faculty', 'major', 'degree', 'status']) {
      const value = String(fd.get(key) ?? '');
      if (value) next.set(key, value);
    }
    setSearchParams(next);
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="rounded-2xl border border-indigo-700/50 bg-gradient-to-l from-indigo-950 via-indigo-900 to-slate-900 p-5 text-white shadow-lg">
        <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <div className="mb-1 flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-amber-400 px-2.5 py-0.5 text-xs font-bold text-slate-950">KPI آمار ثبت‌نام ترم</span>
              <span className="text-xs text-indigo-200">{data.universityTitle}</span>
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight"><span aria-hidden>📊</span> آمار ثبت‌نام ترم</h1>
            <p className="mt-1 text-xs font-bold leading-relaxed text-indigo-200">
              {data.termLabel} · {faNumber(summary.total)} ثبت‌نام · {faNumber(summary.uniqueStudents)} دانشجو · {faNumber(summary.uniqueOfferings)} ارائه
              {data.activeFilterCount > 0 ? ` · ${faNumber(data.activeFilterCount)} فیلتر فعال` : ''}
            </p>
          </div>
          <Link to="/admin/reports" className="rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-xs font-extrabold text-white shadow-md transition hover:bg-white/20">
            ← بازگشت به مرکز گزارش‌ها
          </Link>
        </div>
      </div>

      <form
        key={`${queryString}|${data.filters.termId ?? 'all'}`}
        onSubmit={submit}
        className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm print:hidden"
      >
        <div className="flex flex-wrap items-end gap-3">
          <label className={labelClass}>ترم
            <select name="term" defaultValue={data.filters.termId != null ? String(data.filters.termId) : 'all'} className={selectClass}>
              <option value="all">همهٔ ترم‌ها</option>
              {data.terms.map((t) => (
                <option key={t.id} value={String(t.id)}>
                  {t.title || t.termCode} ({t.termCode}){t.isCurrent === 1 ? ' — جاری' : ''}
                </option>
              ))}
            </select>
          </label>
          <label className={labelClass}>دانشکده
            <select name="faculty" defaultValue={data.filters.facultyId != null ? String(data.filters.facultyId) : ''} className={selectClass}>
              <option value="">همهٔ دانشکده‌ها</option>
              {data.faculties.map((f) => <option key={f.id} value={String(f.id)}>{f.name}</option>)}
            </select>
          </label>
          <label className={labelClass}>رشته
            <select name="major" defaultValue={data.filters.majorId != null ? String(data.filters.majorId) : ''} className={selectClass}>
              <option value="">همهٔ رشته‌ها</option>
              {data.majors.map((m) => {
                const fac = m.facultyId != null ? facultyNameById.get(m.facultyId) : null;
                return <option key={m.id} value={String(m.id)}>{m.name}{fac ? ` — ${fac}` : ''}</option>;
              })}
            </select>
          </label>
          <label className={labelClass}>مقطع
            <select name="degree" defaultValue={data.filters.degreeLevelId != null ? String(data.filters.degreeLevelId) : ''} className={selectClass}>
              <option value="">همهٔ مقاطع</option>
              {data.degrees.map((d) => <option key={d.id} value={String(d.id)}>{d.title}</option>)}
            </select>
          </label>
          <label className={labelClass}>وضعیت
            <select name="status" defaultValue={data.filters.status ?? ''} className={selectClass}>
              <option value="">همهٔ وضعیت‌ها</option>
              {STATUS_OPTIONS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </label>
          <button type="submit" className="rounded-lg bg-indigo-700 px-4 py-2 text-xs font-black text-white shadow-sm transition hover:bg-indigo-800">اعمال فیلتر</button>
          <Link to="/admin/reports/enrollment-kpi" className="rounded-lg bg-slate-100 px-4 py-2 text-xs font-black text-slate-700 transition hover:bg-slate-200">پاک‌کردن فیلترها</Link>
        </div>
        <p className="text-[11px] font-bold leading-relaxed text-slate-400">
          اگر ترم انتخاب نشود، در نخستین ورود «ترم جاری» دانشگاه نمایش داده می‌شود؛ گزینهٔ «همهٔ ترم‌ها» ثبت‌نام‌های همهٔ ترم‌های همین دانشگاه را جمع می‌زند.
          فیلتر دانشکده بر اساس دانشکدهٔ رشتهٔ دانشجو و مقطع بر اساس مقطع پروندهٔ دانشجو اعمال می‌شود.
        </p>
      </form>

      {data.loadError && (
        <div className="rounded-2xl border border-rose-300 bg-rose-50 p-4 text-xs font-extrabold leading-relaxed text-rose-800">
          <span aria-hidden>⚠️</span> خطا در خواندن ردیف‌های ثبت‌نام. اعداد زیر صفر هستند و قابل اتکا نیستند؛ دوباره تلاش کنید.
        </div>
      )}
      {data.truncated && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs font-extrabold leading-relaxed text-amber-900">
          <span aria-hidden>⚠️</span> تعداد ردیف‌های خام به سقف {faNumber(data.maxRows)} رسید و ادامهٔ ردیف‌ها خوانده نشد. برای دقت بیشتر ترم، دانشکده، رشته یا مقطع را فیلتر کنید.
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {cards.map((c) => (
          <div key={c.label} className={`rounded-2xl border bg-white p-4 shadow-sm ${c.border}`}>
            <div className="text-xs font-extrabold text-slate-500">{c.label}</div>
            <div className={`mt-1 text-2xl font-extrabold ${c.tone}`}>{c.value}</div>
            <div className="mt-1 text-[11px] font-bold leading-5 text-slate-400">{c.hint}</div>
          </div>
        ))}
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="mb-2 text-sm font-extrabold text-slate-900"><span aria-hidden>🧾</span> خلاصه به تفکیک وضعیت</h2>
        {data.statusBreakdown.length === 0 ? (
          <p className="text-xs font-bold text-slate-400">برای فیلترهای انتخابی هیچ ثبت‌نامی یافت نشد.</p>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {data.statusBreakdown.map((s) => (
              <span key={s.status} className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-extrabold text-slate-700">
                <span>{s.label}</span>
                <span className="rounded-full border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[11px] text-slate-600">{faNumber(s.count)}</span>
              </span>
            ))}
            <span className="mr-auto text-[11px] font-bold text-slate-400">مجموع: {faNumber(summary.total)}</span>
          </div>
        )}
      </div>

      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-extrabold text-slate-900"><span aria-hidden>📋</span> جدول ثبت‌نام به تفکیک دانشکده، رشته و مقطع</h2>
          <span className="text-xs font-bold text-slate-500">مرتب‌شده بر اساس بیشترین تعداد ثبت‌نام · {data.termLabel}</span>
        </div>
        {table.length === 0 ? (
          <div className="space-y-1 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
            <div className="text-2xl" aria-hidden>🗂️</div>
            <h3 className="text-sm font-extrabold text-slate-800">برای این فیلترها ثبت‌نامی یافت نشد</h3>
            <p className="text-xs font-bold leading-relaxed text-slate-500">ترم یا یکی از فیلترهای دانشکده/رشته/مقطع/وضعیت را تغییر دهید یا فیلترها را پاک کنید.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <caption className="sr-only">جزئیات ثبت‌نام به تفکیک دانشکده و رشته</caption>
              <thead>
                <tr className="bg-slate-900 text-center text-white">
                  {['دانشکده', 'رشته', 'مقطع', 'کل', 'ثبت‌شده', 'نهایی‌شده', 'در انتظار شورا', 'لیست انتظار', 'حذف‌شده', 'سایر', 'دانشجوی یکتا', 'ارائه', 'واحد'].map((h, i) => (
                    <th key={h} scope="col" className={`border border-slate-800 p-2.5 ${i < 2 ? 'text-right' : ''}`}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.map((r) => (
                  <tr key={r.key} className="text-center transition hover:bg-slate-50">
                    <td className="border border-slate-200 p-2.5 text-right font-extrabold text-slate-800">{r.facultyName}</td>
                    <td className="border border-slate-200 p-2.5 text-right font-bold text-slate-700">{r.majorName}</td>
                    <td className="border border-slate-200 p-2.5 font-bold text-slate-700">{r.degreeTitle}</td>
                    <td className="border border-slate-200 p-2.5 font-extrabold text-slate-900">{faNumber(r.total)}</td>
                    <td className="border border-slate-200 p-2.5 font-extrabold text-emerald-700">{faNumber(r.registered)}</td>
                    <td className="border border-slate-200 p-2.5 font-bold text-emerald-700">{faNumber(r.finalized)}</td>
                    <td className="border border-slate-200 p-2.5 font-bold text-amber-700">{faNumber(r.pendingCouncil)}</td>
                    <td className="border border-slate-200 p-2.5 font-bold text-sky-700">{faNumber(r.waitlisted)}</td>
                    <td className="border border-slate-200 p-2.5 font-bold text-rose-700">{faNumber(r.dropped)}</td>
                    <td className="border border-slate-200 p-2.5 font-bold text-slate-500">{faNumber(r.other)}</td>
                    <td className="border border-slate-200 p-2.5 font-bold text-indigo-800">{faNumber(r.students)}</td>
                    <td className="border border-slate-200 p-2.5 font-bold text-violet-800">{faNumber(r.offerings)}</td>
                    <td className="border border-slate-200 p-2.5 font-bold text-teal-800">{faUnit(r.units)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 text-center text-xs font-black text-slate-800">
                  <td className="border border-slate-200 p-2.5 text-right" colSpan={3}>جمع کل ({faNumber(table.length)} گروه)</td>
                  <td className="border border-slate-200 p-2.5">{faNumber(summary.total)}</td>
                  <td className="border border-slate-200 p-2.5 text-emerald-800">{faNumber(summary.registered)}</td>
                  <td className="border border-slate-200 p-2.5 text-emerald-800">{faNumber(summary.finalized)}</td>
                  <td className="border border-slate-200 p-2.5 text-amber-800">{faNumber(summary.pendingCouncil)}</td>
                  <td className="border border-slate-200 p-2.5 text-sky-800">{faNumber(summary.waitlisted)}</td>
                  <td className="border border-slate-200 p-2.5 text-rose-800">{faNumber(summary.dropped)}</td>
                  <td className="border border-slate-200 p-2.5">{faNumber(summary.other)}</td>
                  <td className="border border-slate-200 p-2.5 text-indigo-800" colSpan={2}>
                    دانشجوی یکتا: {faNumber(summary.uniqueStudents)} · ارائه: {faNumber(summary.uniqueOfferings)}
                  </td>
                  <td className="border border-slate-200 p-2.5 text-teal-800">{faUnit(summary.totalUnits)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        <p className="text-[11px] font-bold leading-relaxed text-slate-500">
          تعریف‌ها: «ثبت‌نام قطعی» = ثبت‌شده (REGISTERED) + نهایی‌شده (FINALIZED)؛ «در انتظار شورا» = PENDING_COUNCIL؛
          «لیست انتظار» = WAITLISTED؛ «حذف‌شده» = DROPPED (حذف نرم). مجموع واحد فقط ثبت‌نام‌های غیرحذف‌شده را جمع می‌زند.
          فیلتر مقطع/دانشکده/رشته از روی پروندهٔ دانشجو (مقطع پرونده، دانشکده و رشتهٔ انتخاب‌شده) خوانده می‌شود.
        </p>
      </div>
    </div>
  );
}
