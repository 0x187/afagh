import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError } from '@/lib/api';
import { faDigits } from '@/lib/fa';
import {
  ATTEMPT_STATUS_FA, QUESTION_TYPE_FA, attemptState, heartbeat, logEvents,
  saveAnswer, submitAttempt, uploadAnswerFile, uploadWebcamShot, webcamConsent,
  type StudentAnswer, type StudentQuestion, type SubmitResult,
} from '@/lib/online-exam-api';
import { questionMediaUrl } from '@/lib/question-media-api';
import { deviceHash } from './ExamCheckPage';

// ═══ اجرای آزمون — port of student/online-exams/attempt/[attemptId]
// (AttemptRunner + ExamGuard): server-timer auto-submit, autosave with
// stale-write protection, 40s heartbeat, integrity events, input blocking,
// fullscreen, periodic webcam snapshots, essay file upload, SEB notice. ═══

function mmss(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${faDigits(m)}:${faDigits(String(s).padStart(2, '0'))}`;
}

export function AttemptRunnerPage() {
  const { attemptId: attemptIdParam } = useParams();
  const attemptId = Number(attemptIdParam);
  const [msg, setMsg] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<number, StudentAnswer>>({});
  const [page, setPage] = useState(0);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [result, setResult] = useState<SubmitResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [sebBypass, setSebBypass] = useState(
    () => sessionStorage.getItem(`afagh-exam-seb-bypass-${attemptId}`) === '1',
  );
  const seqRef = useRef(0);
  const saveTimers = useRef<Record<number, ReturnType<typeof setTimeout>>>({});
  const eventQueue = useRef<{ type: string; payload?: unknown }[]>([]);
  const submittedRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);
  const webcamDeniedRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  const q = useQuery({
    queryKey: ['oe-attempt', attemptId],
    queryFn: () => attemptState(attemptId),
    refetchOnWindowFocus: false,
  });
  const state = q.data;
  const inProgress = state?.attempt.status === 'IN_PROGRESS' && !result;
  const policy = state?.lockdown.policy;

  // seed answers + timer from server state (adjust-state-during-render
  // pattern; an effect here was the repo's sole lint error)
  const [seededFor, setSeededFor] = useState<number | null>(null);
  if (state && seededFor !== state.attempt.id) {
    setSeededFor(state.attempt.id);
    const seeded: Record<number, StudentAnswer> = {};
    for (const [k, v] of Object.entries(state.answers)) seeded[Number(k)] = v;
    setAnswers((prev) => (Object.keys(prev).length ? prev : seeded));
    setRemaining(state.remainingMs);
  }

  const queueEvent = useCallback((type: string, payload?: unknown) => {
    eventQueue.current.push({ type, payload: { ...(payload as object ?? {}), deviceHash: deviceHash() } });
  }, []);

  const flushEvents = useCallback(async () => {
    if (!eventQueue.current.length) return;
    const events = eventQueue.current.splice(0, 20);
    try {
      await logEvents(attemptId, events);
    } catch {
      /* best effort */
    }
  }, [attemptId]);

  const doSubmit = useCallback(async (reason: string) => {
    if (submittedRef.current) return;
    submittedRef.current = true;
    setSubmitting(true);
    try {
      await flushEvents();
      const r = await submitAttempt(attemptId, reason);
      setResult(r);
    } catch (e) {
      submittedRef.current = false;
      setMsg((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  }, [attemptId, flushEvents]);

  // countdown → auto-submit TIMEOUT at zero (reference semantics)
  useEffect(() => {
    if (!inProgress || remaining == null) return;
    if (remaining <= 0) {
      const t = setTimeout(() => void doSubmit('TIMEOUT'), 0);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => setRemaining((r) => (r == null ? r : r - 1000)), 1000);
    return () => clearTimeout(t);
  }, [inProgress, remaining, doSubmit]);

  // heartbeat every 40s + event flush
  useEffect(() => {
    if (!inProgress) return;
    const t = setInterval(() => {
      void heartbeat(attemptId).catch(() => undefined);
      void flushEvents();
    }, 40000);
    void heartbeat(attemptId).catch(() => undefined);
    return () => clearInterval(t);
  }, [inProgress, attemptId, flushEvents]);

  // webcam consent recorded at check page → register + start capture loop
  useEffect(() => {
    if (!inProgress || !policy?.webcamRequired) return;
    const hash = sessionStorage.getItem(`afagh-exam-webcam-consent-${attemptId}`) ?? deviceHash();
    if (!state?.lockdown.webcamConsent) {
      void webcamConsent(attemptId, hash).catch((e: Error) => setMsg(e.message));
    }
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    const capture = async () => {
      const video = videoRef.current;
      if (!video || video.videoWidth === 0) return;
      const canvas = document.createElement('canvas');
      canvas.width = Math.min(640, video.videoWidth);
      canvas.height = Math.round((canvas.width / video.videoWidth) * video.videoHeight);
      canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => {
        if (blob) void uploadWebcamShot(attemptId, blob, 'PERIODIC').catch(() => undefined);
      }, 'image/jpeg', 0.7);
    };
    navigator.mediaDevices.getUserMedia({ video: true, audio: false })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => undefined);
        }
        const intervalMs = Math.max(30, policy.webcamIntervalSeconds) * 1000;
        timer = setInterval(() => void capture(), intervalMs);
        setTimeout(() => void capture(), 5000);
      })
      .catch(() => {
        // رد وب‌کم فقط یک‌بار در هر تلاش ثبت شود؛ وگرنه چرخهٔ off ↔ denied
        // افکت صدها رخداد HIGH می‌ساخت.
        if (!webcamDeniedRef.current) {
          webcamDeniedRef.current = true;
          queueEvent('WEBCAM_DENIED');
          void flushEvents();
        }
        setMsg('دسترسی به وب‌کم رد شد؛ این مورد ثبت شد. لطفاً اجازهٔ دوربین را فعال کنید.');
      });
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [inProgress, policy?.webcamRequired, policy?.webcamIntervalSeconds, attemptId, queueEvent, flushEvents, state?.lockdown.webcamConsent]);

  // ExamGuard: integrity events + input blocking + fullscreen
  useEffect(() => {
    if (!inProgress || !policy) return;
    const onVisibility = () => {
      if (document.hidden) {
        queueEvent('TAB_BLUR');
        void flushEvents();
      }
    };
    const onBlur = () => queueEvent('WINDOW_BLUR');
    const onCopy = (e: Event) => {
      queueEvent('COPY_ATTEMPT');
      if (policy.blockInput) e.preventDefault();
    };
    const onPaste = (e: Event) => {
      queueEvent('PASTE_ATTEMPT');
      if (policy.blockInput) e.preventDefault();
    };
    const onContext = (e: Event) => {
      queueEvent('CONTEXT_MENU');
      if (policy.blockInput) e.preventDefault();
    };
    const onKey = (e: KeyboardEvent) => {
      if (policy.blockInput && (e.ctrlKey || e.metaKey) && ['c', 'v', 'x', 'a', 'p', 's'].includes(e.key.toLowerCase())) {
        queueEvent('SHORTCUT_ATTEMPT', { key: e.key });
        e.preventDefault();
      }
    };
    const onFullscreen = () => {
      if (!document.fullscreenElement && policy.fullscreenStrict) {
        queueEvent('FULLSCREEN_EXIT');
        void flushEvents();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    document.addEventListener('copy', onCopy);
    document.addEventListener('paste', onPaste);
    document.addEventListener('contextmenu', onContext);
    document.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFullscreen);
    if (policy.fullscreenStrict && !document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => undefined);
    }
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('copy', onCopy);
      document.removeEventListener('paste', onPaste);
      document.removeEventListener('contextmenu', onContext);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFullscreen);
    };
  }, [inProgress, policy, queueEvent, flushEvents]);

  const persist = useCallback((questionId: number, answer: StudentAnswer) => {
    clearTimeout(saveTimers.current[questionId]);
    saveTimers.current[questionId] = setTimeout(() => {
      seqRef.current += 1;
      saveAnswer(attemptId, questionId, answer, seqRef.current)
        .then((r) => setRemaining(r.remainingMs))
        .catch((e: Error) => {
          if (e instanceof ApiError && e.reason === 'STALE_ANSWER') return;
          setMsg(`ذخیرهٔ پاسخ ناموفق بود: ${e.message}`);
        });
    }, 600);
  }, [attemptId]);

  const setAnswer = (questionId: number, answer: StudentAnswer) => {
    setAnswers((prev) => ({ ...prev, [questionId]: answer }));
    persist(questionId, answer);
  };

  const questions = useMemo(() => state?.questions ?? [], [state]);
  const perPage = Math.max(1, state?.exam.questionsPerPage ?? 1);
  const pageCount = Math.max(1, Math.ceil(questions.length / perPage));
  const pageQuestions = questions.slice(page * perPage, (page + 1) * perPage);
  const answeredCount = questions.filter((qq) => {
    const a = answers[qq.id];
    return a && a.kind !== 'NONE';
  }).length;

  if (q.isLoading) return <Skeleton className="h-64 w-full" />;
  if (!state) {
    return <p className="rounded-md bg-rose-50 p-4 text-sm font-bold text-rose-800">{(q.error as Error)?.message ?? 'تلاش پیدا نشد.'}</p>;
  }

  const finished = result != null || state.attempt.status !== 'IN_PROGRESS';
  const showResult = result?.resultVisible ?? state.resultVisible;
  const score = result?.score ?? state.attempt.score;
  const maxScore = result?.maxScore ?? state.attempt.maxScore;
  const percentage = result?.percentage ?? state.attempt.percentage;
  const level = result?.level ?? state.attempt.level;
  const passed = result?.passed ?? state.attempt.passed;

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Card className="border-0 bg-gradient-to-l from-indigo-900 to-slate-900 text-white">
        <CardContent className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-base font-black">🧪 {state.exam.title}</h1>
            {!finished && remaining != null && (
              <span className={`rounded-full px-3 py-1 text-sm font-black ${remaining < 5 * 60 * 1000 ? 'bg-rose-600' : 'bg-white/15'}`}>
                ⏱ {mmss(remaining)}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs opacity-80">
            تلاش {faDigits(state.attempt.attemptNo)} · پاسخ‌داده‌شده {faDigits(answeredCount)} از {faDigits(questions.length)}
            {state.lockdown.extendedMinutes > 0 && <> · تمدید {faDigits(state.lockdown.extendedMinutes)} دقیقه</>}
          </p>
        </CardContent>
      </Card>

      {policy?.webcamRequired && !state.lockdown.webcamConsent && <p className="rounded-md bg-amber-50 p-3 text-sm font-bold text-amber-900">رضایت وب‌کم برای ذخیرهٔ پاسخ و ثبت نهایی لازم است.</p>}
      {msg && (
        <div className="flex items-center justify-between gap-2 rounded-md bg-amber-50 px-3 py-1.5 text-sm font-bold text-amber-900">
          <span>{msg}</span>
          <button type="button" onClick={() => setMsg(null)} aria-label="بستن اعلان"
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-base">×</button>
        </div>
      )}

      {!finished && policy?.requireSeb && !state.lockdown.sebRequest && !sebBypass && (
        <div className="space-y-2 rounded-md bg-amber-50 p-3 text-sm font-bold text-amber-900">
          <p>
            ⚠️ این آزمون در حالت مرورگر امن (SEB) پیکربندی شده است، اما شما در مرورگر عادی هستید.
            می‌توانید فایل SEB را دریافت کنید، یا در همین مرورگر ادامه دهید؛ این مورد برای مراقب ثبت می‌شود.
          </p>
          <div className="flex flex-wrap gap-2">
            <a className="rounded-md bg-indigo-700 px-3 py-2 text-xs font-black text-white"
              href={`/api/v2/exam/seb-config?attempt=${attemptId}`} download>
              دانلود فایل SEB
            </a>
            <Button size="sm" variant="outline" onClick={() => {
              sessionStorage.setItem(`afagh-exam-seb-bypass-${attemptId}`, '1');
              setSebBypass(true);
            }}>
              ادامه در همین مرورگر
            </Button>
          </div>
        </div>
      )}

      {policy?.webcamRequired && !finished && (
        <video ref={videoRef} muted playsInline
          className="fixed bottom-4 left-4 z-40 h-24 w-32 rounded-md border-2 border-white object-cover shadow-lg" />
      )}

      {finished ? (
        <Card>
          <CardContent className="space-y-2 p-5 text-center">
            <p className="text-lg font-black">
              {result?.needsManual || state.attempt.status === 'SUBMITTED' || state.attempt.status === 'GRADING'
                ? '✅ پاسخ‌های شما ثبت شد و در انتظار تصحیح است.'
                : '✅ آزمون شما ثبت شد.'}
            </p>
            <p className="text-sm text-muted-foreground">
              وضعیت: {ATTEMPT_STATUS_FA[result?.status ?? state.attempt.status] ?? (result?.status ?? state.attempt.status)}
            </p>
            {showResult && score != null ? (
              <p className="text-base font-black">
                نمره: {faDigits(score)} از {faDigits(maxScore ?? 0)} ({faDigits(percentage ?? 0)}٪)
                {level ? ` · سطح ${level.label}` : ''}
                {passed != null ? (passed ? ' · قبول ✅' : ' · مردود') : ''}
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">نتیجه طبق سیاست آزمون بعداً نمایش داده می‌شود.</p>
            )}
            <Button asChild><Link to="/student/online-exams">بازگشت به آزمون‌ها</Link></Button>
          </CardContent>
        </Card>
      ) : (
        <>
          {pageQuestions.map((question) => (
            <QuestionCard
              key={question.id}
              question={question}
              answer={answers[question.id]}
              onChange={(a) => setAnswer(question.id, a)}
              attemptId={attemptId}
              onError={setMsg}
            />
          ))}

          <div className="flex flex-wrap items-center gap-2">
            {state.exam.allowBackwardNav && page > 0 && (
              <Button variant="outline" onClick={() => setPage(page - 1)}>قبلی</Button>
            )}
            {page < pageCount - 1 && (
              <Button onClick={() => setPage(page + 1)}>بعدی</Button>
            )}
            <span className="text-xs text-muted-foreground">
              صفحه {faDigits(page + 1)} از {faDigits(pageCount)}
            </span>
            <div className="mr-auto flex gap-2">
              {state.exam.allowReviewBeforeSubmit && !confirmSubmit && (
                <Button variant="outline" onClick={() => setConfirmSubmit(true)}>مرور و ثبت نهایی</Button>
              )}
              {(confirmSubmit || !state.exam.allowReviewBeforeSubmit) && (
                <Button disabled={submitting} onClick={() => void doSubmit('MANUAL')}>
                  {submitting ? 'در حال ثبت…' : `ثبت نهایی (${faDigits(answeredCount)}/${faDigits(questions.length)})`}
                </Button>
              )}
            </div>
          </div>

          {confirmSubmit && (
            <Card>
              <CardContent className="space-y-2 p-4">
                <h2 className="text-sm font-black">مرور پاسخ‌ها</h2>
                <div className="flex flex-wrap gap-1">
                  {questions.map((question, i) => {
                    const a = answers[question.id];
                    const done = a && a.kind !== 'NONE';
                    return (
                      <button key={question.id}
                        className={`h-8 w-8 rounded-md text-xs font-black ${done ? 'bg-emerald-100 text-emerald-900' : 'bg-rose-100 text-rose-900'}`}
                        onClick={() => { setPage(Math.floor(i / perPage)); setConfirmSubmit(false); }}>
                        {faDigits(i + 1)}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-muted-foreground">
                  {faDigits(questions.length - answeredCount)} سؤال بدون پاسخ مانده است.
                </p>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

const FA_LABELS: Record<string,string> = { A:'الف', B:'ب', C:'ج', D:'د', E:'ه', F:'و', G:'ز', H:'ح' };
function QuestionCard({ question, answer, onChange, attemptId, onError }: {
  question: StudentQuestion;
  answer?: StudentAnswer;
  onChange: (a: StudentAnswer) => void;
  attemptId: number;
  onError: (m: string) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const selected = answer?.selected ?? [];
  const files = answer?.files ?? (answer?.fileId ? [{ id: answer.fileId }] : []);

  const toggleChoice = (label: string, multi: boolean) => {
    const next = multi
      ? (selected.includes(label) ? selected.filter((l) => l !== label) : [...selected, label])
      : [label];
    onChange({ kind: 'CHOICE', selected: next });
  };

  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <p className="text-sm font-black">
          {faDigits(question.order + 1)}. {question.stem}
          <span className="mr-2 rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold">
            {QUESTION_TYPE_FA[question.type] ?? question.type} · بارم {faDigits(question.score)}
          </span>
        </p>

        {question.media?.length ? (
          <div className="flex flex-wrap gap-2">
            {question.media.map((m) => (
              <img
                key={m.key}
                src={questionMediaUrl(m.key)}
                alt={m.name ?? 'تصویر سؤال'}
                className="max-h-72 max-w-full rounded-lg border border-border object-contain"
              />
            ))}
          </div>
        ) : null}

        {(question.type === 'MCQ_SINGLE' || question.type === 'MCQ_MULTI' || question.type === 'TRUE_FALSE') && (
          <div className="space-y-1">
            {question.options.map((o) => (
              <label key={o.label} className="flex items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-muted">
                <input
                  type={question.type === 'MCQ_MULTI' ? 'checkbox' : 'radio'}
                  name={`q-${question.id}`}
                  checked={selected.includes(o.label)}
                  onChange={() => toggleChoice(o.label, question.type === 'MCQ_MULTI')}
                />
                <span className="font-black">{FA_LABELS[o.label] ?? o.label})</span> {o.body}
              </label>
            ))}
          </div>
        )}

        {question.type === 'SHORT_ANSWER' && (
          <Input placeholder="پاسخ شما" value={answer?.text ?? ''}
            onChange={(e) => onChange({ kind: 'TEXT', text: e.target.value })} />
        )}

        {question.type === 'NUMERICAL' && (
          <Input placeholder="پاسخ عددی" inputMode="decimal" value={answer?.value ?? ''}
            onChange={(e) => onChange({ kind: 'NUMERIC', value: e.target.value })} />
        )}

        {question.type === 'MATCHING' && (
          <div className="space-y-2">
            {question.options.map((o) => (
              <div key={o.label} className="flex items-center gap-2 text-sm">
                <span className="min-w-32 font-bold">{o.body}</span>
                <select
                  className="h-9 flex-1 rounded-md border border-input bg-background px-2 text-sm"
                  value={answer?.pairs?.[o.label] ?? ''}
                  onChange={(e) => onChange({
                    kind: 'MATCH',
                    pairs: { ...(answer?.pairs ?? {}), [o.label]: e.target.value },
                  })}>
                  <option value="">انتخاب جفت…</option>
                  {(question.matchTargets ?? []).map((t) => (
                    <option key={t.id} value={t.id}>{t.body}</option>
                  ))}
                </select>
              </div>
            ))}
          </div>
        )}

        {question.type === 'ORDERING' && (
          <OrderingAnswer question={question} answer={answer} onChange={onChange} />
        )}

        {question.type === 'ESSAY' && (
          <div className="space-y-2">
            <textarea className="min-h-32 w-full rounded-md border border-input bg-background p-2 text-sm"
              placeholder="پاسخ تشریحی شما" value={answer?.text ?? ''}
              onChange={(e) => onChange({ kind: 'FILE', text: e.target.value, files })} />
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label className="cursor-pointer rounded-md border px-3 py-2 font-bold">
                {uploading ? 'در حال بارگذاری…' : '📎 بارگذاری فایل پاسخ (حداکثر ۴ مگابایت)'}
                <input type="file" className="hidden" accept=".jpg,.jpeg,.png,.webp,.pdf,.doc,.docx"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    setUploading(true);
                    uploadAnswerFile(attemptId, question.id, file)
                      .then((r) => {
                        const nextFiles = [...files, { id: r.fileId, name: r.name }].slice(0, 5);
                        onChange({ kind: 'FILE', text: answer?.text ?? '', files: nextFiles, fileId: r.fileId });
                      })
                      .catch((err: Error) => onError(err.message))
                      .finally(() => setUploading(false));
                  }} />
              </label>
              {files.map((f) => (
                <span key={f.id} className="rounded-full bg-muted px-2 py-1 font-bold">{f.name || 'فایل پاسخ'}</span>
              ))}
            </div>
          </div>
        )}

        {question.type === 'DESCRIPTION' && (
          <p className="text-xs text-muted-foreground">این بخش توضیحی است و نمره ندارد.</p>
        )}

        {!['MCQ_SINGLE', 'MCQ_MULTI', 'TRUE_FALSE', 'SHORT_ANSWER', 'NUMERICAL', 'MATCHING', 'ORDERING', 'ESSAY', 'DESCRIPTION'].includes(question.type) && (
          <textarea className="min-h-24 w-full rounded-md border border-input bg-background p-2 text-sm"
            placeholder="پاسخ شما (تصحیح دستی)" value={answer?.text ?? ''}
            onChange={(e) => onChange({ kind: 'TEXT', text: e.target.value })} />
        )}
      </CardContent>
    </Card>
  );
}

function OrderingAnswer({ question, answer, onChange }: {
  question: StudentQuestion;
  answer?: StudentAnswer;
  onChange: (a: StudentAnswer) => void;
}) {
  const labels = question.options.map((o) => o.label);
  const order = answer?.order?.length ? answer.order : labels;
  const bodyOf = (label: string) => question.options.find((o) => o.label === label)?.body ?? label;
  const move = (idx: number, dir: -1 | 1) => {
    const next = [...order];
    const j = idx + dir;
    if (j < 0 || j >= next.length) return;
    [next[idx], next[j]] = [next[j], next[idx]];
    onChange({ kind: 'ORDER', order: next });
  };
  return (
    <div className="space-y-1">
      {order.map((label, i) => (
        <div key={label} className="flex items-center gap-2 rounded-md border px-2 py-1 text-sm">
          <span className="font-black">{faDigits(i + 1)}.</span>
          <span className="flex-1">{bodyOf(label)}</span>
          <Button variant="outline" size="sm" onClick={() => move(i, -1)}>↑</Button>
          <Button variant="outline" size="sm" onClick={() => move(i, 1)}>↓</Button>
        </div>
      ))}
      {!answer?.order?.length && (
        <Button variant="outline" size="sm" onClick={() => onChange({ kind: 'ORDER', order: labels })}>
          تأیید همین ترتیب
        </Button>
      )}
    </div>
  );
}
