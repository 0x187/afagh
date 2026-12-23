import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';

import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { faDigits } from '@/lib/fa';
import {
  ATTEMPT_STATUS_FA, EXAM_STATUS_FA, examReport, faDateTime, monitorReports,
} from '@/lib/online-exam-api';

// ═══ گزارش نظارت — port of admin/online-exams/reports + [id]/report ═══

export function OnlineExamReportsPage() {
  const q = useQuery({ queryKey: ['oe-reports'], queryFn: monitorReports });
  const rows = q.data?.rows ?? [];
  return (
    <div className="space-y-4">
      <Card className="border-0 bg-gradient-to-l from-slate-800 to-slate-900 text-white">
        <CardContent className="p-5">
          <h1 className="text-base font-black">📑 گزارش نظارت آزمون‌های آنلاین</h1>
          <p className="mt-1 text-xs opacity-80">حضور، غیبت و گزارش‌های تخلف هر آزمون</p>
        </CardContent>
      </Card>
      {q.isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : rows.length === 0 ? (
        <p className="rounded-md bg-muted p-4 text-sm">آزمونی پیدا نشد.</p>
      ) : (
        <div className="overflow-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted text-xs">
              <tr>
                <th className="p-2 text-right">آزمون</th><th className="p-2">درس</th>
                <th className="p-2">وضعیت</th><th className="p-2">بازه</th>
                <th className="p-2">ثبت‌نامی</th><th className="p-2">شرکت‌کرده</th>
                <th className="p-2">غایب</th><th className="p-2">گزارش تخلف</th><th className="p-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.examId} className="border-t">
                  <td className="p-2 font-bold">{r.title}</td>
                  <td className="p-2 text-center">{r.course}</td>
                  <td className="p-2 text-center">{EXAM_STATUS_FA[r.status] ?? r.status}</td>
                  <td className="p-2 text-center text-xs">{faDateTime(r.startAt)} تا {faDateTime(r.endAt)}</td>
                  <td className="p-2 text-center">{faDigits(r.enrolled)}</td>
                  <td className="p-2 text-center">{faDigits(r.attempted)}</td>
                  <td className="p-2 text-center">{faDigits(r.absent)}</td>
                  <td className="p-2 text-center">{faDigits(r.incidents)}</td>
                  <td className="p-2 text-center">
                    <Link className="font-bold text-indigo-700 hover:underline" to={`/admin/online-exams/${r.examId}/report`}>
                      گزارش
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function OnlineExamReportPage() {
  const { id } = useParams();
  const examId = Number(id);
  const q = useQuery({ queryKey: ['oe-report', examId], queryFn: () => examReport(examId) });
  const rep = q.data;
  return (
    <div className="space-y-4">
      <Card className="border-0 bg-gradient-to-l from-slate-800 to-slate-900 text-white">
        <CardContent className="p-5">
          <h1 className="text-base font-black">📑 گزارش آزمون{rep ? ` — ${rep.exam.title}` : ''}</h1>
          {rep && (
            <p className="mt-1 text-xs opacity-80">
              {rep.exam.course} · {EXAM_STATUS_FA[rep.exam.status] ?? rep.exam.status}
              {' · '}{faDateTime(rep.exam.startAt)} تا {faDateTime(rep.exam.endAt)}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2 text-xs font-bold">
            <Link className="rounded-full bg-white/15 px-3 py-1" to={`/admin/online-exams/${examId}/monitor`}>نظارت زنده</Link>
            <Link className="rounded-full bg-white/15 px-3 py-1" to="/admin/online-exams/reports">همهٔ گزارش‌ها</Link>
          </div>
        </CardContent>
      </Card>

      {q.isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : !rep ? (
        <p className="rounded-md bg-rose-50 p-4 text-sm font-bold text-rose-800">{(q.error as Error)?.message ?? 'گزارش پیدا نشد.'}</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {[
              ['ثبت‌نامی', rep.summary.enrolled], ['شرکت‌کرده', rep.summary.attempted],
              ['غایب', rep.summary.absent], ['ثبت نهایی', rep.summary.submitted],
              ['ابطال‌شده', rep.summary.voided], ['گزارش تخلف', rep.summary.incidents],
              ['گزارش باز', rep.summary.openIncidents], ['دارای نکتهٔ نظارتی', rep.summary.withIssues],
            ].map(([label, value]) => (
              <Card key={String(label)}>
                <CardContent className="p-3 text-center">
                  <p className="text-lg font-black">{faDigits(Number(value))}</p>
                  <p className="text-xs text-muted-foreground">{label}</p>
                </CardContent>
              </Card>
            ))}
          </div>
          <div className="overflow-auto rounded-md border">
            <table className="w-full text-xs">
              <thead className="bg-muted">
                <tr>
                  <th className="p-2 text-right">دانشجو</th><th className="p-2">وضعیت</th>
                  <th className="p-2">یکپارچگی</th><th className="p-2">نمره</th>
                  <th className="p-2">ثبت</th><th className="p-2 text-right">نکته‌های نظارتی</th>
                </tr>
              </thead>
              <tbody>
                {rep.rows.map((r) => (
                  <tr key={r.studentCode + String(r.attemptId)} className="border-t align-top">
                    <td className="p-2">
                      <span className="font-black">{r.studentName}</span>
                      <br /><span className="text-muted-foreground">{faDigits(r.studentCode)}</span>
                    </td>
                    <td className="p-2 text-center">{ATTEMPT_STATUS_FA[r.status] ?? r.status}</td>
                    <td className={`p-2 text-center font-black ${r.integrity < 70 ? 'text-rose-700' : ''}`}>
                      {faDigits(r.integrity)}
                    </td>
                    <td className="p-2 text-center">
                      {r.score != null ? `${faDigits(r.score)} (${faDigits(r.percentage ?? 0)}٪)` : '—'}
                    </td>
                    <td className="p-2 text-center">
                      {faDateTime(r.submittedAt)}
                      {r.submitReason && <div className="text-muted-foreground">{r.submitReason}</div>}
                    </td>
                    <td className="p-2">
                      <div className="flex flex-wrap gap-1">
                        {r.issues.length === 0 && <span className="text-emerald-700">بدون نکته</span>}
                        {r.issues.map((issue, i) => (
                          <span key={i} className={`rounded-full px-2 py-0.5 font-bold ${
                            issue.severity === 'HIGH' ? 'bg-rose-100 text-rose-900'
                              : issue.severity === 'WARN' ? 'bg-amber-100 text-amber-900'
                                : 'bg-muted'}`}>
                            {issue.label}{issue.detail ? ` (${issue.detail})` : ''}
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
