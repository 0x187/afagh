import { openPrintStudio } from '@/lib/print-settings';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, IdCard, Printer, ScanLine, TriangleAlert } from 'lucide-react';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { faDigits, faRial } from '@/lib/fa';
import { getStudentExamCard, submitCourseEvaluation, type CourseEvaluationPayload } from '@/lib/student-api';

// ═══ Exam card and session entry — port of student/exam-card ═══

function faDate(value: string): string {
  if (!value || value === '—') return '—';
  return faDigits(value.replace(/-/g, '/'));
}

/** Today's date in Jalali (Intl fa-IR calendar in modern browsers). */
function todayFa(): string {
  try {
    return new Intl.DateTimeFormat('fa-IR', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  } catch {
    return '—';
  }
}

export function StudentExamCardPage() {
  const [printing, setPrinting] = useState(false);
  const { data, isLoading, isError } = useQuery({
    queryKey: ['student-exam-card'],
    queryFn: () => getStudentExamCard(),
    staleTime: 60_000,
  });

  function doPrint() {
    setPrinting(true);
    window.setTimeout(() => {
      openPrintStudio();
      setPrinting(false);
    }, 60);
  }

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-[60vh] w-full" />
      </div>
    );
  }
  if (isError || !data || !data.card) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-sm text-muted-foreground">
          {data?.examTicketBlocked ?? 'دریافت کارت آزمون ناموفق بود.'}
        </CardContent>
      </Card>
    );
  }

  const card = data.card;

  return (
    <div className="space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3 px-4 shadow-xs">
        <div className="flex items-center gap-2">
          <span className="flex size-9 items-center justify-center rounded-xl bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300">
            <IdCard className="size-4.5" aria-hidden />
          </span>
          <div>
            <h1 className="text-sm font-bold">کارت ورود به جلسهٔ آزمون — {card.termTitle}</h1>
            <p className="text-[11px] text-muted-foreground">
              همراه داشتن این برگهٔ چاپ‌شده و کارت ملی در جلسهٔ آزمون الزامی است.
            </p>
          </div>
        </div>
        <Button size="sm" onClick={doPrint} disabled={printing}>
          <Printer className="size-4" aria-hidden />
          چاپ برگهٔ A4
        </Button>
      </div>

      {data.noCourses ? (
        <p className="no-print rounded-xl border border-border bg-muted/50 px-3 py-2 text-[11px] text-muted-foreground">
          برای این نیمسال هیچ ثبت‌نامی برای شما ثبت نشده است؛ بنابراین برنامهٔ امتحان یا صندلی‌ای وجود ندارد.
        </p>
      ) : null}

      {!card.isFinancialCleared ? (
        <div className="no-print flex items-start gap-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-900 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-100">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            بدهی مالی شما {faRial(card.debtRials)} است. صدور کارت ورود به جلسه در گیت آزمون تا تسویهٔ کامل
            ممکن نیست.
          </p>
        </div>
      ) : null}

      {data.examTicketBlocked ? (
        <div className="no-print rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          {data.examTicketBlocked}
        </div>
      ) : null}

      {/* Card sheet */}
      <div className="print-area overflow-hidden rounded-xl border-2 border-slate-800 bg-white text-slate-900 shadow-xl">
        <div className="border-b-2 border-slate-800 bg-gradient-to-l from-slate-900 to-indigo-900 px-5 py-4 text-white">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-right">
              <p className="text-[11px] text-white/70">جمهوری اسلامی ایران — وزارت علوم، تحقیقات و فناوری</p>
              <h2 className="text-lg font-black">{data.university.title}</h2>
              <p className="text-[11px] text-white/80">کارت ورود به جلسهٔ امتحانات پایان نیمسال</p>
            </div>
            <div className="text-left text-[11px]">
              <p>نیمسال: <b>{card.termTitle}</b></p>
              <p>تاریخ چاپ: <b>{todayFa()}</b></p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 border-b border-slate-300 p-4">
          {data.ticketQr ? (
            <div
              className="size-28 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-white"
              dangerouslySetInnerHTML={{ __html: data.ticketQr.svg }}
            />
          ) : null}
          <div className="grid min-w-52 flex-1 grid-cols-1 gap-x-6 gap-y-1 text-[11px] sm:grid-cols-2">
            <p><span className="text-slate-500">نام و نام خانوادگی: </span><b>{card.fullName}</b></p>
            <p><span className="text-slate-500">شمارهٔ دانشجویی: </span><b className="font-mono" dir="ltr">{faDigits(card.studentCode)}</b></p>
            <p><span className="text-slate-500">کد ملی: </span><b className="font-mono" dir="ltr">{faDigits(card.nationalIdMasked)}</b></p>
            <p><span className="text-slate-500">رشته: </span><b>{card.majorName ?? '—'}</b></p>
            <p><span className="text-slate-500">سال ورود: </span><b>{faDigits(card.entryYear)}</b></p>
            <p>
              <span className="text-slate-500">وضعیت مالی: </span>
              {card.isFinancialCleared ? (
                <Badge className="border-transparent bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">تسویه ✓</Badge>
              ) : (
                <Badge className="border-transparent bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200">{faRial(card.debtRials)}</Badge>
              )}
            </p>
          </div>
          <div className="flex flex-col items-center gap-1 text-center text-[10px] text-slate-500">
            <ScanLine className="size-5" aria-hidden />
            <span>استعلام در گیت آزمون</span>
          </div>
        </div>

        <table className="w-full border-collapse text-right text-[11px]">
          <thead>
            <tr className="border-b border-slate-300 bg-slate-100 font-bold text-slate-800">
              <th className="w-8 border-l border-slate-300 p-2 text-center">#</th>
              <th className="border-l border-slate-300 p-2">نام درس</th>
              <th className="w-20 border-l border-slate-300 p-2 text-center">کد درس</th>
              <th className="w-16 border-l border-slate-300 p-2 text-center">واحد</th>
              <th className="w-28 border-l border-slate-300 p-2 text-center">تاریخ آزمون</th>
              <th className="w-32 border-l border-slate-300 p-2 text-center">ساعت</th>
              <th className="w-28 border-l border-slate-300 p-2 text-center">سالن</th>
              <th className="w-20 p-2 text-center">صندلی</th>
            </tr>
          </thead>
          <tbody>
            {card.courses.length === 0 ? (
              <tr>
                <td colSpan={8} className="p-6 text-center text-slate-400">درسی برای این نیمسال ثبت نشده است.</td>
              </tr>
            ) : (
              card.courses.map((c, idx) => (
                <tr key={c.enrollmentId} className="border-b border-slate-200 last:border-0">
                  <td className="border-l border-slate-200 p-2 text-center text-slate-500">{faDigits(idx + 1)}</td>
                  <td className="border-l border-slate-200 p-2 font-semibold">
                    {c.courseTitle}
                    <span className="mr-2 text-[10px] text-slate-400">استاد: {c.professorName}</span>
                  </td>
                  <td className="border-l border-slate-200 p-2 text-center font-mono" dir="ltr">{c.courseCode}</td>
                  <td className="border-l border-slate-200 p-2 text-center font-bold">{faDigits(c.units)}</td>
                  <td className="border-l border-slate-200 p-2 text-center">{faDate(c.examDate)}</td>
                  <td className="border-l border-slate-200 p-2 text-center font-mono" dir="ltr">{faDigits(c.examTime)}</td>
                  <td className="border-l border-slate-200 p-2 text-center">{c.examHall ?? '—'}</td>
                  <td className="p-2 text-center">
                    {c.seatNumber != null ? (
                      <b className="font-mono text-indigo-800">{faDigits(c.seatNumber)}</b>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>

        <div className="space-y-2 border-t border-slate-300 bg-slate-50 px-4 py-3 text-[10px] leading-relaxed text-slate-600">
          <p className="flex items-center gap-1.5 font-bold text-slate-800">
            <CalendarClock className="size-3.5" aria-hidden />
            نکات مهم جلسهٔ آزمون
          </p>
          <p>
            حضور ۳۰ دقیقه پیش از شروع آزمون در سالن الزامی است. همراه داشتن کارت ملی، کارت آزمون چاپ‌شده و
            خودکار مشکی. استفاده از هرگونه دستگاه الکترونیکی ممنوع و موجب لغو آزمون می‌شود.
          </p>
          <p className="text-slate-500">
            {data.evaluationWindow.message} {data.evaluationWindow.title ? `— ${data.evaluationWindow.title}` : ''}
          </p>
        </div>
      </div>

      <CourseEvaluationSection
        open={data.evaluationWindow.open}
        message={data.evaluationWindow.message}
        courses={card.courses}
      />

      <p className="no-print text-center text-[10px] text-muted-foreground">
        این برگه با QR امضاشده صادر شده است؛ تغییر یا تکثیر آن موجب بطلان کارت می‌شود.
      </p>
    </div>
  );
}

// ═══ Course evaluation (cluster B) ═══
// Port of the evaluation form in upstream student/exam-card: 8 dimensions
// (professor + classroom) scored 1..5 plus a free comment, submittable
// once per enrollment and only while the evaluation window is open.

const EVAL_DIMENSIONS: { key: keyof Omit<CourseEvaluationPayload, 'comment'>; label: string }[] = [
  { key: 'profMastery', label: 'تسلط علمی و تسلط بر محتوای درس' },
  { key: 'profTeachingSkill', label: 'مهارت تدریس و انتقال مطالب' },
  { key: 'profDiscipline', label: 'نظم و پایبندی به برنامهٔ کلاس' },
  { key: 'profRespect', label: 'احترام و رفتار مناسب با دانشجویان' },
  { key: 'roomProjector', label: 'کیفیت ویدئوپروژکتور و تجهیزات سمعی‌بصری' },
  { key: 'roomAirCondition', label: 'وضعیت تهویه و سیستم سرمایش/گرمایش' },
  { key: 'roomLighting', label: 'کیفیت روشنایی و دید کلاس' },
  { key: 'roomCleanliness', label: 'نظافت و وضعیت صندلی‌ها و کلاس' },
];
const EVAL_SCORE_LABELS = ['خیلی کم', 'کم', 'متوسط', 'زیاد', 'خیلی زیاد'];

function CourseEvaluationSection({ open, message, courses }: {
  open: boolean;
  message: string;
  courses: { enrollmentId: number; courseTitle: string; professorName: string; hasEvaluated: boolean }[];
}) {
  const qc = useQueryClient();
  const [enrollmentId, setEnrollmentId] = useState<number | null>(null);
  const [scores, setScores] = useState<Record<string, number>>(
    () => Object.fromEntries(EVAL_DIMENSIONS.map((d) => [d.key, 3])),
  );
  const [comment, setComment] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const pending = courses.filter((c) => !c.hasEvaluated);
  const selected = enrollmentId ?? pending[0]?.enrollmentId ?? null;

  const submitMut = useMutation({
    mutationFn: () => submitCourseEvaluation(selected!, {
      profMastery: scores.profMastery,
      profTeachingSkill: scores.profTeachingSkill,
      profDiscipline: scores.profDiscipline,
      profRespect: scores.profRespect,
      roomProjector: scores.roomProjector,
      roomAirCondition: scores.roomAirCondition,
      roomLighting: scores.roomLighting,
      roomCleanliness: scores.roomCleanliness,
      comment: comment.trim() || undefined,
    }),
    onSuccess: async () => {
      setMsg({ kind: 'ok', text: 'ارزشیابی شما ثبت شد. سپاسگزاریم.' });
      setComment('');
      setEnrollmentId(null);
      await qc.invalidateQueries({ queryKey: ['student-exam-card'] });
    },
    onError: (e: Error) => setMsg({ kind: 'err', text: e.message }),
  });

  return (
    <Card className="no-print">
      <CardContent className="space-y-3 pt-4">
        <h2 className="text-sm font-black">ارزشیابی درس و استاد</h2>
        <p className="text-[11px] text-muted-foreground">{message}</p>
        {msg ? (
          <p className={`rounded-lg border px-3 py-2 text-[11px] font-bold ${msg.kind === 'ok'
            ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
            : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200'}`}>
            {msg.text}
          </p>
        ) : null}
        {courses.length === 0 ? (
          <p className="text-[11px] text-muted-foreground">درسی برای ارزشیابی وجود ندارد.</p>
        ) : pending.length === 0 ? (
          <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
            ارزشیابی همهٔ درس‌های این نیمسال ثبت شده است.
          </p>
        ) : (
          <>
            <label className="block space-y-1 text-[11px]">
              <span className="font-bold">درس</span>
              <select
                value={selected ?? ''}
                onChange={(e) => setEnrollmentId(Number(e.target.value))}
                disabled={!open}
                className="h-9 w-full max-w-md rounded-lg border border-input bg-card px-2 text-xs"
              >
                {pending.map((c) => (
                  <option key={c.enrollmentId} value={c.enrollmentId}>
                    {c.courseTitle} — {c.professorName}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid gap-2 sm:grid-cols-2">
              {EVAL_DIMENSIONS.map((d) => (
                <div key={d.key} className="rounded-xl border border-border p-2">
                  <p className="text-[11px] font-bold">{d.label}</p>
                  <div className="mt-1.5 flex flex-wrap gap-1" role="radiogroup" aria-label={d.label}>
                    {EVAL_SCORE_LABELS.map((label, i) => {
                      const value = i + 1;
                      const active = scores[d.key] === value;
                      return (
                        <button
                          key={value}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          disabled={!open}
                          onClick={() => setScores({ ...scores, [d.key]: value })}
                          className={`rounded-lg border px-2 py-1 text-[10px] font-bold ${active
                            ? 'border-indigo-700 bg-indigo-700 text-white'
                            : 'border-border bg-card text-muted-foreground'}`}
                        >
                          {faDigits(value)} {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            <label className="block space-y-1 text-[11px]">
              <span className="font-bold">نظر آزاد (اختیاری)</span>
              <textarea
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                disabled={!open}
                rows={3}
                maxLength={2000}
                className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-xs"
                placeholder="نظر شما دربارهٔ استاد و کلاس…"
              />
            </label>
            <Button size="sm" disabled={!open || selected == null || submitMut.isPending} onClick={() => submitMut.mutate()}>
              {submitMut.isPending ? 'در حال ثبت…' : 'ثبت ارزشیابی'}
            </Button>
            {!open ? (
              <p className="text-[11px] text-amber-700 dark:text-amber-400">
                پنجرهٔ ارزشیابی بسته است و ثبت پاسخ ممکن نیست.
              </p>
            ) : null}
          </>
        )}
        {courses.some((c) => c.hasEvaluated) ? (
          <p className="text-[11px] text-muted-foreground">
            ثبت‌شده: {courses.filter((c) => c.hasEvaluated).map((c) => c.courseTitle).join('، ')}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
