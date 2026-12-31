import { formatJalaliDateTime } from '@/lib/calendar';
import { EXAM_TYPE_LABELS, LOCKDOWN_LABELS, STATUS_LABELS } from '@/lib/online-exam-labels';
import {
  MONITOR_ABSENT_REASON_LABELS,
  MONITOR_EXAM_ISSUE_LABELS,
  MONITOR_ISSUE_LABELS,
  MONITOR_STATUS_LABELS,
  type MonitorIssueSeverity,
  type MonitorReport,
} from '@/lib/online-exam-monitor-report';

const examStatusClass = (s: string) =>
  s === 'PUBLISHED' ? 'bg-emerald-100 text-emerald-800'
    : s === 'PENDING_APPROVAL' ? 'bg-sky-100 text-sky-800'
      : s === 'RUNNING' ? 'bg-indigo-100 text-indigo-800'
        : s === 'CLOSED' ? 'bg-slate-200 text-slate-700'
          : s === 'ARCHIVED' ? 'bg-slate-200 text-slate-500'
            : 'bg-amber-100 text-amber-800';

const attemptStatusClass = (s: string) =>
  s === 'NOT_STARTED' ? 'bg-slate-100 text-slate-600'
    : s === 'IN_PROGRESS' || s === 'CREATED' ? 'bg-indigo-100 text-indigo-800'
      : s === 'SUBMITTED' || s === 'GRADING' ? 'bg-amber-100 text-amber-800'
        : s === 'GRADED' || s === 'PUBLISHED' ? 'bg-emerald-100 text-emerald-800'
          : s === 'VOIDED' ? 'bg-rose-100 text-rose-800'
            : 'bg-slate-100 text-slate-700';

const severityClass = (sev: MonitorIssueSeverity) =>
  sev === 'HIGH' ? 'border-rose-300 bg-rose-50 text-rose-800'
    : sev === 'MEDIUM' ? 'border-amber-300 bg-amber-50 text-amber-900'
      : 'border-slate-300 bg-slate-50 text-slate-700';

const fmtNum = (n: number | null | undefined) => (n == null ? '—' : String(n));

/**
 * نمای گزارش پایش — سرور-کامپوننتِ کاملاً فقط-خواندنی.
 * هیچ فرم/POST/دکمهٔ تغییری در این نما وجود ندارد؛ فقط نمایش دادهٔ اسکوپ‌شده.
 */
export default function MonitorReportView({ report }: { report: MonitorReport }) {
  const { exam, summary, rows, absentees, examIssues, issueCounts } = report;
  const ratePct = summary.attendanceRate == null ? '—' : `${Math.round(summary.attendanceRate * 100)}٪`;

  const cards: [string, string | number, string][] = [
    ['ثبت‌نامی (دامنه)', summary.enrolled, 'bg-white'],
    ['حاضر', summary.present, 'bg-emerald-50 border-emerald-200'],
    ['غایب', summary.absent, summary.absent > 0 ? 'bg-rose-50 border-rose-200' : 'bg-white'],
    ['نرخ حضور', ratePct, 'bg-sky-50 border-sky-200'],
    ['در حال اجرا', summary.inProgress, 'bg-indigo-50 border-indigo-200'],
    ['در انتظار تصحیح', summary.submitted, 'bg-amber-50 border-amber-200'],
    ['تصحیح‌شده / منتشرشده', `${summary.graded} / ${summary.published}`, 'bg-white'],
    ['ابطال‌شده', summary.voided, summary.voided > 0 ? 'bg-rose-50 border-rose-200' : 'bg-white'],
    ['بدون بارگذاری سؤال', summary.noQuestionsLoaded, summary.noQuestionsLoaded > 0 ? 'bg-rose-50 border-rose-200' : 'bg-white'],
    ['بدون پاسخ', summary.noAnswers, summary.noAnswers > 0 ? 'bg-amber-50 border-amber-200' : 'bg-white'],
    ['مغایرت سؤال/نمره', summary.scoreMismatch, summary.scoreMismatch > 0 ? 'bg-rose-50 border-rose-200' : 'bg-white'],
    ['مغایرت قفل', summary.lockMismatch, summary.lockMismatch > 0 ? 'bg-amber-50 border-amber-200' : 'bg-white'],
  ];

  return (
    <section className="space-y-4" dir="rtl">
      {/* ── سربرگ آزمون ── */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="text-2xs text-slate-500">گزارش پایش آزمون</div>
            <h2 className="text-base font-black text-slate-900">{exam.title}</h2>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-2xs text-slate-600">
              <span>درس: {exam.courseTitle}{exam.courseCode ? ` (${exam.courseCode})` : ''}</span>
              {exam.groupNumber != null && <span>گروه {exam.groupNumber}</span>}
              <span>ترم: {exam.termTitle}</span>
              <span>استاد: {exam.professorName ?? '—'}</span>
              <span>نوع: {EXAM_TYPE_LABELS[exam.examType ?? ''] ?? exam.examType ?? '—'}</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`rounded px-2 py-0.5 text-2xs font-bold ${examStatusClass(exam.status)}`}>
              وضعیت آزمون: {STATUS_LABELS[exam.status] ?? exam.status}
            </span>
            <span className="rounded bg-slate-100 px-2 py-0.5 text-2xs font-bold text-slate-700">
              قفل آزمون: {LOCKDOWN_LABELS[exam.lockdownLevel] ?? exam.lockdownLevel}
            </span>
            <span className={`rounded px-2 py-0.5 text-2xs font-bold ${exam.finished ? 'bg-slate-200 text-slate-700' : 'bg-sky-100 text-sky-800'}`}>
              {exam.finished ? 'آزمون پایان‌یافته' : 'آزمون باز / پایان‌نیافته'}
            </span>
            <span className={`rounded px-2 py-0.5 text-2xs font-bold ${exam.windowEnded ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-600'}`}>
              {exam.windowEnded ? 'پنجرهٔ زمانی تمام شده' : 'درون پنجرهٔ زمانی'}
            </span>
          </div>
        </div>

        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-2xs text-slate-500">
          <span>شروع: {exam.startAt ? formatJalaliDateTime(exam.startAt) : '—'}</span>
          <span>پایان: {exam.endAt ? formatJalaliDateTime(exam.endAt) : '—'}</span>
          <span>سؤال‌های آزمون: {exam.questionCount}{exam.poolRuleCount > 0 ? ` + ${exam.poolRuleCount} قاعدهٔ انتخاب تصادفی` : ''}</span>
          <span>تولید گزارش: {formatJalaliDateTime(report.generatedAt)}</span>
          <a href={`/api/admin/online-exams/${exam.id}/report`} target="_blank" rel="noreferrer"
            className="font-bold text-sky-700 hover:underline">
            خروجی JSON (فقط خواندنی)
          </a>
        </div>
      </div>

      {/* ── مغایرت‌های سطح آزمون ── */}
      {examIssues.length > 0 && (
        <div className="space-y-1.5">
          {examIssues.map(i => (
            <div key={i.code} className={`rounded-xl border px-3 py-2 text-xs font-bold ${severityClass(i.severity)}`}>
              {MONITOR_EXAM_ISSUE_LABELS[i.code] ?? i.code}
            </div>
          ))}
        </div>
      )}

      {/* ── کارت‌های آمار حضور/غیاب و مغایرت‌ها ── */}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
        {cards.map(([label, value, cls]) => (
          <div key={label} className={`rounded-xl border border-slate-200 p-3 ${cls}`}>
            <div className="text-2xs text-slate-500">{label}</div>
            <div className="text-lg font-black text-slate-900">{String(value)}</div>
          </div>
        ))}
      </div>

      {/* ── خلاصهٔ مغایرت‌ها ── */}
      {issueCounts.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <h3 className="mb-2 text-xs font-black text-slate-800">
            مغایرت‌های یافت‌شده ({report.totalIssueCount} مورد روی {summary.studentsWithIssues} دانشجو)
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {issueCounts.map(i => (
              <span key={i.code} className={`rounded-lg border px-2 py-1 text-2xs font-bold ${severityClass(i.severity)}`}>
                {MONITOR_ISSUE_LABELS[i.code] ?? i.code}
                <span className="mr-1 rounded bg-white/70 px-1">{i.count}</span>
              </span>
            ))}
          </div>
        </div>
      )}
      {issueCounts.length === 0 && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">
          هیچ مغایرت سؤال/نمره، بدون بارگذاری سؤال، بدون پاسخ یا مغایرت قفل/پایانی برای دانشجویان این دامنه یافت نشد.
        </div>
      )}

      {/* ── غایبین ── */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4">
        <h3 className="mb-1 text-xs font-black text-slate-800">غایبین ({absentees.length})</h3>
        <p className="mb-2 text-2xs text-slate-500">
          دانشجویان ثبت‌نامیِ دامنهٔ آزمون که تلاش غیرابطال ندارند (شروع‌نکرده یا تنها تلاششان ابطال شده است).
        </p>
        {absentees.length === 0 ? (
          <div className="rounded-lg bg-emerald-50 px-3 py-2 text-2xs text-emerald-800">غایبی وجود ندارد.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-2xs">
              <caption className="sr-only">غایبین آزمون</caption>
              <thead>
                <tr className="bg-slate-100 text-slate-600">
                  <th scope="col" className="p-2">دانشجو</th>
                  <th scope="col" className="p-2">کد دانشجویی</th>
                  <th scope="col" className="p-2">دلیل غیاب</th>
                  <th scope="col" className="p-2">توضیح ابطال</th>
                </tr>
              </thead>
              <tbody>
                {absentees.map(a => (
                  <tr key={a.studentId} className="border-b border-slate-100">
                    <th scope="row" className="p-2 font-bold text-slate-800">{a.studentName || '—'}</th>
                    <td className="p-2 text-slate-600">{a.studentCode}</td>
                    <td className="p-2">
                      <span className={`rounded px-1.5 py-0.5 font-bold ${a.reason === 'VOIDED' ? 'bg-rose-100 text-rose-800' : 'bg-slate-100 text-slate-700'}`}>
                        {MONITOR_ABSENT_REASON_LABELS[a.reason]}
                      </span>
                    </td>
                    <td className="p-2 text-slate-500">{a.voidReason ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ── ردیف دانشجویان ── */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4">
        <h3 className="mb-1 text-xs font-black text-slate-800">وضعیت دانشجویان ({rows.length})</h3>
        <p className="mb-2 text-2xs text-slate-500">
          آخرین تلاش هر دانشجو؛ قفل نظارتی از لحظهٔ شروع تلاش گزارش می‌شود و با سیاست فعلی آزمون سنجیده می‌شود.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-right text-2xs">
            <caption className="sr-only">وضعیت دانشجویان در آزمون</caption>
            <thead>
              <tr className="bg-slate-100 text-slate-600">
                <th scope="col" className="p-2">دانشجو</th>
                <th scope="col" className="p-2">کد</th>
                <th scope="col" className="p-2">وضعیت تلاش</th>
                <th scope="col" className="p-2">قفل نظارتی</th>
                <th scope="col" className="p-2">پاسخ / سؤال</th>
                <th scope="col" className="p-2">نمره</th>
                <th scope="col" className="p-2">شروع / ارسال</th>
                <th scope="col" className="p-2">مغایرت‌ها</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.studentId}
                  className={`border-b border-slate-100 align-top ${r.issues.length > 0 ? 'bg-amber-50/50' : !r.present ? 'bg-slate-50' : ''}`}>
                  <th scope="row" className="p-2 font-bold text-slate-800">
                    {r.studentName || '—'}
                    {r.attemptNo != null && r.attemptNo > 1 && <span className="mr-1 text-slate-400">(تلاش {r.attemptNo})</span>}
                  </th>
                  <td className="p-2 text-slate-600">{r.studentCode}</td>
                  <td className="p-2">
                    <span className={`rounded px-1.5 py-0.5 font-bold ${attemptStatusClass(r.status)}`}>
                      {MONITOR_STATUS_LABELS[r.status] ?? r.statusLabel ?? r.status}
                    </span>
                    {r.voidReason && <div className="mt-1 text-slate-500">{r.voidReason}</div>}
                  </td>
                  <td className="p-2">
                    {r.attemptId == null ? (
                      <span className="text-slate-400">—</span>
                    ) : (
                      <>
                        <span className="font-bold text-slate-700">{LOCKDOWN_LABELS[r.lockdownLevel] ?? r.lockdownLevel}</span>
                        {r.lockMismatch && (
                          <div className="mt-1">
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 font-bold text-amber-900"
                              title={`سیاست فعلی آزمون: ${LOCKDOWN_LABELS[r.examLockdownLevel] ?? r.examLockdownLevel}`}>
                              کمتر از سیاست آزمون
                            </span>
                          </div>
                        )}
                      </>
                    )}
                  </td>
                  <td className="p-2">
                    {r.attemptId == null ? (
                      <span className="text-slate-400">—</span>
                    ) : (
                      <span className={r.questionCount === 0 ? 'font-bold text-rose-700' : 'font-bold text-slate-700'}>
                        {r.answeredCount} / {r.questionCount}
                        {r.questionCount === 0 && <span className="mr-1">(بدون سؤال)</span>}
                      </span>
                    )}
                  </td>
                  <td className="p-2">
                    {r.score == null ? (
                      <span className="text-slate-400">—</span>
                    ) : (
                      <span className="font-bold text-slate-700">
                        {fmtNum(r.score)}{r.maxScore != null ? ` / ${fmtNum(r.maxScore)}` : ''}
                        {r.percentage != null && <span className="mr-1 text-slate-500">({fmtNum(r.percentage)}٪)</span>}
                      </span>
                    )}
                  </td>
                  <td className="p-2 text-slate-600">
                    {r.startedAt ? (
                      <div>شروع: {formatJalaliDateTime(r.startedAt)}</div>
                    ) : (
                      <div className="text-slate-400">شروع نشده</div>
                    )}
                    {r.submittedAt && <div>ارسال: {formatJalaliDateTime(r.submittedAt)}</div>}
                    {r.overdue && (
                      <div className="mt-1">
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 font-bold text-amber-900">مهلت گذشته و پایان ثبت نشده</span>
                      </div>
                    )}
                  </td>
                  <td className="p-2">
                    {r.issues.length === 0 ? (
                      <span className="text-slate-400">—</span>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {r.issues.map((i, idx) => (
                          <span key={`${i.code}-${idx}`} title={i.detail}
                            className={`rounded border px-1.5 py-0.5 font-bold ${severityClass(i.severity)}`}>
                            {MONITOR_ISSUE_LABELS[i.code] ?? i.code}
                          </span>
                        ))}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={8} className="p-6 text-center text-slate-400">
                    هیچ دانشجوی ثبت‌نامی‌ای در دامنهٔ دانشگاه این آزمون پیدا نشد.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
