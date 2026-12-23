import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { faDigits } from '@/lib/fa';
import { getStudentTranscript, type TranscriptTerm } from '@/lib/student-api';

// ═══ Term transcript — port of student/transcript/term (TranscriptView
// with forceView="term"): one semester's rows, term selector and print,
// over the same transcript API as the full transcript page. ═══

function resultLabel(result: string): { text: string; className: string } {
  switch (result) {
    case 'PENDING':
      return { text: 'جاری', className: 'text-muted-foreground' };
    case 'FAILED':
      return { text: 'مردود', className: 'text-red-600' };
    case 'PASSED':
      return { text: 'قبول', className: 'text-emerald-600' };
    default:
      return { text: result, className: 'text-muted-foreground' };
  }
}

function TermTable({ term }: { term: TranscriptTerm }) {
  return (
    <div className="overflow-hidden rounded-xl border border-slate-300 bg-white">
      <div className="flex items-center justify-between gap-2 border-b border-slate-300 bg-slate-100 px-3 py-1.5">
        <span className="text-[11px] font-black text-slate-900">
          📚 {term.displayTitle}
          {term.isCurrent ? (
            <span className="mr-1 rounded bg-emerald-700 px-1.5 py-0.5 text-[9px] font-bold text-white">جاری</span>
          ) : null}
        </span>
        <span className="font-mono text-[10px] text-slate-600" dir="ltr">
          {faDigits(term.displayYear)} / {faDigits(term.semester)}
        </span>
      </div>
      <table className="w-full border-collapse text-right text-[11px]">
        <thead>
          <tr className="border-b border-slate-300 bg-slate-50 font-bold text-slate-800">
            <th className="w-6 border-l border-slate-200 p-1 text-center">#</th>
            <th className="w-16 border-l border-slate-200 p-1 text-center">کد درس</th>
            <th className="border-l border-slate-200 p-1">نام درس</th>
            <th className="w-12 border-l border-slate-200 p-1 text-center">واحد</th>
            <th className="w-14 border-l border-slate-200 p-1 text-center">نمره</th>
            <th className="w-20 p-1 text-center">نتیجه</th>
          </tr>
        </thead>
        <tbody>
          {term.rows.map((row, idx) => {
            const res = resultLabel(row.result);
            return (
              <tr key={row.enrollmentId} className="border-b border-slate-200 last:border-0">
                <td className="border-l border-slate-200 p-1 text-center text-slate-500">{faDigits(String(idx + 1))}</td>
                <td className="border-l border-slate-200 p-1 text-center font-mono text-[10px]" dir="ltr">{row.code}</td>
                <td className="border-l border-slate-200 p-1 font-semibold text-slate-900">{row.title}</td>
                <td className="border-l border-slate-200 p-1 text-center font-bold">{faDigits(String(row.units))}</td>
                <td className="border-l border-slate-200 p-1 text-center font-black">
                  {row.grade == null ? (
                    <span className="text-slate-400">—</span>
                  ) : row.isDescriptive ? (
                    <span className="text-[10px] text-emerald-700">قبول</span>
                  ) : (
                    faDigits(row.grade.toFixed(2))
                  )}
                </td>
                <td className={`p-1 text-center text-[10px] font-bold ${res.className}`}>{res.text}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="flex items-center justify-between border-t border-slate-300 bg-slate-100 p-2 text-[10px] font-bold text-slate-800">
        <div className="flex gap-3">
          <span>اخذ: <b className="font-mono">{faDigits(String(term.units))}</b></span>
          <span>گذرانده: <b className="font-mono text-emerald-700">{faDigits(String(term.passedUnits))}</b></span>
        </div>
        <span>معدل نیمسال: <b className="font-mono">{term.gpa == null ? '—' : faDigits(term.gpa.toFixed(2))}</b></span>
      </div>
    </div>
  );
}

export function StudentTermTranscriptPage() {
  const [params, setParams] = useSearchParams();
  const record = params.get('record') ? Number(params.get('record')) : null;
  const wantedTerm = params.get('term') ? Number(params.get('term')) : null;

  const { data, isLoading, isError } = useQuery({
    queryKey: ['student-transcript', record],
    queryFn: () => getStudentTranscript({ record }),
    staleTime: 30_000,
  });

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-[60vh] w-full" />
      </div>
    );
  }
  if (isError || !data) {
    return (
      <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">
        دریافت کارنامه ناموفق بود.
      </CardContent></Card>
    );
  }

  const allTerms = data.academicYears.flatMap((y) => y.terms);
  const activeTerm = allTerms.find((t) => t.termId === wantedTerm)
    ?? allTerms.find((t) => t.isCurrent)
    ?? allTerms[allTerms.length - 1]
    ?? null;

  const choose = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) next.set(k, v);
    setParams(next, { replace: true });
  };

  return (
    <div className="space-y-4">
      {data.records.length > 1 ? (
        <div className="no-print flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-3 text-xs">
          <span className="font-bold text-muted-foreground">پروندهٔ تحصیلی (مقطع):</span>
          {data.records.map((r) => (
            <button key={r.id} type="button" onClick={() => choose({ record: String(r.id) })}
              className={`rounded-lg border px-2.5 py-1 font-bold ${
                r.id === data.activeRecordId
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border text-muted-foreground hover:bg-muted'
              }`}>
              {r.degreeTitle ?? 'مقطع نامشخص'} · <span className="font-mono" dir="ltr">{faDigits(r.studentCode)}</span>
              {r.status === 'GRADUATED' ? ' — فارغ‌التحصیل' : ''}
            </button>
          ))}
        </div>
      ) : null}

      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3 px-4">
        <div>
          <h1 className="text-sm font-bold">کارنامهٔ نیمسال — نسخهٔ مشاهده‌ای</h1>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {activeTerm ? `ریزنمرات نیمسال ${activeTerm.displayTitle}` : 'نیمسالی یافت نشد'}
            {' '}— این نسخه <b>فاقد اعتبار اداری (غیرقابل استناد)</b> است
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex overflow-hidden rounded-lg border border-slate-300 text-xs font-bold">
            <Link to={`/student/transcript${record ? `?record=${record}` : ''}`}
              className="bg-white px-3 py-1.5 text-slate-600 hover:bg-slate-50">
              کارنامهٔ کل
            </Link>
            <span className="border-r border-slate-300 bg-slate-800 px-3 py-1.5 text-white">
              کارنامهٔ نیمسال
            </span>
          </div>
          {allTerms.length > 0 && (
            <select value={activeTerm?.termId ?? ''}
              onChange={(e) => choose({ term: e.target.value })}
              className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-bold text-slate-700">
              {[...allTerms].reverse().map((t) => (
                <option key={t.termId} value={t.termId}>{t.displayTitle}</option>
              ))}
            </select>
          )}
          <Button size="sm" onClick={() => window.print()}>
            <Printer className="size-4" aria-hidden />
            چاپ کارنامهٔ نیمسال
          </Button>
        </div>
      </div>

      {activeTerm ? (
        <div className="print-area">
          <TermTable term={activeTerm} />
        </div>
      ) : (
        <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">
          برای این پرونده نیمسالی ثبت نشده است.
        </CardContent></Card>
      )}
    </div>
  );
}
