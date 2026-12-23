/**
 * پنلِ «گزارش‌گیری از فهرست دانشجویان» — بالای لیست، در کارتابل ادمین.
 *
 * دو نکتهٔ طراحی:
 *   ۱) تا «اجرای گزارش» زده نشود هیچ کوئری‌ای اجرا نمی‌شود (بارِ ۴۲هزار رکوردی).
 *   ۲) کامپوننت سروری است و JS ندارد؛ فرم با GET به همان صفحه می‌رود.
 */
import { studentStatusFa } from '@/lib/student-labels';
import type { StudentReportFilters, StudentReportResult } from './report-data';

interface Props {
  years: number[];
  majorNames: string[];
  degrees: { id: number; title: string }[];
  statuses: { status: string; n: number }[];
  filters: StudentReportFilters;
  ran: boolean;
  result: StudentReportResult | null;
  /** لینک خروجی CSV با همان فیلتر‌ها */
  csvHref: string;
}

const fa = (n: number) => n.toLocaleString('fa-IR');
/** سال ورود نباید جداکنندهٔ هزارگان بگیرد («۱٬۴۰۳» غلط است) */
const faYear = (y: number) => String(y).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);

export default function ReportPanel({
  years,
  majorNames,
  degrees,
  statuses,
  filters,
  ran,
  result,
  csvHref,
}: Props) {
  const activeCount =
    (filters.year ? 1 : 0) +
    (filters.major ? 1 : 0) +
    (filters.degreeLevelId ? 1 : 0) +
    (filters.status ? 1 : 0) +
    (filters.q ? 1 : 0);

  return (
    <details className="card !p-0 overflow-hidden bg-white border-slate-300 shadow-sm" open={ran}>
      <summary className="cursor-pointer select-none px-4 py-3 flex flex-wrap items-center gap-2 hover:bg-slate-50">
        <span className="text-sm font-extrabold text-slate-900"><span aria-hidden="true">📊</span> گزارش‌گیری از فهرست دانشجویان</span>
        <span className="text-2xs text-slate-500">
          بر اساس ورودی، رشته، مقطع و وضعیت — با خروجی Excel
        </span>
        {activeCount > 0 && (
          <span className="text-2xs font-bold bg-indigo-100 text-indigo-800 border border-indigo-200 rounded-full px-2 py-0.5">
            {fa(activeCount)} فیلتر فعال
          </span>
        )}
        <span className="mr-auto text-2xs text-slate-400">{ran ? 'باز است' : 'برای باز کردن کلیک کنید'}</span>
      </summary>

      <div className="border-t border-slate-200 p-4 space-y-3">
        <form method="get" action="/admin/students" className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="rep" value="1" />

          <label className="flex flex-col gap-1">
            <span className="text-2xs text-slate-500">سال ورود</span>
            <select
              name="rep_year"
              defaultValue={filters.year ?? ''}
              className="bg-slate-50 border border-slate-300 rounded px-2 py-1.5 text-xs min-w-28"
            >
              <option value="">همه</option>
              {years.map(y => (
                <option key={y} value={y}>{faYear(y)}</option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-2xs text-slate-500">رشته</span>
            <select
              name="rep_major"
              defaultValue={filters.major ?? ''}
              className="bg-slate-50 border border-slate-300 rounded px-2 py-1.5 text-xs min-w-52 max-w-72"
            >
              <option value="">همهٔ رشته‌ها</option>
              {majorNames.map(m => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-2xs text-slate-500">مقطع</span>
            <select
              name="rep_degree"
              defaultValue={filters.degreeLevelId ?? ''}
              className="bg-slate-50 border border-slate-300 rounded px-2 py-1.5 text-xs min-w-32"
            >
              <option value="">همه</option>
              {degrees.map(d => (
                <option key={d.id} value={d.id}>{d.title}</option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-2xs text-slate-500">وضعیت</span>
            <select
              name="rep_status"
              defaultValue={filters.status ?? ''}
              className="bg-slate-50 border border-slate-300 rounded px-2 py-1.5 text-xs min-w-36"
            >
              <option value="">همه</option>
              {statuses.map(s => (
                <option key={s.status} value={s.status}>
                  {studentStatusFa(s.status)} ({fa(s.n)})
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 flex-1 min-w-56">
            <span className="text-2xs text-slate-500">نام، نام خانوادگی یا شماره دانشجویی</span>
            <input
              type="text"
              name="rep_q"
              defaultValue={filters.q ?? ''}
              placeholder="مثلاً: علی رضایی"
              className="bg-slate-50 border border-slate-300 rounded px-3 py-1.5 text-xs w-full"
            />
          </label>

          <button
            type="submit"
            className="min-h-9 px-4 py-2 bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold rounded"
          >
            
            <span aria-hidden="true">▶</span> اجرای گزارش
          </button>

          {ran && (
            <a
              href={csvHref}
              className="min-h-9 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded flex items-center"
              title="خروجی کامل با همین فیلتر‌ها (قابل باز شدن در Excel)"
            >
              
              <span aria-hidden="true">⬇</span> دریافت Excel (CSV)
            </a>
          )}

          {ran && activeCount > 0 && (
            <a
              href="/admin/students?rep=1"
              className="min-h-9 px-3 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-xs rounded flex items-center"
            >
              
              <span aria-hidden="true">✖</span> پاک‌کردن فیلتر‌ها
            </a>
          )}
        </form>

        {!ran && (
          <div className="border border-dashed border-slate-300 rounded-md bg-slate-50 px-4 py-6 text-center">
            <p className="text-xs font-bold text-slate-700">برای دیدن ردیف‌ها، فیلتر‌ها را انتخاب کنید و «اجرای گزارش» را بزنید.</p>
            <p className="text-2xs text-slate-500 mt-1">
              تا وقتی اجرا نزنید، هیچ کوئری‌ای روی ۴۲هزار پرونده اجرا نمی‌شود؛ صفحه سریع می‌ماند.
            </p>
          </div>
        )}

        {ran && result && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-extrabold text-slate-900">
                {fa(result.total)} ردیف
              </span>
              <span className="text-2xs text-slate-500">— {result.summary}</span>
              {result.total > result.rows.length && (
                <span className="text-2xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-0.5">
                  پیش‌نمایش {fa(result.rows.length)} ردیف اول؛ خروجی کامل را از «دریافت Excel» بگیرید.
                </span>
              )}
            </div>

            {result.rows.length === 0 ? (
              <div className="border border-dashed border-slate-300 rounded-md bg-slate-50 px-4 py-6 text-center">
                <p className="text-xs font-bold text-slate-700">با این فیلتر‌ها ردیفی پیدا نشد.</p>
                <p className="text-2xs text-slate-500 mt-1">فیلتر‌ها را ساده‌تر کنید یا «پاک‌کردن فیلتر‌ها» را بزنید.</p>
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-300 rounded">
                <table className="w-full min-w-[900px] table-fixed text-right text-xs">
                  <caption className="sr-only">فهرست دانشجویان</caption>
                  <colgroup>
                    <col style={{ width: 120 }} />
                    <col />
                    <col />
                    <col style={{ width: 110 }} />
                    <col style={{ width: 120 }} />
                    <col />
                    <col style={{ width: 80 }} />
                    <col style={{ width: 110 }} />
                    <col style={{ width: 120 }} />
                  </colgroup>
                  <thead className="bg-slate-100 border-b border-slate-300 text-slate-700 font-bold">
                    <tr>
                      <th scope="col" className="p-2 text-right whitespace-nowrap">شماره دانشجویی</th>
                      <th scope="col" className="p-2 text-right">نام</th>
                      <th scope="col" className="p-2 text-right">نام خانوادگی</th>
                      <th scope="col" className="p-2 text-right whitespace-nowrap">کد ملی</th>
                      <th scope="col" className="p-2 text-right">مقطع</th>
                      <th scope="col" className="p-2 text-right">رشته</th>
                      <th scope="col" className="p-2 text-right whitespace-nowrap">ورودی</th>
                      <th scope="col" className="p-2 text-right whitespace-nowrap">وضعیت</th>
                      <th scope="col" className="p-2 text-right whitespace-nowrap">موبایل</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.map((r, i) => (
                      <tr key={`${r.code ?? 'x'}-${i}`} className="border-b border-slate-200 hover:bg-slate-50">
                        <td className="p-2 font-mono">{r.code ?? '—'}</td>
                        <td className="p-2 truncate" title={r.first ?? ''}>{r.first ?? '—'}</td>
                        <td className="p-2 truncate" title={r.last ?? ''}>{r.last ?? '—'}</td>
                        <td className="p-2 font-mono">{r.nc ?? '—'}</td>
                        <td className="p-2 truncate" title={r.degree ?? ''}>{r.degree ?? '—'}</td>
                        <td className="p-2 truncate" title={r.major ?? ''}>{r.major ?? '—'}</td>
                        <td className="p-2 whitespace-nowrap">{r.year ? faYear(Number(r.year)) : '—'}</td>
                        <td className="p-2 whitespace-nowrap">{studentStatusFa(r.status)}</td>
                        <td className="p-2 font-mono whitespace-nowrap">{r.mobile ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </details>
  );
}
