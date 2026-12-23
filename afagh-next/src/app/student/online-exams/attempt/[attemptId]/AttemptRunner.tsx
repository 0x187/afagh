'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { isAnswerEmpty } from '@/lib/online-exam-attempt';
import type { StudentAnswer } from '@/lib/online-exam-types';
import ExamGuard from './ExamGuard';
import { formatJalaliDateTime } from '@/lib/calendar';
import { askConfirm } from '@/lib/ui-feedback';

type Q = {
  id: number; order: number; type: string; stem: string; stemFormat?: string; score: number;
  options: { label: string; body: string }[];
  targets?: { id: string; body: string }[];
};
type LevelView = { label: string; minPercent: number; percentage: number } | null;
type RunPolicy = {
  level: 'NONE' | 'BASIC' | 'STRICT';
  requireSeb: boolean;
  blockInput: boolean;
  webcam: boolean;
  captureIntervalMs: number;
  fullscreenStrict: boolean;
  note: string;
};
type ApiState = {
  attempt: { id: number; status: string; attemptNo: number; startedAt: string; expiresAt: string; submittedAt: string | null; score: number | null; maxScore: number | null; percentage: number | null; passed: boolean | null; level: LevelView };
  exam: { id: number; title: string; examType: string; durationMinutes: number; graceSeconds: number; allowBackwardNav: boolean; allowReviewBeforeSubmit: boolean; resultPolicy: string; reviewPolicy: string };
  lockdown: { policy: RunPolicy; webcamConsent: boolean; sebRequest: boolean; extendedMinutes: number; integrity: number };
  serverNow: string; remainingMs: number; graceEndsMs: number;
  questions: Q[];
  answers: Record<number, StudentAnswer>;
  answerMeta: Record<number, { updatedAt: string | null }>;
  resultVisible: boolean;
};
type DoneResult = { status: string; resultVisible: boolean; score: number | null; maxScore: number | null; percentage: number | null; passed: boolean | null; level: LevelView; needsManual: boolean };

const fmt = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};


/** فشرده‌سازی تصویر در مرورگر: حداکثر ۱۶۰۰ پیکسل، JPEG با کیفیت ۰٫۷۲. */
async function compressImage(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file;
  try {
    const bitmap = await createImageBitmap(file);
    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    const blob = await new Promise<Blob | null>(res => canvas.toBlob(res, 'image/jpeg', 0.72));
    if (!blob || blob.size >= file.size) return file;
    const name = file.name.replace(/\.[^.]+$/, '') + '.jpg';
    return new File([blob], name, { type: 'image/jpeg' });
  } catch { return file; }
}
const isImageName = (n: string) => /\.(jpe?g|png|webp)$/i.test(n);

export default function AttemptRunner({ attemptId }: { attemptId: number }) {
  const lsKey = `oea:${attemptId}`;

  const [data, setData] = useState<ApiState | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<number, StudentAnswer>>({});
  const [idx, setIdx] = useState(0);
  const [remaining, setRemaining] = useState(0);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState<DoneResult | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [dirtyCount, setDirtyCount] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [previewUrls, setPreviewUrls] = useState<Record<string, string>>({});
  const [consentBusy, setConsentBusy] = useState(false);
  // P0-E3: وضعیت صادقانهٔ ارسال — تعداد تلاشهای ناموفق submit بهجای توست زودگذر
  const [submitFail, setSubmitFail] = useState<{ attempts: number; message: string } | null>(null);

  const answersRef = useRef<Record<number, StudentAnswer>>({});
  const dirtyRef = useRef<Set<number>>(new Set());
  // P1-E2: شمارهٔ توالی و زمان اقدام هر سؤال + انحراف ساعت سرور برای حل تعارض
  const seqRef = useRef<Record<number, number>>({});
  const atsRef = useRef<Record<number, string>>({});
  const skewRef = useRef(0);
  const deadlineRef = useRef<number>(0);
  const submittingRef = useRef(false);
  const statusRef = useRef<string>('');
  // P2-E4 (منع): بافر محلی پاسخ‌ها فقط برای آزمون‌های بدون نظارت (level=NONE)
  // مجاز است؛ در آزمون‌های BASIC/STRICT پاسخ فقط با ذخیرهٔ سرور معتبر است
  // و هیچ نسخهٔ محلیِ قابل‌بازیابی نگه داشته نمی‌شود.
  const localBufferAllowedRef = useRef(false);

  const emptyCount = useMemo(() => {
    if (!data) return 0;
    return data.questions.filter(q => isAnswerEmpty(answers[q.id])).length;
  }, [data, answers]);

  const persistLocal = useCallback(() => {
    if (!localBufferAllowedRef.current) return;
    try {
      localStorage.setItem(lsKey, JSON.stringify({
        answers: answersRef.current,
        seqs: seqRef.current,
        ats: atsRef.current,
      }));
    } catch { /* ignore */ }
  }, [lsKey]);

  const flush = useCallback(async (): Promise<boolean> => {
    const ids = [...dirtyRef.current];
    if (ids.length === 0 || statusRef.current !== 'IN_PROGRESS') return true;
    setSaving(true);
    let okAll = true;
    for (const id of ids) {
      try {
        const res = await fetch(`/api/exam/attempt/${attemptId}/answer`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            attemptQuestionId: id,
            answer: answersRef.current[id] ?? { kind: 'NONE' },
            // P1-E2: شمارهٔ توالی + زمان اقدام (ساعت سرور) برای حل تعارض سؤالبهسؤال
            seq: seqRef.current[id] ?? 0,
            actionAt: atsRef.current[id],
          }),
        });
        const d = await res.json();
        if (d.ok) { dirtyRef.current.delete(id); setSavedAt(d.savedAt); }
        else if (d.code === 'STALE_ANSWER') {
          // نسخهٔ سرور تازهتر است — از صف خارج میشود تا پخش مجدد بازنویسی نکند
          dirtyRef.current.delete(id);
          setToast('پاسخ محلی این سؤال کهنه بود؛ نسخهٔ ذخیره‌شدهٔ سرور حفظ شد.');
        }
        else { okAll = false; setToast((d.error ?? 'ذخیرهٔ پاسخ انجام نشد.') + (d.nextStep ? ` ${d.nextStep}` : '')); }
      } catch { okAll = false; }
    }
    setSaving(false);
    setDirtyCount(dirtyRef.current.size);
    persistLocal();
    return okAll;
  }, [attemptId, persistLocal]);

  // بارگذاری اولیه
  useEffect(() => {
    const load = async () => {
      try {
        const res = await fetch(`/api/exam/attempt/${attemptId}`);
        const d = await res.json();
        if (!d.ok) { setLoadErr(d.error ?? 'تلاش پیدا نشد.'); return; }
        setData(d);
        statusRef.current = d.attempt.status;
        deadlineRef.current = Date.now() + d.remainingMs;
        setRemaining(d.remainingMs);
        // P1-E2: انحراف ساعت کلاینت نسبت به سرور — زمان اقدام با ساعت سرور ثبت میشود
        skewRef.current = new Date(d.serverNow).getTime() - Date.now();
        // P2-E4: فقط آزمون بدون نظارت بافر محلی دارد؛ بافرِ کهنهٔ آزمون
        // نظارت‌شده (اگر از تلاشِ قبلی مانده) پاک می‌شود و بازیابی نمی‌گردد.
        localBufferAllowedRef.current = d.lockdown?.policy?.level === 'NONE';
        if (!localBufferAllowedRef.current) {
          try { localStorage.removeItem(lsKey); } catch { /* ignore */ }
        }

        const ans: Record<number, StudentAnswer> = { ...d.answers };
        const dirty = new Set<number>();
        try {
          const local = JSON.parse(localStorage.getItem(lsKey) ?? 'null') as {
            answers?: Record<number, StudentAnswer>;
            seqs?: Record<number, number>;
            ats?: Record<number, string>;
          } | null;
          if (localBufferAllowedRef.current && local?.answers) {
            for (const q of d.questions) {
              const server = d.answers[q.id];
              const loc = local.answers[q.id];
              const serverAt = d.answerMeta?.[q.id]?.updatedAt ?? null;
              const localAt = local.ats?.[q.id] ?? null;
              // P1-E2: پاسخ محلی فقط وقتی بر سرور میچربد که سرور خالی باشد
              // یا زمان اقدام محلی بیش از ۱۰ ثانیه تازهتر از آخرین ذخیرهٔ سرور باشد
              const localNewer = !isAnswerEmpty(loc) && !!localAt
                && (!serverAt || new Date(localAt).getTime() > new Date(serverAt).getTime() + 10_000);
              if ((isAnswerEmpty(server) || localNewer) && !isAnswerEmpty(loc)) {
                ans[q.id] = loc;
                dirty.add(q.id);
                if (local.seqs?.[q.id]) seqRef.current[q.id] = local.seqs[q.id];
                if (localAt) atsRef.current[q.id] = localAt;
              }
            }
          }
        } catch { /* ignore */ }
        answersRef.current = ans;
        dirtyRef.current = dirty;
        setAnswers(ans);
        setDirtyCount(dirty.size);
      } catch {
        setLoadErr('ارتباط با سامانه برقرار نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.');
      }
    };
    void load();
  }, [attemptId, lsKey]);

  // تایمر + ارسال خودکار
  useEffect(() => {
    const t = setInterval(() => {
      if (deadlineRef.current <= 0) return;
      const rem = deadlineRef.current - Date.now();
      setRemaining(Math.max(0, rem));
      if (rem <= 0 && statusRef.current === 'IN_PROGRESS' && !submittingRef.current) {
        void doSubmit('TIMEOUT');
      }
    }, 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ذخیرهٔ دوره‌ای
  useEffect(() => {
    const t = setInterval(() => { void flush(); }, 3000);
    return () => clearInterval(t);
  }, [flush]);

  // ضربان حضور: بدون آن، دانشجویی که فقط مشغول خواندن سؤال است پس از ۴۵ ثانیه
  // در داشبورد مراقب «آفلاین» دیده می‌شد (پنجرهٔ آنلاین در listMonitor).
  useEffect(() => {
    const ping = async () => {
      if (statusRef.current !== 'IN_PROGRESS') return;
      try { await fetch(`/api/exam/attempt/${attemptId}/heartbeat`, { method: 'POST' }); } catch { /* نوبت بعد */ }
    };
    void ping();
    // 🚀 فاز ۶: ضربان ۴۰ ثانیه — پنجرهٔ حضور سرور ۶۰ ثانیه است (حاشیهٔ ۱.۵×).
    //    کاهش نرخ ضربان، بار نهاییِ ۲۰۰۰ دانشجوی هم‌زمان را ~۳۰٪ پایین میآورد
    //    بدون هیچ تغییر رفتاری قابل مشاهده برای دانشجو.
    const t = setInterval(() => { void ping(); }, 40_000);
    return () => clearInterval(t);
  }, [attemptId]);

  // رخداد جابه‌جایی تب — خودِ رخداد را ExamGuard می‌فرستد؛ این‌جا فقط ذخیرهٔ فوری
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'hidden' && statusRef.current === 'IN_PROGRESS') {
        void flush();
      }
    };
    const onBefore = (e: BeforeUnloadEvent) => {
      if (statusRef.current === 'IN_PROGRESS') e.preventDefault();
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('beforeunload', onBefore);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('beforeunload', onBefore);
    };
  }, [flush]);

  const setAnswer = (qid: number, ans: StudentAnswer) => {
    answersRef.current = { ...answersRef.current, [qid]: ans };
    dirtyRef.current.add(qid);
    seqRef.current[qid] = (seqRef.current[qid] ?? 0) + 1;
    atsRef.current[qid] = new Date(Date.now() + skewRef.current).toISOString();
    setAnswers(answersRef.current);
    setDirtyCount(dirtyRef.current.size);
    persistLocal();
  };

  const doSubmit = async (reason: 'MANUAL' | 'TIMEOUT' = 'MANUAL') => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      await flush();
      const res = await fetch(`/api/exam/attempt/${attemptId}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      });
      const d = await res.json();
      if (d.ok) {
        statusRef.current = d.status;
        setDone(d);
        setSubmitFail(null);
        try { localStorage.removeItem(lsKey); } catch { /* ignore */ }
      } else {
        const msg = d.error ?? 'ارسال انجام نشد.';
        setToast(msg + (d.nextStep ? ` ${d.nextStep}` : ''));
        setSubmitFail(p => ({ attempts: (p?.attempts ?? 0) + 1, message: msg + (d.nextStep ? ` ${d.nextStep}` : '') }));
      }
    } catch {
      const msg = 'ارتباط با سامانه برقرار نشد. اتصال اینترنت را بررسی کنید.';
      setToast(msg + ' و دوباره تلاش کنید.');
      setSubmitFail(p => ({ attempts: (p?.attempts ?? 0) + 1, message: msg }));
    } finally {
      setSubmitting(false);
      submittingRef.current = false;
    }
  };

  const go = (i: number) => {
    if (!data) return;
    void flush();
    setIdx(Math.max(0, Math.min(data.questions.length - 1, i)));
  };

  /** ثبت رضایت وب‌کم — سرور زمان رضایت را نگه می‌دارد؛ بدون آن هیچ عکسی پذیرفته نمی‌شود. */
  const grantConsent = async () => {
    setConsentBusy(true);
    setToast(null);
    try {
      const res = await fetch(`/api/exam/attempt/${attemptId}/consent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const d = await res.json();
      if (!d.ok) { setToast((d.error ?? 'ثبت رضایت انجام نشد.') + (d.nextStep ? ` ${d.nextStep}` : '')); return; }
      setData(prev => (prev ? { ...prev, lockdown: { ...prev.lockdown, webcamConsent: true } } : prev));
    } catch {
      setToast('ثبت رضایت انجام نشد. لطفاً دوباره تلاش کنید.');
    } finally {
      setConsentBusy(false);
    }
  };

  if (loadErr) {
    return (
      <div className="mx-auto max-w-lg space-y-3 p-6" dir="rtl">
        <div className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800">{loadErr}</div>
        <Link prefetch={false} href="/student/online-exams" className="text-sm font-bold text-sky-700 underline">بازگشت به آزمون‌ها</Link>
      </div>
    );
  }
  if (!data) {
    return <div className="p-10 text-center text-sm text-slate-500" dir="rtl">در حال بارگذاری…</div>;
  }

  // ── بعد از ارسال ──
  if (done) {
    return (
      <div className="mx-auto max-w-lg space-y-4 p-6" dir="rtl">
        <div className="rounded-2xl border border-emerald-300 bg-emerald-50 p-5 text-center">
          <div className="text-3xl"><span aria-hidden="true">✅</span></div>
          <h1 className="mt-2 font-black text-emerald-900">آزمون ثبت شد</h1>
          {done.needsManual ? (
            <p className="mt-2 text-sm text-emerald-800">پاسخ‌های تشریحی در صف تصحیح است؛ نمره پس از تأیید اعلام می‌شود.</p>
          ) : !done.resultVisible ? (
            <p className="mt-2 text-sm text-emerald-800">آزمون ثبت شد؛ نمره طبق سیاست آزمون پس از اعلام نمایش داده می‌شود.</p>
          ) : (
            done.score != null && (
              <div className="mt-3 text-sm text-emerald-900">
                نمره: <b>{done.score}</b> از <b>{done.maxScore}</b>
                {done.percentage != null && <span> · {done.percentage}٪</span>}
                {done.passed != null && <span> · {done.passed ? 'قبول' : 'مردود'}</span>}
                {done.level && <span> · سطح: <b>{done.level.label}</b></span>}
              </div>
            )
          )}
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-600">
          کد تلاش: #{attemptId} · تاریخ: {formatJalaliDateTime(new Date())}
        </div>
        <Link prefetch={false} href="/student/online-exams" className="block rounded-lg bg-sky-700 px-4 py-2 text-center text-sm font-bold text-white">
          بازگشت به آزمون‌ها
        </Link>
      </div>
    );
  }

  // ── تلاش بسته‌شده (رفرش پس از ارسال) ──
  if (data.attempt.status !== 'IN_PROGRESS') {
    return (
      <div className="mx-auto max-w-lg space-y-4 p-6" dir="rtl">
        <div className="rounded-xl border border-slate-300 bg-white p-5 text-center text-sm">
          <p className="font-black">این تلاش بسته است.</p>
          {data.resultVisible && data.attempt.score != null && (
            <p className="mt-2 text-sm text-slate-600">
              نمره: <b>{data.attempt.score}</b> از <b>{data.attempt.maxScore}</b>
              {data.attempt.percentage != null && <span> · {data.attempt.percentage}٪</span>}
              {data.attempt.passed != null && <span> · {data.attempt.passed ? 'قبول' : 'مردود'}</span>}
              {data.attempt.level && <span> · سطح: <b>{data.attempt.level.label}</b></span>}
            </p>
          )}
        </div>
        <Link prefetch={false} href="/student/online-exams" className="block rounded-lg bg-sky-700 px-4 py-2 text-center text-sm font-bold text-white">
          بازگشت به آزمون‌ها
        </Link>
      </div>
    );
  }

  // ── دروازهٔ قفل مرورگر ──
  // اگر این صفحه در مرورگر عادی باز شده باشد و آزمون STRICT باشد، هیچ پاسخی
  // ذخیره نمی‌شود (سرور ۴۰۳ می‌دهد). به‌جای پیام خطای خشک، راهنمای عملی می‌دهیم.
  const policy = data.lockdown?.policy ?? {
    level: 'NONE' as const, requireSeb: false, blockInput: false, webcam: false,
    captureIntervalMs: 90_000, fullscreenStrict: false, note: '',
  };

  const sebBypassKey = `afagh-exam-seb-bypass-${attemptId}`;
  const sebBypassed = typeof window !== 'undefined' && sessionStorage.getItem(sebBypassKey) === '1';
  if (policy.requireSeb && !data.lockdown?.sebRequest && !sebBypassed) {
    return (
      <div className="mx-auto max-w-lg space-y-4 p-6" dir="rtl">
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-5">
          <div className="text-2xl"><span aria-hidden="true">🔒</span></div>
          <h1 className="mt-1 text-base font-black text-amber-900">این آزمون برای مرورگر امن تنظیم شده است</h1>
          <p className="mt-2 text-sm leading-7 text-amber-800">
            اگر در رایانه هستید، برای حفاظت بیشتر می‌توانید فایل پیکربندی را در مرورگر امن باز کنید.
            اگر با گوشی موبایل هستید یا مرورگر امن در دسترس نیست، می‌توانید در همین مرورگر ادامه دهید؛ خروج از صفحه و رخدادها ثبت می‌شود.
          </p>
          <ol className="mt-2 list-decimal space-y-1 pr-4 text-sm text-amber-900">
            <li>رایانه: فایل پیکربندی را دریافت و در مرورگر امن باز کنید.</li>
            <li>داخل مرورگر امن وارد شوید و به «آزمون‌های آنلاین» برگردید.</li>
            <li>گوشی موبایل: اگر مرورگر امن ندارید، از گزینهٔ ادامه در همین مرورگر استفاده کنید.</li>
          </ol>
          <div className="mt-3 flex flex-wrap gap-2">
            <a href={`/api/exam/seb-config?exam=${data.exam.id}`}
              download
              className="inline-block rounded-lg bg-indigo-700 px-4 py-2 text-sm font-bold text-white">
              دریافت فایل پیکربندی (رایانه)
            </a>
            <button onClick={() => { try { sessionStorage.setItem(sebBypassKey, '1'); } catch {} window.location.reload(); }}
              className="inline-block rounded-lg bg-amber-600 px-4 py-2 text-sm font-bold text-white">
              ادامه در همین مرورگر
            </button>
          </div>
        </div>
        <button onClick={() => window.location.reload()}
          className="w-full rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700">
          بررسی دوباره (اگر الان داخل مرورگر امن هستید)
        </button>
        <Link prefetch={false} href="/student/online-exams" className="block text-center text-sm text-slate-500 underline">
          بازگشت به فهرست آزمون‌ها
        </Link>
      </div>
    );
  }

  // ── رضایت وب‌کم ──
  if (policy.webcam && !data.lockdown?.webcamConsent) {
    return (
      <div className="mx-auto max-w-lg space-y-4 p-6" dir="rtl">
        <div className="rounded-2xl border border-indigo-300 bg-indigo-50 p-5 text-sm text-indigo-900">
          <h1 className="text-base font-black">رضایت‌نامهٔ وب‌کم</h1>
          <p className="mt-2">
            این آزمون با نظارت سخت برگزار می‌شود. در طول آزمون هر ۶۰ تا ۱۲۰ ثانیه (و هنگام رخداد) یک تصویر
            کم‌حجم از شما ثبت می‌شود.
          </p>
          <ul className="mt-2 list-disc space-y-1 pr-4 text-sm">
            <li>تصاویر فقط برای مراقب و آموزش قابل مشاهده است.</li>
            <li>پس از ۳۰ روز به‌صورت خودکار حذف می‌شوند.</li>
            <li>هیچ تحلیل خودکار چهره یا تشخیص هویت انجام نمی‌شود؛ بازبینی انسانی است.</li>
            <li>رد کردن دسترسی دوربین، رخداد ثبت می‌کند و مراقب آن را می‌بیند.</li>
          </ul>
        </div>
        <button
          onClick={() => { void grantConsent(); }}
          disabled={consentBusy}
          className="w-full rounded-lg bg-indigo-700 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">
          {consentBusy ? 'در حال ثبت…' : 'رضایت می‌دهم و ادامه می‌دهم'}
        </button>
        {toast && <p className="text-sm text-rose-700">{toast}</p>}
      </div>
    );
  }

  const q = data.questions[idx];
  if (!q) return null;
  const ans = answers[q.id] ?? { kind: 'NONE' as const };
  const timerDanger = remaining < 5 * 60_000;

  const setChoice = (labels: string[]) => setAnswer(q.id, { kind: 'CHOICE', selected: labels });
  const answered = (qid: number) => !isAnswerEmpty(answers[qid]);

  const onUpload = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (!data || data.attempt.status !== 'IN_PROGRESS') { setToast('این تلاش بسته است.'); return; }
    setUploading(true);
    try {
      const cf = await compressImage(file);
      if (cf.size > 4 * 1024 * 1024) { setToast('حجم فایل بیش از ۴ مگابایت است.'); return; }
      const fd = new FormData();
      fd.append('file', cf);
      fd.append('attemptQuestionId', String(q.id));
      const res = await fetch(`/api/exam/attempt/${attemptId}/upload`, { method: 'POST', body: fd });
      const d = await res.json();
      if (!d.ok) { setToast((d.error ?? 'بارگذاری انجام نشد.') + (d.nextStep ? ` ${d.nextStep}` : '')); return; }
      const prev = ans?.kind === 'FILE' ? ans : { files: [] as { id: string; name: string }[], text: ans?.kind === 'TEXT' ? ans.text : '' };
      const files = [...(prev.files ?? []), { id: d.fileId as string, name: cf.name }].slice(0, 5);
      const text = (prev.text ?? '') as string;
      setAnswer(q.id, files.length ? { kind: 'FILE', files, text } : { kind: 'TEXT', text });
      setPreviewUrls(p => ({ ...p, [d.fileId as string]: d.url as string }));
      setToast('فایل بارگذاری شد.');
    } catch {
      setToast('بارگذاری فایل انجام نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.');
    } finally {
      setUploading(false);
    }
  };

  const removeFile = (i: number) => {
    const cur = ans?.kind === 'FILE' ? ans : { files: [] as { id: string; name: string }[], text: ans?.kind === 'TEXT' ? ans.text : '' };
    const files = (cur.files ?? []).filter((_, fi) => fi !== i);
    const text = cur.text ?? '';
    setAnswer(q.id, files.length ? { kind: 'FILE', files, text } : { kind: 'TEXT', text });
  };

  return (
    <ExamGuard attemptId={attemptId} policy={policy} consent={data.lockdown?.webcamConsent ?? false}>
    <div className="mx-auto max-w-3xl space-y-3 p-3 pb-4" dir="rtl">
      {/* هدر */}
      <div className="sticky top-0 z-10 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-sm font-black text-slate-900">{data.exam.title}</div>
            <div className="text-sm text-slate-500">سؤال {idx + 1} از {data.questions.length} · پاسخ‌داده‌شده: {data.questions.length - emptyCount}</div>
          </div>
          <div className={`rounded-xl border px-3 py-1.5 text-lg font-black ${timerDanger ? 'border-rose-300 bg-rose-50 text-rose-700' : 'border-slate-300 bg-slate-50 text-slate-800'}`}>
            {fmt(remaining)}
          </div>
        </div>
        <div className="mt-1 flex items-center gap-2 text-sm text-slate-500">
          {saving ? <span className="text-amber-700">در حال ذخیره…</span>
            : savedAt ? <span className="text-emerald-700">ذخیره شد ✓</span>
              : <span>پاسخ‌ها خودکار ذخیره می‌شوند</span>}
          {dirtyCount > 0 && <span className="text-amber-700">({dirtyCount} در صف)</span>}
        </div>
        {/* پالت */}
        <div className="mt-2 flex flex-wrap gap-1">
          {data.questions.map((qq, i) => (
            <button key={qq.id} onClick={() => go(i)}
              className={`h-11 w-11 rounded-lg text-sm font-bold ${
                i === idx ? 'bg-sky-700 text-white'
                  : answered(qq.id) ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-slate-100 text-slate-600'
              }`}>
              {i + 1}
            </button>
          ))}
        </div>
      </div>

      {toast && (
        <div className="flex items-center justify-between rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <span>{toast}</span><button onClick={() => setToast(null)} className="font-bold">×</button>
        </div>
      )}

      {/* P0-E3: بنر پایدار وضعیت ارسال — برخلاف توست، تا رفع مشکل از صفحه حذف نمیشود */}
      {submitFail && (
        <div role="alert" className="rounded-2xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900">
          <div className="font-black">ارسال آزمون ناموفق بود (تلاش شمارهٔ {submitFail.attempts})</div>
          <p className="mt-1 leading-6">
            {submitFail.message}
            {data?.lockdown.policy.level === 'NONE'
              ? ' پاسخ‌های شما در حافظهٔ محلی دستگاه ذخیره مانده‌اند؛ صفحه را نبندید و دوباره تلاش کنید.'
              : ' در این آزمون پاسخ‌ها فقط پس از ذخیره در سامانه معتبرند؛ صفحه را نبندید تا ارسال انجام شود.'}
            {dirtyCount > 0 && <b> ({dirtyCount} پاسخ در صف ارسال است.)</b>}
          </p>
          <button onClick={() => void doSubmit('MANUAL')} disabled={submitting}
            className="mt-2 rounded-lg bg-rose-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
            {submitting ? 'در حال ارسال…' : 'تلاش دوباره برای ارسال'}
          </button>
        </div>
      )}

      {/* سؤال */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="mb-2 text-sm text-slate-500">نوع: {q.type} · بارم: {q.score}</div>
        <div className="whitespace-pre-wrap text-sm font-medium text-slate-900">{q.stem}</div>

        {(q.type === 'MCQ_SINGLE' || q.type === 'TRUE_FALSE') && (
          <div className="mt-3 space-y-1.5">
            {q.options.map(o => (
              <label key={o.label} className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 p-2 text-sm hover:bg-slate-50">
                <input type="radio" name={`q${q.id}`}
                  checked={ans?.kind === 'CHOICE' && ans.selected[0] === o.label}
                  onChange={() => setChoice([o.label])} />
                <span>{o.body}</span>
              </label>
            ))}
          </div>
        )}

        {q.type === 'MCQ_MULTI' && (
          <div className="mt-3 space-y-1.5">
            {q.options.map(o => {
              const sel = ans?.kind === 'CHOICE' ? ans.selected : [];
              return (
                <label key={o.label} className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 p-2 text-sm hover:bg-slate-50">
                  <input type="checkbox"
                    checked={sel.includes(o.label)}
                    onChange={e => setChoice(e.target.checked ? [...sel, o.label] : sel.filter(x => x !== o.label))} />
                  <span>{o.body}</span>
                </label>
              );
            })}
          </div>
        )}

        {q.type === 'SHORT_ANSWER' && (
          <input
            className="mt-3 w-full rounded-lg border border-slate-300 px-2 py-2 text-sm"
            value={ans?.kind === 'TEXT' ? ans.text : ''}
            onChange={e => setAnswer(q.id, { kind: 'TEXT', text: e.target.value })}
            placeholder="پاسخ کوتاه" />
        )}

        {q.type === 'NUMERICAL' && (
          <input
            className="mt-3 w-48 rounded-lg border border-slate-300 px-2 py-2 text-sm"
            value={ans?.kind === 'NUMERIC' ? ans.value : ''}
            onChange={e => setAnswer(q.id, { kind: 'NUMERIC', value: e.target.value })}
            inputMode="decimal" placeholder="مثلاً 3.14" />
        )}

        {q.type === 'ESSAY' && (() => {
          const files = ans?.kind === 'FILE' ? ans.files ?? [] : [];
          const text = ans?.kind === 'FILE' ? ans.text ?? '' : ans?.kind === 'TEXT' ? ans.text : '';
          return (
            <div className="mt-3 space-y-2">
              <textarea
                className="min-h-40 w-full rounded-lg border border-slate-300 px-2 py-2 text-sm"
                value={text}
                onChange={e => {
                  if (files.length) setAnswer(q.id, { kind: 'FILE', files, text: e.target.value });
                  else setAnswer(q.id, { kind: 'TEXT', text: e.target.value });
                }}
                placeholder="پاسخ تشریحی…" />
              <div className="flex flex-wrap items-center gap-2">
                <label className="cursor-pointer rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm font-bold text-slate-700">
                  {uploading ? 'در حال آپلود…' : <><span aria-hidden="true">{"📎"}</span>{" افزودن عکس / فایل"}</>}
                  <input type="file" className="hidden" accept="image/*,application/pdf,.doc,.docx"
                    onChange={e => void onUpload(e.target)} disabled={uploading} />
                </label>
                <span className="text-sm text-slate-500">
                  JPG/PNG/WebP · PDF · Word — حداکثر ۴MB؛ عکس‌ها خودکار فشرده می‌شوند (حداکثر ۵ فایل)
                </span>
              </div>
              {files.length > 0 && (
                <ul className="space-y-1">
                  {files.map((f, fi) => (
                    <li key={f.id} className="flex items-center gap-2 rounded-lg border border-slate-200 p-2 text-sm">
                      {previewUrls[f.id] && isImageName(f.name)
                        ? <img src={previewUrls[f.id]} alt={f.name} className="h-12 w-12 rounded object-cover" />
                        : <span><span aria-hidden="true">📄</span></span>}
                      <span className="flex-1 truncate">{f.name}</span>
                      <button onClick={() => removeFile(fi)} className="font-bold text-rose-600">حذف</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })()}

        {q.type === 'DESCRIPTION' && <p className="mt-3 text-sm text-slate-400">این بخش توضیح است.</p>}

        {q.type === 'MATCHING' && q.targets && (
          <div className="mt-3 space-y-1.5">
            {q.options.map(o => (
              <div key={o.label} className="flex items-center gap-2">
                <span className="w-40 text-sm">{o.body}</span>
                <span className="text-slate-400"><span aria-hidden="true">↔</span></span>
                <select
                  value={ans?.kind === 'MATCH' ? ans.pairs[o.label] ?? '' : ''}
                  onChange={e => {
                    const cur = ans?.kind === 'MATCH' ? ans.pairs : {};
                    setAnswer(q.id, { kind: 'MATCH', pairs: { ...cur, [o.label]: e.target.value } });
                  }}
                  className="flex-1 rounded-lg border border-slate-300 px-2 py-1.5 text-sm">
                  <option value="">انتخاب…</option>
                  {q.targets!.map(t => <option key={t.id} value={t.id}>{t.body}</option>)}
                </select>
              </div>
            ))}
          </div>
        )}

        {q.type === 'ORDERING' && (
          <div className="mt-3 space-y-1.5">
            {(ans?.kind === 'ORDER' ? ans.order : q.options.map(o => o.label)).map((label, oi, arr) => {
              const item = q.options.find(o => o.label === label);
              return (
                <div key={label} className="flex items-center gap-2 rounded-lg border border-slate-200 p-2 text-sm">
                  <span className="w-6 text-sm text-slate-400">{oi + 1}</span>
                  <span className="flex-1">{item?.body ?? label}</span>
                  <button disabled={oi === 0}
                    onClick={() => {
                      const a = [...arr]; [a[oi - 1], a[oi]] = [a[oi]!, a[oi - 1]!];
                      setAnswer(q.id, { kind: 'ORDER', order: a });
                    }} className="text-slate-600">↑</button>
                  <button disabled={oi === arr.length - 1}
                    onClick={() => {
                      const a = [...arr]; [a[oi + 1], a[oi]] = [a[oi]!, a[oi + 1]!];
                      setAnswer(q.id, { kind: 'ORDER', order: a });
                    }} className="text-slate-600">↓</button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ناوبری */}
      <div className="flex items-center justify-between gap-2">
        <button onClick={() => go(idx - 1)} disabled={idx === 0 || !data.exam.allowBackwardNav}
          className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold disabled:opacity-40">
          سؤال قبل
        </button>
        {idx < data.questions.length - 1 ? (
          <button onClick={() => go(idx + 1)} className="rounded-lg bg-sky-700 px-4 py-2 text-sm font-bold text-white">
            سؤال بعد
          </button>
        ) : <span />}
        <button
          onClick={async () => {
            if (emptyCount > 0) {
              const ok = await askConfirm({
                title: 'ارسال آزمون',
                body: `${emptyCount} سؤال بی‌پاسخ است؛ ارسال شود؟`,
                confirmText: 'ارسال آزمون',
                danger: true,
              });
              if (!ok) return;
            }
            void doSubmit('MANUAL');
          }}
          disabled={submitting}
          className="rounded-lg bg-emerald-700 px-5 py-2 text-sm font-bold text-white disabled:opacity-50">
          {submitting ? 'در حال ارسال…' : 'ارسال آزمون'}
        </button>
      </div>
    </div>
    </ExamGuard>
  );
}
