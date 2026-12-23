import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';

import { Skeleton } from '@/components/ui/skeleton';
import { getStudentPrintForm } from '@/lib/edu-api';
import { faDigits } from '@/lib/fa';

// ═══ Student print forms — port of admin/students/print-forms.
// Official copy shows full values; unofficial masks sensitive fields. ═══

const KINDS = ['REGISTRATION', 'COMMITMENT', 'CONFIRMATION'] as const;

export function AdminStudentPrintFormsPage() {
  const [searchParams] = useSearchParams();
  const studentId = searchParams.get('studentId') ?? '';
  const kind = searchParams.get('kind') || 'REGISTRATION';
  const copy = searchParams.get('copy') ?? '';
  const validStudentId = /^\d+$/.test(studentId) && Number(studentId) > 0;

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['student-print-form', studentId, kind, copy],
    queryFn: () => getStudentPrintForm(studentId, kind, copy),
    enabled: validStudentId,
    staleTime: 0,
    retry: false,
  });

  const kindTitle = (k: string) =>
    data?.kinds.find((m) => m.code === k)?.title
    ?? ({ REGISTRATION: 'فرم ثبت‌نام دانشجو', COMMITMENT: 'فرم تعهد دانشجو', CONFIRMATION: 'فرم تأییدیهٔ اطلاعات دانشجو' } as Record<string, string>)[k]
    ?? k;

  return (
    <main className="min-h-screen bg-slate-100 px-4 py-8" dir="rtl">
      <div className="mx-auto w-full max-w-3xl space-y-5">
        <header className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <h1 className="text-lg font-black text-slate-900">فرم‌های چاپی دانشجو</h1>
          <p className="mt-1 text-xs text-slate-500">
            نسخهٔ رسمی مقادیر کامل دارد؛ نسخهٔ غیررسمی فیلدهای حساس را ماسک می‌کند.
          </p>
          {validStudentId && (
            <nav className="mt-3 flex flex-wrap gap-1.5">
              {KINDS.map((k) => (
                <Link key={k}
                  to={`/admin/students/print-forms?studentId=${studentId}&kind=${k}&copy=OFFICIAL`}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                    data?.meta.kind === k && data?.meta.copy === 'OFFICIAL'
                      ? 'border-indigo-700 bg-indigo-700 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}>
                  {kindTitle(k)} — رسمی
                </Link>
              ))}
              {KINDS.map((k) => (
                <Link key={`${k}-unofficial`}
                  to={`/admin/students/print-forms?studentId=${studentId}&kind=${k}&copy=UNOFFICIAL`}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                    data?.meta.kind === k && data?.meta.copy === 'UNOFFICIAL'
                      ? 'border-slate-700 bg-slate-700 text-white'
                      : 'border-slate-300 bg-slate-50 text-slate-600 hover:bg-slate-100'
                  }`}>
                  {kindTitle(k)} — غیررسمی
                </Link>
              ))}
            </nav>
          )}
        </header>

        {!validStudentId ? (
          <p className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-800">
            دانشجو انتخاب نشده است.
          </p>
        ) : isLoading ? (
          <Skeleton className="h-96 w-full" />
        ) : isError || !data ? (
          <p className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-800">
            {(error as Error | null)?.message ?? 'خطا در تولید فرم چاپی.'}
          </p>
        ) : (
          <>
            <article className="rounded-3xl border border-slate-300 bg-white p-6 shadow-sm">
              <header className="border-b-2 border-slate-800 pb-3 text-center">
                <h2 className="text-sm font-black text-slate-900">{data.meta.universityTitle}</h2>
                <h3 className="mt-1 text-xs font-extrabold text-indigo-900">{data.meta.title}</h3>
                <p className="mt-1 text-[11px] text-slate-500">{data.meta.copyLabel}</p>
              </header>

              <p className="mt-4 text-[11px] leading-6 text-slate-600">{data.meta.intro}</p>

              <dl className="mt-4 grid gap-2 sm:grid-cols-2">
                {data.rows.map((row) => (
                  <div key={row.key} className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                    <dt className="text-[11px] font-bold text-slate-600">{row.label}</dt>
                    <dd className="mt-0.5 text-xs font-bold text-slate-900">{row.value}</dd>
                  </div>
                ))}
              </dl>

              <p className="mt-4 text-[11px] leading-6 text-slate-600">{data.meta.hint}</p>
              <ul className="mt-2 list-inside list-disc text-[11px] text-slate-600">
                {data.meta.clauses.map((c) => <li key={c}>{c}</li>)}
              </ul>

              <footer className="mt-5 border-t border-slate-200 pt-3 text-[11px] text-slate-500">
                نسخهٔ قالب: <span className="font-mono">{data.meta.version}</span>
                {' · '}زمان تولید: {data.meta.generatedAtJalali}
              </footer>
            </article>

            {data.history && data.history.total > 0 && (
              <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
                <h2 className="text-xs font-black text-slate-800">
                  سابقهٔ تولید فرم برای این دانشجو
                </h2>
                <p className="mt-1 text-[11px] text-slate-500">
                  تعداد کل تولیدها: <span className="font-bold text-slate-700">{faDigits(String(data.history.total))}</span>
                  {' '}— فقط دادهٔ غیرحساس (نوع فرم، نسخهٔ کپی، نسخهٔ قالب و زمان).
                </p>
                {data.history.recent.length > 0 && (
                  <ul className="mt-2 divide-y divide-slate-100 text-[11px] text-slate-600">
                    {data.history.recent.map((item) => (
                      <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                        <span className="font-bold text-slate-800">
                          {kindTitle(item.kind)}
                          {' · '}
                          {item.copy === 'UNOFFICIAL' ? 'نسخهٔ غیررسمی (ماسک‌شده)' : 'نسخهٔ رسمی'}
                        </span>
                        <span className="text-[10px] text-slate-500">
                          نسخهٔ قالب <span className="font-mono">{item.version}</span>
                          {' · '}
                          {item.generatedAtJalali}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </>
        )}

        <p className="text-center text-[11px] text-slate-500">
          <Link to="/admin/students" className="text-indigo-700 hover:underline">
            بازگشت به مدیریت دانشجویان
          </Link>
        </p>
      </div>
    </main>
  );
}
