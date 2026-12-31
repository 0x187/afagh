import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { faDigits } from '@/lib/fa';
import {
  ATTEMPT_STATUS_FA, OBJECTION_STATUS_FA, QUESTION_TYPE_FA, examAnalysis,
  faDateTime, gradingAttempt, gradingQueue, manualGrade, publishResults, applyGradeSyncs,
} from '@/lib/online-exam-api';

// ═══ تصحیح آزمون — port of admin/online-exams/[id]/grading (+ analysis) ═══

export function OnlineExamGradingPage() {
  const { id } = useParams();
  const examId = Number(id);
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [openAttempt, setOpenAttempt] = useState<number | null>(null);
  const [scores, setScores] = useState<Record<number, string>>({});
  const [notes, setNotes] = useState<Record<number, string>>({});

  const queueQ = useQuery({ queryKey: ['oe-grading', examId], queryFn: () => gradingQueue(examId) });
  const analysisQ = useQuery({ queryKey: ['oe-analysis', examId], queryFn: () => examAnalysis(examId) });
  const attemptQ = useQuery({
    queryKey: ['oe-grading-attempt', examId, openAttempt],
    queryFn: () => gradingAttempt(examId, openAttempt as number),
    enabled: openAttempt != null,
  });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['oe-grading', examId] });
    void qc.invalidateQueries({ queryKey: ['oe-grading-attempt', examId] });
    void qc.invalidateQueries({ queryKey: ['oe-analysis', examId] });
  };

  const doGrade = async (attemptQuestionId: number) => {
    if (openAttempt == null) return;
    setMsg(null);
    setBusy(true);
    try {
      await manualGrade(examId, openAttempt, attemptQuestionId,
        Number(scores[attemptQuestionId]), notes[attemptQuestionId] || undefined);
      setMsg('نمره ثبت شد ✅');
      refresh();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const doPublish = async () => {
    setMsg(null);
    setBusy(true);
    try {
      const r = await publishResults(examId);
      setMsg(`نتایج منتشر شد: ${faDigits(r.published)} تلاش، ${faDigits(r.notifications)} اعلان.`);
      refresh();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const exam = queueQ.data?.exam;
  const rows = queueQ.data?.rows ?? [];
  const analysis = analysisQ.data;

  return (
    <div className="space-y-4">
      <Card className="border-0 bg-gradient-to-l from-violet-900 to-slate-900 text-white">
        <CardContent className="p-5">
          <h1 className="text-base font-black">✍️ تصحیح آزمون{exam ? ` — ${exam.title}` : ''}</h1>
          <div className="mt-3 flex flex-wrap gap-2 text-xs font-bold">
            <Link className="rounded-full bg-white/15 px-3 py-1" to={`/admin/online-exams/${examId}`}>تنظیمات آزمون</Link>
            <Link className="rounded-full bg-white/15 px-3 py-1" to={`/admin/online-exams/${examId}/monitor`}>نظارت زنده</Link>
            <a className="rounded-full bg-white/15 px-3 py-1" href={`/api/v2/admin/online-exams/${examId}/results-csv`} download>
              خروجی CSV نتایج
            </a>
          </div>
        </CardContent>
      </Card>

      {msg && <p className="rounded-md bg-amber-50 p-3 text-sm font-bold text-amber-900">{msg}</p>}

      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void doPublish()}>انتشار نتایج تصحیح‌شده</Button>
        <Button variant="outline" disabled={busy} onClick={() => void (async () => { setBusy(true); try { const r = await applyGradeSyncs(examId); setMsg(`اعمال در کارنامه: ${faDigits(r.applied)} از ${faDigits(r.total)} (${faDigits(r.failed)} ناموفق)`); } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); } })()}>اعمال نمره‌ها در کارنامه</Button>
      </div>

      {analysis && analysis.summary.attempts > 0 && (
        <Card>
          <CardContent className="space-y-3 p-4">
            <h2 className="text-sm font-black">تحلیل نتایج</h2>
            <p className="text-xs">
              تلاش‌ها: {faDigits(analysis.summary.attempts)} · میانگین: {faDigits(analysis.summary.mean ?? 0)}٪
              {' · '}میانه: {faDigits(analysis.summary.median ?? 0)}٪ · کمینه: {faDigits(analysis.summary.min ?? 0)}٪
              {' · '}بیشینه: {faDigits(analysis.summary.max ?? 0)}٪ · انحراف معیار: {faDigits(analysis.summary.stdDev ?? 0)}
              {analysis.summary.passRate != null && <> · نرخ قبولی: {faDigits(analysis.summary.passRate)}٪</>}
            </p>
            <div className="flex flex-wrap gap-2 text-xs">
              {analysis.distribution.map((d) => (
                <span key={d.bucket} className="rounded-full bg-muted px-2 py-1 font-bold">
                  {faDigits(d.bucket)}٪: {faDigits(d.count)}
                </span>
              ))}
              {analysis.levelDistribution.map((d) => (
                <span key={d.label} className="rounded-full bg-violet-100 px-2 py-1 font-bold text-violet-900">
                  {d.label}: {faDigits(d.count)}
                </span>
              ))}
            </div>
            {analysis.items.length > 0 && (
              <div className="overflow-auto">
                <table className="w-full text-xs">
                  <thead className="bg-muted">
                    <tr>
                      <th className="p-2 text-right">سؤال</th><th className="p-2">نوع</th>
                      <th className="p-2">میانگین٪</th><th className="p-2">نمرهٔ کامل</th>
                      <th className="p-2">صفر</th><th className="p-2">تمیز</th><th className="p-2">گزینهٔ انحرافی</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analysis.items.map((it) => (
                      <tr key={it.questionId} className="border-t">
                        <td className="max-w-xs truncate p-2">{it.stem}</td>
                        <td className="p-2 text-center">{QUESTION_TYPE_FA[it.type] ?? it.type}</td>
                        <td className="p-2 text-center">{it.mean != null ? faDigits(it.mean) : '—'}</td>
                        <td className="p-2 text-center">{faDigits(it.fullCredit)}</td>
                        <td className="p-2 text-center">{faDigits(it.zero)}</td>
                        <td className="p-2 text-center">{it.discrimination != null ? faDigits(it.discrimination) : '—'}</td>
                        <td className="p-2 text-center">{it.topDistractor ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {queueQ.isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : rows.length === 0 ? (
        <p className="rounded-md bg-muted p-4 text-sm">تلاش ثبت‌شده‌ای برای تصحیح نیست.</p>
      ) : (
        <div className="space-y-2">
          {rows.map((r) => (
            <Card key={r.attemptId}>
              <CardContent className="space-y-2 p-3">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-black">{r.studentName}</span>
                  <span className="text-xs text-muted-foreground">{faDigits(r.studentCode)} · تلاش {faDigits(r.attemptNo)}</span>
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-black">
                    {ATTEMPT_STATUS_FA[r.status] ?? r.status}
                  </span>
                  {r.pendingManual > 0 && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-black text-amber-900">
                      {faDigits(r.pendingManual)} سؤال منتظر تصحیح دستی
                    </span>
                  )}
                  {r.objectionStatus && (
                    <span title={r.objectionReason ?? undefined}
                      className={`rounded-full px-2 py-0.5 text-[10px] font-black ${
                        r.objectionStatus === 'OBJECTION_PENDING'
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'}`}>
                      {r.objectionStatus === 'OBJECTION_PENDING'
                        ? 'اعتراض باز'
                        : (OBJECTION_STATUS_FA[r.objectionStatus] ?? r.objectionStatus)}
                    </span>
                  )}
                  <span className="text-xs">
                    {r.score != null ? `${faDigits(r.score)} از ${faDigits(r.maxScore ?? 0)} (${faDigits(r.percentage ?? 0)}٪)` : 'بدون نمره'}
                    {r.level ? ` · سطح ${r.level.label}` : ''}
                    {r.passed != null ? (r.passed ? ' · قبول' : ' · مردود') : ''}
                    {' · '}یکپارچگی {faDigits(r.integrity)}
                  </span>
                  <Button variant="outline" size="sm" className="mr-auto"
                    onClick={() => setOpenAttempt(openAttempt === r.attemptId ? null : r.attemptId)}>
                    {openAttempt === r.attemptId ? 'بستن'
                      : r.pendingManual > 0 ? 'تصحیح'
                        : r.objectionStatus ? 'تصحیح مجدد' : 'مشاهده و تصحیح'}
                  </Button>
                </div>
                {openAttempt === r.attemptId && (
                  attemptQ.isLoading ? (
                    <Skeleton className="h-24 w-full" />
                  ) : attemptQ.error ? (
                    <p className="text-sm font-bold text-rose-700">{(attemptQ.error as Error).message}</p>
                  ) : (
                    <div className="space-y-2">
                      {attemptQ.data?.objection && (
                        <div className="space-y-1.5 rounded-2xl border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/40">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="rounded bg-amber-200 px-1.5 py-0.5 font-black text-amber-900">⚖️ اعتراض به نمره</span>
                            <span className="font-bold text-amber-900 dark:text-amber-200">
                              {OBJECTION_STATUS_FA[attemptQ.data.objection.status] ?? attemptQ.data.objection.status}
                            </span>
                            <span className="text-[11px] text-amber-800 dark:text-amber-300">
                              ثبت: {faDateTime(attemptQ.data.objection.createdAt)} · پرونده #{faDigits(attemptQ.data.objection.id)}
                            </span>
                          </div>
                          <p className="whitespace-pre-wrap rounded-lg bg-white/70 p-2 text-xs leading-5 text-slate-800 dark:bg-slate-900/60 dark:text-slate-100">
                            {attemptQ.data.objection.reasonText}
                          </p>
                          {attemptQ.data.objection.professorReply && (
                            <p className="rounded-lg bg-emerald-50 p-2 text-[11px] text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200">
                              پاسخ ثبت‌شدهٔ شما: {attemptQ.data.objection.professorReply}
                            </p>
                          )}
                          <p className="text-[11px] text-amber-900 dark:text-amber-200">
                            نمرهٔ سؤال‌ها را در همین صفحه می‌توانید اصلاح و «ثبت نمره» کنید. برای ثبت پاسخ رسمی اعتراض به{' '}
                            <Link className="font-bold underline" to="/admin/exam-reviews">اعتراض و بازبینی</Link>{' '}
                            بروید.
                          </p>
                        </div>
                      )}
                      {(attemptQ.data?.questions ?? []).map((qq) => (
                        <div key={qq.id} className="rounded-md border p-3 text-sm">
                          <p className="font-bold">
                            {faDigits(qq.order + 1)}. [{QUESTION_TYPE_FA[qq.type] ?? qq.type}] {qq.stem}
                            <span className="mr-2 text-xs text-muted-foreground">بارم {faDigits(qq.score)}</span>
                          </p>
                          <p className="mt-1 whitespace-pre-wrap rounded-md bg-muted p-2 text-xs">
                            {qq.studentText || '— بدون پاسخ —'}
                          </p>
                          {qq.files.map((f) => (
                            <p key={f.id} className="mt-1 text-xs">
                              📎 {f.url
                                ? <a className="font-bold text-indigo-700 hover:underline" href={f.url} target="_blank" rel="noreferrer">{f.name || 'فایل پاسخ'}</a>
                                : (f.name || f.id)}
                            </p>
                          ))}
                          {qq.correctLabels.length > 0 && (
                            <p className="mt-1 text-xs text-muted-foreground">
                              پاسخ درست: {qq.correctLabels.join('، ')}
                              {qq.selected.length > 0 && <> · انتخاب دانشجو: {qq.selected.join('، ')}</>}
                            </p>
                          )}
                          {qq.explanation && <p className="mt-1 text-xs text-muted-foreground">توضیح: {qq.explanation}</p>}
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <span className="text-xs font-bold">
                              {qq.finalScore != null ? `نمرهٔ فعلی (از ${faDigits(qq.score)}): ${faDigits(qq.finalScore)}` : `نمره (از ${faDigits(qq.score)}): ثبت‌نشده`}
                              {qq.autoScore != null && qq.finalScore !== qq.autoScore ? ` (خودکار: ${faDigits(qq.autoScore)})` : ''}
                            </span>
                            <Input className="w-24" inputMode="decimal" placeholder="نمره"
                              value={scores[qq.id] ?? (qq.finalScore != null ? String(qq.finalScore) : '')}
                              onChange={(e) => setScores({ ...scores, [qq.id]: e.target.value })} />
                            <Input className="w-56" placeholder="یادداشت مصحح"
                              value={notes[qq.id] ?? qq.graderNote ?? ''}
                              onChange={(e) => setNotes({ ...notes, [qq.id]: e.target.value })} />
                            <Button size="sm" disabled={busy} onClick={() => void doGrade(qq.id)}>ثبت نمره</Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
