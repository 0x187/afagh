import { useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router-dom';

import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { faDigits } from '@/lib/fa';
import {
  ATTEMPT_STATUS_FA, EXAM_STATUS_FA, examReport, faDateTime, monitorReports,
} from '@/lib/online-exam-api';

// ═══ گزارش نظارت — port of admin/online-exams/reports + [id]/report ═══

const parseFilterId = (v: string | null): number | null => {
  const n = Number(v);
  return v != null && v !== '' && Number.isFinite(n) && n > 0 ? Math.trunc(n) : null;
};

export function OnlineExamReportsPage() {
  // Term/course/professor filters in the URL, like the Next GET form.
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = {
    termId: parseFilterId(searchParams.get('termId')),
    courseId: parseFilterId(searchParams.get('courseId')),
    professorId: parseFilterId(searchParams.get('professorId')),
  };
  const q = useQuery({
    queryKey: ['oe-reports', filters.termId, filters.courseId, filters.professorId],
    queryFn: () => monitorReports(filters),
  });
  const rows = q.data?.rows ?? [];
  const options = q.data?.filterOptions;
  const setFilter = (name: string, value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(name, value); else next.delete(name);
    setSearchParams(next);
  };
  const selectCls = 'mt-1 w-full rounded-lg border border-border bg-background px-2 py-1.5 text-xs';
  return (
    <div className="space-y-4">
      <Card className="border-0 bg-gradient-to-l from-slate-800 to-slate-900 text-white">
        <CardContent className="p-5">
          <h1 className="text-base font-black">📑 گزارش نظارت آزمون‌های آنلاین</h1>
          <p className="mt-1 text-xs opacity-80">حضور، غیبت و گزارش‌های تخلف هر آزمون</p>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="grid grid-cols-1 items-end gap-3 p-4 md:grid-cols-4">
          <div className="text-xs text-muted-foreground md:col-span-4">
            دامنهٔ دانشگاه: <span className="font-bold text-foreground">{q.data?.university.title ?? '—'}</span>
            <span className="mr-2">— فقط آزمون‌ها و دادهٔ همین دانشگاه نمایش داده می‌شود.</span>
          </div>
          <label className="block text-xs font-bold">
            ترم
            <select aria-label="ترم" className={selectCls} value={filters.termId ?? ''}
              onChange={(e) => setFilter('termId', e.target.value)}>
              <option value="">همهٔ ترم‌ها</option>
              {(options?.terms ?? []).map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
            </select>
          </label>
          <label className="block text-xs font-bold">
            درس
            <select aria-label="درس" className={selectCls} value={filters.courseId ?? ''}
              onChange={(e) => setFilter('courseId', e.target.value)}>
              <option value="">همهٔ درس‌ها</option>
              {(options?.courses ?? []).map((c) => (
                <option key={c.id} value={c.id}>{c.title}{c.code ? ` (${c.code})` : ''}</option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-bold">
            استاد
            <select aria-label="استاد" className={selectCls} value={filters.professorId ?? ''}
              onChange={(e) => setFilter('professorId', e.target.value)}>
              <option value="">همهٔ استادها</option>
              {(options?.professors ?? []).map((pr) => <option key={pr.id} value={pr.id}>{pr.name}</option>)}
            </select>
          </label>
          <button type="button" className="rounded-lg border border-border px-4 py-2 text-xs font-bold hover:bg-muted"
            onClick={() => setSearchParams(new URLSearchParams())}>
            پاک‌کردن فیلترها
          </button>
        </CardContent>
      </Card>
      {q.isError ? (
        <p className="rounded-md bg-rose-50 p-4 text-sm font-bold text-rose-800">{(q.error as Error)?.message ?? 'خواندن گزارش ناموفق بود.'}</p>
      ) : q.isLoading ? (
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
                  <td className="p-2 font-bold">{r.title}<div className="text-[11px] font-normal text-muted-foreground">{r.termTitle}{r.professorName ? ` · ${r.professorName}` : '' } · گروه {faDigits(r.groupNumber)}</div></td>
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
              {rep.exam.course}{rep.exam.courseCode ? ` (${rep.exam.courseCode})` : ''}
              {rep.exam.groupNumber != null ? ` · گروه ${faDigits(rep.exam.groupNumber)}` : ''}
              {rep.exam.termTitle ? ` · ${rep.exam.termTitle}` : ''}
              {rep.exam.professorName ? ` · استاد: ${rep.exam.professorName}` : ''}
              {' · '}{EXAM_STATUS_FA[rep.exam.status] ?? rep.exam.status}
              {rep.exam.lockdownLevel ? ` · قفل: ${rep.exam.lockdownLevel}` : ''}
              {rep.exam.questionCount != null ? ` · سؤال‌های آزمون: ${faDigits(rep.exam.questionCount)}${rep.exam.poolRuleCount ? ` + ${faDigits(rep.exam.poolRuleCount)} قاعدهٔ استخر` : ''}` : ''}
              {' · '}{faDateTime(rep.exam.startAt)} تا {faDateTime(rep.exam.endAt)}
              {rep.generatedAt ? ` · تولید گزارش: ${faDateTime(rep.generatedAt)}` : ''}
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
          {/* ── Reference monitor-report sections (MonitorReportView) ── */}
          {rep.monitorSummary && (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {([
                ['حاضر', rep.monitorSummary.present],
                ['شروع نکرده', rep.monitorSummary.notStarted],
                ['نرخ حضور', rep.monitorSummary.attendanceRate == null ? '—' : `${faDigits(Math.round(rep.monitorSummary.attendanceRate * 100))}٪`],
                ['در حال اجرا', rep.monitorSummary.inProgress],
                ['در انتظار تصحیح', rep.monitorSummary.submitted],
                ['تصحیح‌شده / منتشرشده', `${faDigits(rep.monitorSummary.graded)} / ${faDigits(rep.monitorSummary.published)}`],
                ['بدون بارگذاری سؤال', rep.monitorSummary.noQuestionsLoaded],
                ['بدون پاسخ', rep.monitorSummary.noAnswers],
                ['مغایرت سؤال/نمره', rep.monitorSummary.scoreMismatch],
                ['مغایرت قفل', rep.monitorSummary.lockMismatch],
                ['تلاش سررسیدگذشته', rep.monitorSummary.overdueInProgress],
                ['دانشجوی دارای مغایرت', rep.monitorSummary.studentsWithIssues],
              ] as [string, number | string][]).map(([label, value]) => (
                <Card key={label}>
                  <CardContent className="p-3 text-center">
                    <p className="text-lg font-black">{typeof value === 'number' ? faDigits(value) : value}</p>
                    <p className="text-xs text-muted-foreground">{label}</p>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          {(rep.examIssues ?? []).length > 0 && (
            <div className="space-y-1.5" role="alert">
              {(rep.examIssues ?? []).map(i => (
                <div key={i.code} className={`rounded-xl border px-3 py-2 text-xs font-bold ${
                  i.severity === 'HIGH' ? 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200'
                    : 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200'}`}>
                  {i.label}
                </div>
              ))}
            </div>
          )}

          {(rep.issueCounts ?? []).length > 0 && (
            <Card>
              <CardContent className="p-3">
                <h2 className="text-sm font-extrabold">شمارش مغایرت‌ها ({faDigits(rep.totalIssueCount ?? 0)})</h2>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {(rep.issueCounts ?? []).map(i => (
                    <span key={i.code} className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${
                      i.severity === 'HIGH' ? 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200'
                        : i.severity === 'MEDIUM' ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200'
                          : 'border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200'}`}>
                      {i.label}: {faDigits(i.count)}
                    </span>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {(rep.absentees ?? []).length > 0 && (
            <Card>
              <CardContent className="p-3">
                <h2 className="text-sm font-extrabold">غایبین ({faDigits((rep.absentees ?? []).length)})</h2>
                <ul className="mt-2 space-y-1 text-xs">
                  {(rep.absentees ?? []).map(a => (
                    <li key={a.studentId} className="flex flex-wrap items-center gap-x-2 border-b border-border/50 pb-1 last:border-0">
                      <b>{a.studentName}</b>
                      <span className="font-mono text-muted-foreground" dir="ltr">{faDigits(a.studentCode)}</span>
                      <span className="rounded-full bg-rose-100 px-2 py-0.5 font-bold text-rose-800 dark:bg-rose-950 dark:text-rose-200">{a.reasonLabel}</span>
                      {a.voidReason && <span className="text-muted-foreground">دلیل ابطال: {a.voidReason}</span>}
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          <div className="overflow-auto rounded-md border">
            <table className="w-full text-xs">
              <caption className="sr-only">گزارش پایش آزمون — ردیف هر دانشجو</caption>
              <thead className="bg-muted">
                <tr>
                  <th scope="col" className="p-2 text-right">دانشجو</th><th scope="col" className="p-2">وضعیت</th>
                  <th scope="col" className="p-2">یکپارچگی</th><th scope="col" className="p-2">نمره</th>
                  <th scope="col" className="p-2">سؤال/پاسخ</th><th scope="col" className="p-2">قفل</th>
                  <th scope="col" className="p-2">ثبت</th><th scope="col" className="p-2 text-right">نکته‌های نظارتی و مغایرت‌ها</th>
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
                      {r.score != null ? `${faDigits(r.score)}${r.maxScore != null ? ` / ${faDigits(r.maxScore)}` : ''} (${faDigits(r.percentage ?? 0)}٪)` : '—'}
                      {r.passed != null && <div className={r.passed ? 'text-emerald-700' : 'text-rose-700'}>{r.passed ? 'قبول' : 'مردود'}</div>}
                    </td>
                    <td className="p-2 text-center">{faDigits(r.answeredCount ?? 0)} / {faDigits(r.questionCount ?? 0)}</td>
                    <td className={`p-2 text-center font-bold ${r.lockMismatch ? 'text-rose-700' : ''}`} dir="ltr">
                      {r.lockdownLevel ?? '—'}{r.lockMismatch ? ' ⚠' : ''}
                    </td>
                    <td className="p-2 text-center">
                      {faDateTime(r.submittedAt)}
                      {r.submitReason && <div className="text-muted-foreground">{r.submitReason}</div>}
                    </td>
                    <td className="p-2">
                      <div className="flex flex-wrap gap-1">
                        {r.issues.length === 0 && (r.monitorIssues ?? []).length === 0 && <span className="text-emerald-700">بدون نکته</span>}
                        {(r.monitorIssues ?? []).map((issue, i) => (
                          <span key={`m${i}`} className={`rounded-full border px-2 py-0.5 font-bold ${
                            issue.severity === 'HIGH' ? 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200'
                              : issue.severity === 'MEDIUM' ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200'
                                : 'border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200'}`}>
                            {issue.label}{issue.detail ? ` (${issue.detail})` : ''}
                          </span>
                        ))}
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
