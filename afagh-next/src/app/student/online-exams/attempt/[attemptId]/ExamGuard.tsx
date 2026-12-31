'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { eventLabel } from '@/lib/online-exam-integrity';

/**
 * نگهبان سمت مرورگر در حین اجرای آزمون.
 *
 * ═══ چه چیزی هست و چه چیزی نیست ═══
 * این کامپوننت «بازدارنده» است، نه قفل سیستمی. یک صفحهٔ وب نمی‌تواند
 * Ctrl+C را در سطح سیستم‌عامل ببندد؛ فقط SEB می‌تواند. پس:
 *   · در `BASIC`/`STRICT` کپی/برش/چسباندن/راست‌کلیک/چاپ/ابزار توسعه را
 *     می‌بندیم و **هر تلاش را رخداد می‌کنیم** (مدرک، نه ادعا).
 *   · در `STRICT` ملاک امنیتی، هدرهای SEB در سرور است؛ این‌جا فقط UI.
 *
 * ═══ حریم خصوصی وب‌کم ═══
 * تصویر فقط با رضایت ثبت‌شده (`consent`) گرفته می‌شود، کم‌حجم (۶۴۰×۴۸۰،
 * JPEG ۰٫۶)، هر ۶۰–۱۲۰ ثانیه و هنگام رخداد. هیچ تحلیلی روی تصویر انجام
 * نمی‌شود؛ فقط به MinIO می‌رود و پس از ۳۰ روز پاک می‌شود.
 */

type Policy = {
  level: 'NONE' | 'BASIC' | 'STRICT';
  blockInput: boolean;
  webcam: boolean;
  captureIntervalMs: number;
  fullscreenStrict: boolean;
};

const THROTTLE_MS = 4_000;

/** هش دستگاه — بدون کتابخانهٔ خارجی؛ fallback غیررمزنگاری برای بافت ناامن. */
async function deviceHash(): Promise<string> {
  const material = [
    navigator.userAgent,
    `${window.screen.width}x${window.screen.height}`,
    String(window.screen.colorDepth),
    Intl.DateTimeFormat().resolvedOptions().timeZone ?? '',
    String(navigator.hardwareConcurrency ?? 0),
  ].join('|');

  try {
    if (crypto?.subtle) {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(material));
      return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
    }
  } catch { /* بافت ناامن */ }

  // FNV-1a 32-bit تکرارشده — فقط برای پیوند دادن رخدادهای همان دستگاه.
  let h1 = 2166136261;
  let h2 = 2166136261 ^ 0x9e3779b9;
  for (let i = 0; i < material.length; i++) {
    const c = material.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 16777619) >>> 0;
  }
  return (h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')).padEnd(32, '0').slice(0, 32);
}

export default function ExamGuard({
  attemptId, policy, consent, children,
}: {
  attemptId: number;
  policy: Policy;
  consent: boolean;
  children: ReactNode;
}) {
  const [notice, setNotice] = useState<string | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [camState, setCamState] = useState<'off' | 'on' | 'denied'>('off');
  const [fullscreen, setFullscreen] = useState(false);

  const deviceRef = useRef<string | null>(null);
  const lastSent = useRef<Map<string, number>>(new Map());
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const aliveRef = useRef(true);
  /** رد وب‌کم فقط یک‌بار در هر تلاش ثبت شود؛ در غیر این صورت چرخهٔ
   *  off ↔ denied افکت را تکرار و صدها رخداد HIGH می‌ساخت. */
  const webcamDeniedRef = useRef(false);

  // صف تلاش مجدد رخدادها: در برابر ۴۲۹ و قطعی شبکه رخدادها از دست نمی‌روند و
  // به‌جای سیلِ تکرار فوری، با مهلتِ Retry-After دوباره فرستاده می‌شوند.
  const eventQueueRef = useRef<{ type: string; payload?: Record<string, unknown> }[]>([]);
  const eventSendingRef = useRef(false);
  const eventRetryTimerRef = useRef<number | null>(null);
  const retryDelayMsRef = useRef(5_000);

  const drainEventQueue: () => Promise<void> = useCallback(async () => {
    if (eventSendingRef.current || eventQueueRef.current.length === 0) return;
    if (eventRetryTimerRef.current) {
      window.clearTimeout(eventRetryTimerRef.current);
      eventRetryTimerRef.current = null;
    }
    const batch = eventQueueRef.current.slice(0, 20);
    eventSendingRef.current = true;
    let delayMs = 0;
    try {
      const res = await fetch(`/api/exam/attempt/${attemptId}/events`, {
        method: 'POST',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events: batch }),
      });
      if (res.status === 429 || res.status >= 500) {
        let ra = Number(res.headers.get('retry-after') ?? 0);
        try {
          const j = await res.clone().json();
          if (typeof j?.retryAfterSec === 'number') ra = j.retryAfterSec;
        } catch { /* بدنهٔ JSON نیست */ }
        delayMs = ra > 0 ? Math.min(60_000, Math.max(3_000, ra * 1000)) : retryDelayMsRef.current;
        retryDelayMsRef.current = Math.min(60_000, retryDelayMsRef.current * 2);
      } else {
        // ۲۰۰ (پذیرفته) یا ۴۰۰ (نامعتبر — حذف بستهٔ خراب تا صف مسدود نشود)
        eventQueueRef.current.splice(0, batch.length);
        retryDelayMsRef.current = 5_000;
        if (eventQueueRef.current.length > 0 && res.status !== 400) {
          window.setTimeout(() => { void drainEventQueue(); }, 100);
        }
      }
    } catch {
      delayMs = retryDelayMsRef.current;
      retryDelayMsRef.current = Math.min(60_000, retryDelayMsRef.current * 2);
    } finally {
      eventSendingRef.current = false;
      if (delayMs > 0 && eventQueueRef.current.length > 0) {
        eventRetryTimerRef.current = window.setTimeout(() => {
          eventRetryTimerRef.current = null;
          void drainEventQueue();
        }, delayMs);
      }
    }
  }, [attemptId]);

  const postEvents = useCallback(async (events: { type: string; payload?: Record<string, unknown> }[]) => {
    if (events.length === 0) return;
    eventQueueRef.current.push(...events.slice(0, 20));
    if (eventQueueRef.current.length > 200) {
      // سقف حافظهٔ صف — قدیمی‌ترین رخدادهای کم‌اهمیت در سیل بی‌نهایت حذف می‌شوند
      eventQueueRef.current.splice(0, eventQueueRef.current.length - 200);
    }
    void drainEventQueue();
  }, [drainEventQueue]);

  const capture = useCallback(async (trigger: 'PERIODIC' | 'EVENT') => {
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!video || !stream || video.readyState < 2) return;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 480;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>(res => canvas.toBlob(res, 'image/jpeg', 0.6));
      if (!blob || !aliveRef.current) return;
      const fd = new FormData();
      fd.append('file', new File([blob], 'snapshot.jpg', { type: 'image/jpeg' }));
      fd.append('trigger', trigger);
      await fetch(`/api/exam/attempt/${attemptId}/webcam`, { method: 'POST', body: fd });
    } catch { /* شبکهٔ لحظه‌ای */ }
  }, [attemptId]);

  const emit = useCallback(async (type: string, opts: { throttle?: boolean; payload?: Record<string, unknown> } = {}) => {
    const now = Date.now();
    const last = lastSent.current.get(type) ?? 0;
    if (opts.throttle !== false && now - last < THROTTLE_MS) return;
    lastSent.current.set(type, now);

    if (!deviceRef.current) deviceRef.current = await deviceHash();
    void postEvents([{ type, payload: { ...opts.payload, deviceHash: deviceRef.current } }]);
    setCounts(c => ({ ...c, [type]: (c[type] ?? 0) + 1 }));
    setNotice(eventLabel(type));

    // رخداد مهم = یک عکس هم بگیر (اگر وب‌کم فعال است)
    if (policy.webcam && consent && camState === 'on' && ['FULLSCREEN_EXIT', 'TAB_BLUR', 'EXTENDED_DISPLAY', 'DEVICE_CHANGE'].includes(type)) {
      void capture('EVENT');
    }
  }, [camState, capture, consent, policy.webcam, postEvents]);

  // ── قید دستگاه در اولین فرصت ──
  useEffect(() => {
    aliveRef.current = true;
    void deviceHash().then(h => { deviceRef.current = h; }).catch(() => undefined);
    const flushHidden = () => {
      if (document.visibilityState === 'hidden') void drainEventQueue();
    };
    document.addEventListener('visibilitychange', flushHidden);
    return () => {
      aliveRef.current = false;
      document.removeEventListener('visibilitychange', flushHidden);
      if (eventRetryTimerRef.current) window.clearTimeout(eventRetryTimerRef.current);
    };
  }, [drainEventQueue]);

  // ── بلاک ورودی ──
  useEffect(() => {
    if (!policy.blockInput) return;
    const blocked = ['copy', 'cut', 'paste', 'contextmenu', 'selectstart', 'dragstart', 'print'];
    const map: Record<string, string> = {
      copy: 'COPY_ATTEMPT', cut: 'CUT_ATTEMPT', paste: 'PASTE_ATTEMPT',
      contextmenu: 'CONTEXT_MENU', selectstart: 'SELECT_ATTEMPT', dragstart: 'DRAG_ATTEMPT',
      print: 'PRINT_ATTEMPT',
    };
    const onBlocked = (e: Event) => {
      // انتخاب متن و جابه‌جایی مکان‌نما داخل پاسخ خود دانشجو باید آزاد بماند،
      // وگرنه ویرایش پاسخ تشریحی عملاً غیرممکن می‌شود. کپی/چسباندن بسته است.
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      const inField = tag === 'textarea' || tag === 'input';
      if (inField && (e.type === 'selectstart' || e.type === 'dragstart')) return;
      e.preventDefault();
      const type = map[e.type];
      if (type) void emit(type);
    };
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && ['c', 'v', 'x', 'p', 's', 'u', 'a'].includes(k)) {
        // Ctrl+A و انتخاب در textarea برای ویرایش پاسخ لازم است.
        const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
        const inField = tag === 'textarea' || tag === 'input';
        if (!(inField && (k === 'a' || k === 'c'))) {
          e.preventDefault();
          void emit(k === 'c' ? 'COPY_ATTEMPT' : k === 'v' ? 'PASTE_ATTEMPT' : k === 'x' ? 'CUT_ATTEMPT' : 'PRINT_ATTEMPT');
        }
        return;
      }
      if (e.key === 'F12' || (mod && e.shiftKey && ['i', 'j', 'c'].includes(k))) {
        e.preventDefault();
        void emit('DEVTOOLS_HINT');
      }
    };
    for (const t of blocked) document.addEventListener(t, onBlocked, { capture: true });
    window.addEventListener('keydown', onKey, { capture: true });
    return () => {
      for (const t of blocked) document.removeEventListener(t, onBlocked, { capture: true } as EventListenerOptions);
      window.removeEventListener('keydown', onKey, { capture: true });
    };
  }, [emit, policy.blockInput]);

  // ── تمرکز/تب/تمام‌صفحه/نمایشگر دوم ──
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'hidden') void emit('TAB_BLUR');
    };
    const onBlur = () => void emit('WINDOW_BLUR');
    const onFs = () => {
      const isFs = Boolean(document.fullscreenElement);
      setFullscreen(isFs);
      if (!isFs) void emit('FULLSCREEN_EXIT', { throttle: true });
    };
    const screenTimer = window.setInterval(() => {
      const extended = Boolean((window.screen as unknown as { isExtended?: boolean }).isExtended);
      if (extended) void emit('EXTENDED_DISPLAY');
    }, 30_000);

    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('blur', onBlur);
    document.addEventListener('fullscreenchange', onFs);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('fullscreenchange', onFs);
      window.clearInterval(screenTimer);
    };
  }, [emit]);

  // ── وب‌کم ──
  useEffect(() => {
    if (!policy.webcam || !consent) return;
    let cancelled = false;

    const start = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { width: 640, height: 480, frameRate: 10 }, audio: false,
        });
        if (cancelled) { stream.getTracks().forEach(t => t.stop()); return; }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        setCamState('on');
        void capture('PERIODIC');
      } catch {
        setCamState('denied');
        if (!webcamDeniedRef.current) {
          webcamDeniedRef.current = true;
          void emit('WEBCAM_DENIED', { throttle: false });
        }
      }
    };

    const loop = () => {
      if (!aliveRef.current) return;
      // ۶۰ تا ۱۲۰ ثانیه (یا بر اساس تنظیم آزمون) — تصادفی، تا قابل پیش‌بینی نباشد.
      const base = Math.max(30_000, policy.captureIntervalMs);
      const delay = base + Math.random() * base;
      timerRef.current = window.setTimeout(() => {
        void capture('PERIODIC');
        loop();
      }, delay);
    };

    void start().then(loop);
    return () => {
      cancelled = true;
      if (timerRef.current) window.clearTimeout(timerRef.current);
      streamRef.current?.getTracks().forEach(t => t.stop());
      streamRef.current = null;
      // عمداً setCamState('off') در پاک‌سازی نیست: هر بار که افکت به‌خاطر
      // تغییر emit دوباره اجرا میشد، off → denied چرخه و رخداد تکراری می‌ساخت.
    };
  }, [capture, consent, emit, policy.captureIntervalMs, policy.webcam]);

  const enterFullscreen = async () => {
    try { await document.documentElement.requestFullscreen(); } catch { /* برخی مرورگرها نمی‌دهند */ }
  };

  const totalEvents = useMemo(() => Object.values(counts).reduce((a, b) => a + b, 0), [counts]);

  return (
    <div className={policy.blockInput ? 'select-none' : undefined}>
      <video ref={videoRef} muted playsInline className="hidden" />

      {notice && (
        <div className="fixed inset-x-0 top-0 z-40 flex items-center justify-between gap-2 bg-amber-500/95 px-3 py-1.5 text-sm font-bold text-white">
          <span>رخداد ثبت شد: {notice} — این مورد در گزارش مراقب دیده می‌شود.</span>
          <button onClick={() => setNotice(null)} className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg px-3 py-1 text-base" aria-label="بستن اعلان">×</button>
        </div>
      )}

      {/* P0-E1: بلور پسزمینه از نوار نظارت حذف شد (لگ رندر در موبایل)؛ متن ≥۱۴px */}
      <div className="fixed inset-x-0 bottom-0 z-30 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white/95 px-3 py-1.5 text-sm text-slate-600">
        <span>
          نظارت: <b>{policy.level}</b>
          {policy.blockInput && ' · کپی/راست‌کلیک/چاپ بسته'}
          {policy.webcam && ` · وب‌کم ${camState === 'on' ? 'فعال' : camState === 'denied' ? 'بدون دسترسی' : 'در انتظار'}`}
          {totalEvents > 0 && ` · ${totalEvents} رخداد در این نشست`}
        </span>
        <span className="flex items-center gap-2">
          {policy.fullscreenStrict && !fullscreen && (
            <button onClick={() => void enterFullscreen()} className="inline-flex min-h-[44px] items-center rounded border border-slate-300 px-3 py-1.5 font-bold">
              تمام‌صفحه
            </button>
          )}
          {camState === 'denied' && <span className="text-rose-700">دوربین در دسترس نیست — مراقب مطلع شد.</span>}
        </span>
      </div>

      {/* pb-16: جای نوار نظارت پایین (~56px با دکمهٔ تمام‌صفحهٔ 44px) تا
          پایین محتوا زیر نوار پنهان نشود (P0-2/P0-3 موبایل) */}
      <div className="pb-16">{children}</div>
    </div>
  );
}
