import Link from 'next/link';
import { generateStudentPrintFormAction } from '../actions';
import {
  PRINT_FORM_KIND_META,
  printFormCopyLabel,
  type PrintCopyKind,
  type PrintFormKind,
} from '@/lib/print-forms-core';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'فرمهای چاپی دانشجو',
  robots: { index: false, follow: false },
};

export default async function StudentPrintFormsPage({
  searchParams,
}: {
  searchParams?: Promise<{ studentId?: string; kind?: string; copy?: string }>;
}) {
  const sp = (await searchParams) ?? {};
  const studentId = Number(sp.studentId ?? '');
  const kind = String(sp.kind ?? '') as PrintFormKind;
  const copy = String(sp.copy ?? '') as PrintCopyKind;

  const result =
    Number.isInteger(studentId) && studentId > 0
      ? await generateStudentPrintFormAction({ studentId, kind, copy })
      : { ok: false, error: 'دانشجو انتخاب نشده است.' };

  return (
    <main className="min-h-screen bg-slate-100 px-4 py-8 font-sans" dir="rtl">
      <div className="mx-auto w-full max-w-3xl space-y-5">
        <header className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <h1 className="text-lg font-black text-slate-900">فرمهای چاپی دانشجو</h1>
          <p className="mt-1 text-xs text-slate-500">
            نسخهٔ رسمی مقادیر کامل دارد؛ نسخهٔ غیررسمی فیلدهای حساس را ماسک میکند.
          </p>
        </header>

        {!result.ok ? (
          <p className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-800">
            {result.error}
          </p>
        ) : result.meta && result.rows ? (
          <article className="rounded-3xl border border-slate-300 bg-white p-6 shadow-sm">
            <header className="border-b-2 border-slate-800 pb-3 text-center">
              <h2 className="text-sm font-black text-slate-900">{result.meta.universityTitle}</h2>
              <h3 className="mt-1 text-xs font-extrabold text-indigo-900">{result.meta.title}</h3>
              <p className="mt-1 text-2xs text-slate-500">{result.meta.copyLabel}</p>
            </header>

            <p className="mt-4 text-2xs leading-6 text-slate-600">{PRINT_FORM_KIND_META[result.meta.kind].intro}</p>

            <dl className="mt-4 grid gap-2 sm:grid-cols-2">
              {result.rows.map(row => (
                <div key={row.key} className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                  <dt className="text-2xs font-bold text-slate-600">{row.label}</dt>
                  <dd className="mt-0.5 text-xs font-bold text-slate-900">{row.value}</dd>
                </div>
              ))}
            </dl>

            <p className="mt-4 text-2xs leading-6 text-slate-600">{PRINT_FORM_KIND_META[result.meta.kind].hint}</p>
            <ul className="mt-2 list-inside list-disc text-2xs text-slate-600">
              {PRINT_FORM_KIND_META[result.meta.kind].clauses.map(c => <li key={c}>{c}</li>)}
            </ul>

            <footer className="mt-5 border-t border-slate-200 pt-3 text-2xs text-slate-500">
              نسخهٔ قالب: <span className="font-mono">{result.meta.version}</span>
              {' · '}زمان تولید: {result.meta.generatedAtJalali}
            </footer>
          </article>
        ) : null}

        <p className="text-center text-2xs text-slate-500">
          <Link prefetch={false} href="/admin/students" className="text-indigo-700 hover:underline">
            بازگشت به مدیریت دانشجویان
          </Link>
        </p>
      </div>
    </main>
  );
}
