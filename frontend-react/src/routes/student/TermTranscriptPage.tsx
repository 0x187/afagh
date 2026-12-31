import { openPrintStudio } from '@/lib/print-settings';
import { useQuery } from '@tanstack/react-query';
import { BadgeCheck, Printer } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { faDigits, faNumber } from '@/lib/fa';
import { getStudentTranscript, type TranscriptTerm } from '@/lib/student-api';
import { GradeObjectionPanel } from '@/routes/student/GradeObjectionPanel';
import {
  ApprovalBlock, LegalSignatureFooter, PrintGuidance, SupervisionRow, ValidityBand, jalaliDate,
} from '@/routes/student/TranscriptOfficial';

// ═══ Term transcript — port of student/transcript/term (TranscriptView
// forceView="term"): same official document, scoped to one semester. ═══

function resultLabel(term: TranscriptTerm, result: string, status: string): { text: string; className: string } {
  switch (result) {
    case 'PENDING':
      if (status === 'DROPPED') return { text: 'حذف‌شده', className: 'text-slate-500' };
      return term.isCurrent
        ? { text: 'جاری', className: 'text-slate-500' }
        : { text: 'بی‌نمره', className: 'text-amber-700' };
    case 'FAILED':
      return { text: 'مردود', className: 'text-red-600' };
    case 'PASSED':
      return { text: 'قبول', className: 'text-emerald-600' };
    case 'EQUIV':
      return { text: 'معادل', className: 'text-teal-600' };
    case 'EMERGENCY':
      return { text: 'حذف اضطراری', className: 'text-rose-600' };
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
          {term.termType === 'EQUIVALENCE' ? (
            <span className="mr-1 rounded bg-amber-100 px-1 py-0.5 text-[9px] font-bold text-amber-800">معادل‌سازی</span>
          ) : null}
          {term.termType === 'SUMMER' && !term.displayTitle.includes('تابستان') ? (
            <span className="mr-1 rounded bg-sky-100 px-1 py-0.5 text-[9px] font-bold text-sky-800">تابستان</span>
          ) : null}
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
            <th className="w-6 border-l border-slate-200 p-1 text-center">ردیف</th>
            <th className="w-16 border-l border-slate-200 p-1 text-center">کد درس</th>
            <th className="border-l border-slate-200 p-1">نام درس</th>
            <th className="w-12 border-l border-slate-200 p-1 text-center">واحد</th>
            <th className="w-14 border-l border-slate-200 p-1 text-center">نمره</th>
            <th className="w-20 p-1 text-center">نتیجه / وضعیت</th>
          </tr>
        </thead>
        <tbody>
          {term.rows.map((row, idx) => {
            const res = resultLabel(term, row.result, row.status);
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
        <div className="flex gap-3">
          <span>مؤثر: <b className="font-mono">{faDigits(String(term.gradedUnits))}</b></span>
          <span>معدل: <b className="font-mono">{term.gpa == null ? '—' : faDigits(term.gpa.toFixed(2))}</b></span>
        </div>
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

  const failedUnits = activeTerm
    ? activeTerm.rows.reduce((sum, r) => sum + (r.result === 'FAILED' ? r.units : 0), 0)
    : 0;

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
          <span className="text-[10px] text-muted-foreground">هر مقطع کارنامهٔ جداگانه و QR جدا دارد.</span>
        </div>
      ) : null}

      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3 px-4">
        <div>
          <h1 className="text-sm font-bold">کارنامه نیمسال — نسخهٔ مشاهده‌ای</h1>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {activeTerm ? `ریزنمرات نیمسال ${activeTerm.displayTitle}` : 'نیمسالی یافت نشد'}
            {' '}— این نسخه <b>فاقد اعتبار اداری (غیرقابل استناد)</b> است
            {activeTerm ? (
              <span className="mr-2 rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[10px] font-bold">
                دامنه: {activeTerm.displayTitle}
              </span>
            ) : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex overflow-hidden rounded-lg border border-slate-300 text-xs font-bold dark:border-slate-600">
            <Link to={`/student/transcript${record ? `?record=${record}` : ''}`}
              className="bg-white px-3 py-1.5 text-slate-600 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-300">
              کارنامهٔ کل
            </Link>
            <span className="border-r border-slate-300 bg-slate-800 px-3 py-1.5 text-white dark:border-slate-600">
              کارنامهٔ نیمسال
            </span>
          </div>
          {allTerms.length > 0 ? (
            <select value={activeTerm?.termId ?? ''}
              onChange={(e) => choose({ term: e.target.value })}
              className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-bold text-slate-700 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200">
              {[...allTerms].reverse().map((t) => (
                <option key={t.termId} value={t.termId}>{t.displayTitle}</option>
              ))}
            </select>
          ) : null}
          <Button size="sm" onClick={() => openPrintStudio()}>
            <Printer className="size-4" aria-hidden />
            چاپ کارنامهٔ نیمسال
          </Button>
        </div>
      </div>

      <PrintGuidance />

      {activeTerm ? (
        <div className="print-area relative rounded-xl border-2 border-slate-800 bg-white p-5 text-xs text-slate-900 shadow-xl sm:p-8">
          {!data.qr ? (
            <div aria-hidden className="pointer-events-none absolute inset-0 flex flex-wrap items-center justify-center gap-10 overflow-hidden opacity-[0.06]">
              {['غیرقابل استناد', 'غیرقابل استناد', 'غیرقابل استناد', 'غیرقابل استناد'].map((w, i) => (
                <span key={i} className="-rotate-12 text-4xl font-black">{w}</span>
              ))}
            </div>
          ) : null}

          {/* Official three-part header */}
          <div className="mb-4 border-b-2 border-slate-800 pb-4">
            <div className="grid grid-cols-1 items-center gap-3 text-center sm:grid-cols-3">
              <div className="space-y-0.5 text-right">
                <p className="font-bold">جمهوری اسلامی ایران</p>
                <p className="font-semibold">وزارت علوم، تحقیقات و فناوری</p>
                <p className="text-sm font-extrabold">{data.university.title}</p>
                <p className="text-[11px] text-slate-500">معاونت آموزشی و تحصیلات تکمیلی</p>
              </div>
              <div className="flex flex-col items-center justify-center">
                {data.university.logoUrl ? (
                  <img src={data.university.logoUrl} alt="آرم دانشگاه" className="mb-1 h-12 w-12 object-contain" />
                ) : (
                  <span className="mb-1 flex size-11 items-center justify-center rounded-full border border-slate-300">
                    <BadgeCheck className="size-6 text-slate-400" aria-hidden />
                  </span>
                )}
                <h2 className="border-b border-slate-800 px-4 pb-0.5 text-base font-black tracking-wide">کارنامهٔ نیمسال</h2>
                <p className="mt-0.5 text-[10px] text-slate-600">ریزنمرات نیمسال {activeTerm.displayTitle}</p>
              </div>
              <div className="space-y-1 font-mono text-[11px] sm:text-left">
                <p><span className="font-sans text-slate-500">شماره پرونده: </span><b>{faDigits(data.student.studentCode)}</b></p>
                <p><span className="font-sans text-slate-500">تاریخ صدور: </span><b className="font-sans">{jalaliDate(data.generatedAt)}</b></p>
                <p><span className="font-sans text-slate-500">صفحه: </span><b className="font-sans">۱ از ۱</b></p>
                <p><span className="font-sans text-slate-500">وضعیت: </span><b className="font-sans text-emerald-800">{data.statusLabel}</b></p>
              </div>
            </div>
          </div>

          <ValidityBand data={data} />

          {/* Identity */}
          <div className="mb-5 overflow-hidden border border-slate-800">
            <div className="border-b border-slate-800 bg-slate-100 px-3 py-1 text-[11px] font-bold">
              مشخصات فردی، تحصیلی و آیین‌نامهٔ ملاک عمل
            </div>
            <table className="w-full border-collapse text-right text-[11px]">
              <tbody>
                <tr className="border-b border-slate-300">
                  <td className="w-1/6 border-l border-slate-300 bg-slate-50 p-1.5 font-medium text-slate-600">نام و نام خانوادگی:</td>
                  <td className="w-2/6 border-l border-slate-300 p-1.5 font-bold">{data.student.name}</td>
                  <td className="w-1/6 border-l border-slate-300 bg-slate-50 p-1.5 font-medium text-slate-600">شمارهٔ دانشجویی:</td>
                  <td className="w-2/6 p-1.5 font-mono font-bold" dir="ltr">{faDigits(data.student.studentCode)}</td>
                </tr>
                <tr className="border-b border-slate-300">
                  <td className="border-l border-slate-300 bg-slate-50 p-1.5 font-medium text-slate-600">کد ملی:</td>
                  <td className="border-l border-slate-300 p-1.5 font-mono" dir="ltr">{faDigits(data.nationalIdMasked)}</td>
                  <td className="border-l border-slate-300 bg-slate-50 p-1.5 font-medium text-slate-600">مقطع تحصیلی:</td>
                  <td className="p-1.5 font-semibold">{data.degreeTitle}</td>
                </tr>
                <tr className="border-b border-slate-300">
                  <td className="border-l border-slate-300 bg-slate-50 p-1.5 font-medium text-slate-600">رشتهٔ تحصیلی:</td>
                  <td className="border-l border-slate-300 p-1.5 font-bold">{data.majorName}</td>
                  <td className="border-l border-slate-300 bg-slate-50 p-1.5 font-medium text-slate-600">سال ورود / نوع دوره:</td>
                  <td className="p-1.5 font-semibold">{faDigits(data.entryYear)} / {data.studyType}</td>
                </tr>
                <tr>
                  <td className="border-l border-slate-300 bg-slate-50 p-1.5 font-medium text-slate-600">آیین‌نامهٔ ملاک عمل:</td>
                  <td colSpan={3} className="p-1.5 font-semibold">
                    <span className="font-bold text-indigo-950">{data.regulationTitle}</span>
                    <span className="mr-2 text-[10px] text-slate-500">({data.regulationPolicy})</span>
                  </td>
                </tr>
                <SupervisionRow data={data} />
              </tbody>
            </table>
          </div>

          <TermTable term={activeTerm} />

          {/* Term summary */}
          <div className="mt-6 overflow-hidden border-2 border-slate-800">
            <div className="bg-slate-800 px-3 py-1 text-center text-xs font-bold text-white">
              خلاصه وضعیت نیمسال {activeTerm.displayTitle}
            </div>
            <table className="w-full border-collapse text-center text-[11px] font-bold">
              <tbody>
                <tr className="border-b border-slate-400 bg-slate-100 text-slate-700">
                  <td className="border-l border-slate-300 p-2">واحد‌های اخذشده</td>
                  <td className="border-l border-slate-300 p-2">واحد‌های گذرانده</td>
                  <td className="border-l border-slate-300 p-2">واحد‌های مردودی</td>
                  <td className="border-l border-slate-300 p-2">واحد‌های مؤثر در معدل</td>
                  <td className="border-l border-slate-300 bg-slate-200 p-2 text-slate-950">معدل نیمسال</td>
                  <td className="p-2">وضعیت دانشجو</td>
                </tr>
                <tr className="font-mono text-xs text-slate-950">
                  <td className="border-l border-slate-300 p-2">{faNumber(activeTerm.units)} واحد</td>
                  <td className="border-l border-slate-300 p-2 text-emerald-800">{faNumber(activeTerm.passedUnits)} واحد</td>
                  <td className="border-l border-slate-300 p-2 text-red-700">{faNumber(failedUnits)} واحد</td>
                  <td className="border-l border-slate-300 p-2">{faNumber(activeTerm.gradedUnits)} واحد</td>
                  <td className="border-l border-slate-300 bg-emerald-50 p-2 text-sm font-black text-emerald-950">
                    {activeTerm.gpa == null ? '—' : faDigits(activeTerm.gpa.toFixed(2))}
                  </td>
                  <td className="p-2 font-sans font-bold text-emerald-800">{data.statusLabel}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <LegalSignatureFooter data={data} />
        </div>
      ) : (
        <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">
          برای این پرونده نیمسالی ثبت نشده است.
        </CardContent></Card>
      )}

      <div className="no-print space-y-3">
        <ApprovalBlock data={data} />
        <GradeObjectionPanel terms={data.objectionPanel.terms} existing={data.objectionPanel.existing} />
      </div>
    </div>
  );
}
