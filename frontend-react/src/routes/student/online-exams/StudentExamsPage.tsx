import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import PanelHero from '@/components/PanelHero';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { faDigits } from '@/lib/fa';
import {
  EXAM_STATUS_FA, EXAM_TYPE_FA, LOCKDOWN_FA, createReviewRequest, faDateTime,
  studentExams, type StudentExamRow,
} from '@/lib/online-exam-api';

// ═══ آزمون‌های آنلاین دانشجو — port of student/online-exams ═══

export function StudentOnlineExamsPage() {
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [appealFor, setAppealFor] = useState<StudentExamRow | null>(null);
  const [reason, setReason] = useState('');

  const q = useQuery({ queryKey: ['student-online-exams'], queryFn: studentExams });
  const exams = q.data?.exams ?? [];
  const [now] = useState(() => Date.now());

  const submitAppeal = async (kind: string) => {
    if (!appealFor?.gradedAttemptId) return;
    setMsg(null);
    setBusy(true);
    try {
      await createReviewRequest({ kind, attemptId: appealFor.gradedAttemptId, reason });
      setMsg(kind === 'OBJECTION' ? 'اعتراض شما ثبت شد ✅' : 'درخواست بازبینی رسمی ثبت شد ✅');
      setAppealFor(null);
      setReason('');
      void qc.invalidateQueries({ queryKey: ['student-online-exams'] });
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const active = exams.filter((e) => e.status === 'PUBLISHED' || e.status === 'ACTIVE' || e.status === 'IN_PROGRESS').length;
  const done = exams.filter((e) => e.status === 'SUBMITTED' || e.status === 'GRADED' || e.status === 'COMPLETED').length;
  const fa = (n: number) => n.toLocaleString('fa-IR');
  return (
    <div className="space-y-4">
      <PanelHero
        tone="emerald"
        icon="🧪"
        eyebrow="کارتابل دانشجو"
        title="آزمون‌های آنلاین"
        subtitle="آزمون‌های درس‌هایی که ثبت‌نام کرده‌اید — با زمان‌سنج سرور و ذخیرهٔ خودکار"
        stats={[
          { label: 'همه آزمون‌ها', value: fa(exams.length), tone: 'text-slate-900 dark:text-slate-100' },
          { label: 'فعال/در دسترس', value: fa(active), tone: 'text-emerald-700 dark:text-emerald-300' },
          { label: 'پاسخ‌داده/پایان‌یافته', value: fa(done), tone: 'text-indigo-700 dark:text-indigo-300' },
        ]}
      />

      {msg && <p className="rounded-md bg-amber-50 p-3 text-sm font-bold text-amber-900">{msg}</p>}

      {q.isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : exams.length === 0 ? (
        <p className="rounded-md bg-muted p-4 text-sm">آزمون آنلاینی برای شما ثبت نشده است.</p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {exams.map((e) => {
            const start = e.startAt ? new Date(e.startAt).getTime() : null;
            const end = e.endAt ? new Date(e.endAt).getTime() : null;
            const inWindow = (start == null || now >= start) && (end == null || now <= end);
            const canEnter = e.status !== 'CLOSED' && inWindow &&
              (e.activeAttemptId != null || e.attemptsUsed < e.attemptsAllowed);
            return (
              <Card key={e.examId}>
                <CardContent className="space-y-2 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-black">{e.title}</span>
                    <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-black text-indigo-900">
                      {EXAM_STATUS_FA[e.status] ?? e.status}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {e.course} · {EXAM_TYPE_FA[e.examType] ?? e.examType} · {LOCKDOWN_FA[e.lockdownLevel] ?? e.lockdownLevel}
                    {e.webcamRequired ? ' · وب‌کم اجباری' : ''}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {faDateTime(e.startAt)} تا {faDateTime(e.endAt)} · {faDigits(e.durationMinutes)} دقیقه
                    {' · '}تلاش {faDigits(e.attemptsUsed)} از {faDigits(e.attemptsAllowed)}
                  </p>
                  {/* اعتراض فقط پس از تصحیح کامل استاد؛ نمایش عدد نمره تابع
                      resultPolicy است و به انتشار نتیجه موکول نمی‌شود. */}
                  {e.lastAttemptId != null && !e.activeAttemptId && (
                    <p className="text-sm font-bold">
                      {e.resultVisible && e.lastScore != null
                        ? <>نمرهٔ ثبت‌شده: {faDigits(e.lastScore)} ({faDigits(e.lastPercentage ?? 0)}٪)</>
                        : e.gradedAttemptId != null
                          ? 'تصحیح شد — در انتظار انتشار نتیجه'
                          : 'ارسال‌شده — در انتظار تصحیح استاد'}
                      {e.gradesFinalized ? ' · نمرات نهایی شده‌اند' : ''}
                    </p>
                  )}
                  {e.appealStatus && (
                    <p className="text-xs font-bold text-amber-800">
                      {e.appealKind === 'REVIEW' ? 'بازبینی رسمی' : 'اعتراض'}: {e.appealStatus}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2 pt-1">
                    {e.activeAttemptId ? (
                      <Button size="sm" asChild>
                        <Link to={`/student/online-exams/attempt/${e.activeAttemptId}`}>ادامهٔ آزمون</Link>
                      </Button>
                    ) : canEnter ? (
                      <Button size="sm" asChild>
                        <Link to={`/student/online-exams/${e.examId}/check`}>ورود به آزمون</Link>
                      </Button>
                    ) : (
                      <span className="text-xs font-bold text-muted-foreground">
                        {e.status === 'CLOSED' ? 'آزمون بسته شده است'
                          : start != null && now < start ? 'هنوز شروع نشده است'
                            : end != null && now > end ? 'پنجرهٔ آزمون تمام شده است'
                              : 'تلاش‌های مجاز تمام شده است'}
                      </span>
                    )}
                    {e.gradedAttemptId && !e.appealStatus && (
                      <Button variant="outline" size="sm" disabled={busy}
                        onClick={() => { setAppealFor(e); setReason(''); }}>
                        {e.gradesFinalized ? 'درخواست بازبینی برگه' : 'اعتراض به نمره'}
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {appealFor && (
        <Card>
          <CardContent className="space-y-2 p-4">
            <h2 className="text-sm font-black">
              {appealFor.gradesFinalized ? 'درخواست بازبینی رسمی برگه' : 'اعتراض به نمره'} — {appealFor.title}
            </h2>
            <p className="text-xs text-muted-foreground">
              {appealFor.gradesFinalized
                ? 'درخواست نزد مدیر گروه می‌رود و مصحح دوم برگه را بازتصحیح می‌کند؛ در صورت اختلاف، شورا تصمیم می‌گیرد.'
                : 'اعتراض مستقیم نزد استاد درس می‌رود.'}
            </p>
            <textarea className="min-h-24 w-full rounded-md border border-input bg-background p-2 text-sm"
              placeholder="دلیل درخواست (حداقل ۱۰ نویسه)" value={reason}
              onChange={(e) => setReason(e.target.value)} />
            <div className="flex gap-2">
              <Button disabled={busy}
                onClick={() => void submitAppeal(appealFor.gradesFinalized ? 'REVIEW' : 'OBJECTION')}>
                ثبت درخواست
              </Button>
              <Button variant="outline" onClick={() => setAppealFor(null)}>انصراف</Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
