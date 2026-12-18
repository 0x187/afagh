'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

type Policy = {
  level: 'NONE' | 'BASIC' | 'STRICT';
  requireSeb: boolean;
  blockInput: boolean;
  webcam: boolean;
  captureIntervalMs: number;
  fullscreenStrict: boolean;
  note: string;
};

type Check = { key: string; label: string; state: 'ok' | 'warn' | 'fail' | 'pending'; detail: string };

const CHIP: Record<Check['state'], string> = {
  ok: 'bg-emerald-100 text-emerald-800',
  warn: 'bg-amber-100 text-amber-800',
  fail: 'bg-rose-100 text-rose-800',
  pending: 'bg-slate-100 text-slate-600',
};
const MARK: Record<Check['state'], string> = { ok: '✓', warn: '!', fail: '✕', pending: '…' };

export default function CheckClient({
  exam, policy,
}: {
  exam: { id: number; title: string; courseTitle: string; status: string; durationMinutes: number };
  policy: Policy;
}) {
  const router = useRouter();
  const [checks, setChecks] = useState<Check[]>([]);
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [starting, setStarting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const upsert = useCallback((c: Check) => {
    setChecks(list => {
      const i = list.findIndex(x => x.key === c.key);
      if (i === -1) return [...list, c];
      const copy = [...list];
      copy[i] = c;
      return copy;
    });
  }, []);

  // ── بررسی‌های دستگاه (سمت کلاینت؛ هیچ‌کدام «قفل» نیست، فقط آگاهی) ──
  useEffect(() => {
    const ua = navigator.userAgent;
    const isSeb = /SafeExamBrowser/i.test(ua);
    if (policy.requireSeb) {
      upsert({
        key: 'seb', label: 'اجرای آزمون داخل Safe Exam Browser',
        state: isSeb ? 'ok' : 'fail',
        detail: isSeb
          ? 'این صفحه داخل SEB باز شده است؛ قفل مرورگر فعال است.'
          : 'این صفحه در مرورگر عادی باز شده است. تا فایل کانفیگ را در SEB باز نکنید، پاسخ‌ها ذخیره نمی‌شوند (سرور ۴۰۳ می‌دهد).',
      });
    } else {
      upsert({
        key: 'seb', label: 'قفل مرورگر',
        state: 'warn',
        detail: policy.level === 'BASIC'
          ? 'این آزمون قفل سخت ندارد؛ کپی/چسباندن بسته است و ترک صفحه ثبت می‌شود.'
          : 'این آزمون بدون قفل است؛ فقط زمان و ذخیرهٔ خودکار فعال است.',
      });
    }

    const extended = Boolean((window.screen as unknown as { isExtended?: boolean }).isExtended);
    upsert({
      key: 'screen', label: 'تک‌نمایشگر بودن',
      state: extended ? (policy.level === 'STRICT' ? 'fail' : 'warn') : 'ok',
      detail: extended
        ? 'نمایشگر دوم شناسایی شد. در آزمون رسمی باید فقط یک نمایشگر فعال باشد.'
        : 'یک نمایشگر فعال است.',
    });

    upsert({
      key: 'fullscreen', label: 'پشتیبانی تمام‌صفحه',
      state: document.fullscreenEnabled ? 'ok' : 'warn',
      detail: document.fullscreenEnabled
        ? 'مرورگر تمام‌صفحه را پشتیبانی می‌کند.'
        : 'تمام‌صفحه در این مرورگر ممکن نیست؛ خروج از تمرکز ثبت می‌شود.',
    });

    upsert({
      key: 'storage', label: 'حافظهٔ محلی (بافر آفلاین)',
      state: (() => { try { localStorage.setItem('oe-probe', '1'); localStorage.removeItem('oe-probe'); return 'ok'; } catch { return 'fail'; } })(),
      detail: 'برای ذخیرهٔ موقت پاسخ‌ها هنگام قطعی شبکه لازم است.',
    });
  }, [policy.level, policy.requireSeb, upsert]);

  useEffect(() => () => {
    streamRef.current?.getTracks().forEach(t => t.stop());
  }, []);

  const testCamera = async () => {
    setCameraError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 }, audio: false });
      streamRef.current?.getTracks().forEach(t => t.stop());
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      setCameraOn(true);
      upsert({ key: 'camera', label: 'دسترسی وب‌کم', state: 'ok', detail: 'دوربین فعال شد. تصویر خود را می‌بینید؟' });
    } catch (e) {
      setCameraOn(false);
      const msg = e instanceof Error ? e.message : 'دسترسی به دوربین ممکن نشد.';
      setCameraError(msg);
      upsert({ key: 'camera', label: 'دسترسی وب‌کم', state: 'fail', detail: 'مرورگر اجازهٔ دوربین نداد. در SEB باید دسترسی دوربین را تأیید کنید.' });
    }
  };

  const startExam = async () => {
    setStarting(true);
    setToast(null);
    try {
      const res = await fetch('/api/exam/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ examId: exam.id }),
      });
      const d = await res.json();
      if (d.ok) {
        router.push(`/student/online-exams/attempt/${d.attemptId}`);
        return;
      }
      setToast((d.error ?? 'شروع آزمون انجام نشد.') + (d.nextStep ? ` ${d.nextStep}` : '')); 
    } catch {
      setToast('ارتباط با سامانه برقرار نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.');
    } finally {
      setStarting(false);
    }
  };

  const blocked = policy.requireSeb && checks.find(c => c.key === 'seb')?.state !== 'ok';
  const needConsent = policy.webcam && !consent;

  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4 pb-16" dir="rtl">
      <div>
        <Link prefetch={false} href="/student/online-exams" className="text-2xs text-slate-500 hover:underline">← آزمون‌ها</Link>
        <h1 className="mt-1 text-lg font-black text-slate-900">{exam.title}</h1>
        <p className="text-2xs text-slate-500">
          {exam.courseTitle} · {exam.durationMinutes} دقیقه · سطح نظارت: <b>{policy.level}</b>
        </p>
      </div>

      <div className={`rounded-xl border p-3 text-xs ${
        policy.level === 'STRICT' ? 'border-rose-300 bg-rose-50 text-rose-900'
          : policy.level === 'BASIC' ? 'border-amber-300 bg-amber-50 text-amber-900'
            : 'border-slate-300 bg-slate-50 text-slate-700'
      }`}>
        <b>قرارداد نظارتی این آزمون:</b> {policy.note}
      </div>

      {policy.requireSeb && (
        <div className="rounded-2xl border border-indigo-300 bg-indigo-50 p-3 text-xs text-indigo-900">
          <b>۱) فایل کانفیگ را دانلود کنید</b>
          <p className="mt-1 text-2xs">
            فایل را باز کنید تا SEB اجرا شود. داخل SEB با همان نام کاربری وارد شوید و به همین آزمون برگردید.
            اگر فایل را باز کرده‌اید ولی هنوز این صفحه را می‌بینید، یعنی در پنجرهٔ SEB نیستید.
          </p>
          <a href={`/api/exam/seb-config?exam=${exam.id}`}
            className="mt-2 inline-block rounded-lg bg-indigo-700 px-3 py-2 text-2xs font-bold text-white">
            دانلود فایل SEB
          </a>
        </div>
      )}

      <div className="rounded-2xl border border-slate-200 bg-white p-3">
        <h2 className="text-sm font-black text-slate-900">۲) بررسی دستگاه</h2>
        <ul className="mt-2 space-y-1.5">
          {checks.map(c => (
            <li key={c.key} className="flex items-start gap-2 rounded-lg border border-slate-100 p-2 text-2xs">
              <span className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-bold ${CHIP[c.state]}`}>
                {MARK[c.state]}
              </span>
              <div>
                <div className="font-bold text-slate-800">{c.label}</div>
                <div className="text-slate-600">{c.detail}</div>
              </div>
            </li>
          ))}
        </ul>
      </div>

      {policy.webcam && (
        <div className="rounded-2xl border border-slate-200 bg-white p-3">
          <h2 className="text-sm font-black text-slate-900">۳) وب‌کم و رضایت‌نامه</h2>
          <p className="mt-1 text-2xs text-slate-600">
            این آزمون در سطح نظارت سخت برگزار می‌شود. در طول آزمون هر ۶۰ تا ۱۲۰ ثانیه (و هنگام رخداد)
            یک تصویر کم‌حجم از شما ثبت می‌شود. تصاویر فقط برای مراقب/آموزش قابل مشاهده است، پس از
            <b> ۳۰ روز </b> به‌صورت خودکار حذف می‌شود و هیچ تحلیل خودکار چهره‌ای روی آن انجام نمی‌شود.
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button onClick={() => void testCamera()}
              className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-2xs font-bold text-slate-700">
              {cameraOn ? 'تست دوبارهٔ دوربین' : 'تست دوربین'}
            </button>
            <span className="text-2xs text-slate-500">اگر تصویر نمی‌بینید، دسترسی دوربین را در مرورگر/SEB اجازه دهید.</span>
          </div>
          <video ref={videoRef} muted playsInline className={`mt-2 h-32 w-44 rounded-lg bg-slate-900 object-cover ${cameraOn ? '' : 'hidden'}`} />
          {cameraError && <p className="mt-1 text-2xs text-rose-700">{cameraError}</p>}
          <label className="mt-3 flex items-start gap-2 text-2xs text-slate-800">
            <input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} className="mt-0.5" />
            <span>
              رضایت می‌دهم در طول آزمون تصویر وب‌کم من به‌صورت دوره‌ای ثبت شود و فقط برای بررسی تخلف استفاده شود.
              می‌دانم رد کردن دسترسی دوربین به‌معنی ثبت رخداد و بررسی توسط مراقب است.
            </span>
          </label>
        </div>
      )}

      {toast && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">{toast}</div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => void startExam()} disabled={starting || blocked || needConsent}
          className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-40">
          {starting ? 'در حال شروع…' : 'شروع آزمون'}
        </button>
        {blocked && <span className="text-2xs text-rose-700">ابتدا آزمون را داخل SEB باز کنید.</span>}
        {!blocked && needConsent && <span className="text-2xs text-amber-700">برای شروع، رضایت وب‌کم لازم است.</span>}
      </div>

      <p className="text-3xs text-slate-400">
        نکتهٔ صادقانه: در مرورگر عادی، بلاک کپی/راست‌کلیک «بازدارنده» است نه قفل سیستمی؛ فقط SEB می‌تواند
        این‌ها را در سطح سیستم‌عامل ببندد. ملاک نهایی، اعتبارسنجی سمت سرور و بازبینی مراقب است.
      </p>
    </div>
  );
}
