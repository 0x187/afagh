'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import PanelHero from '@/components/PanelHero';
import {
  eventLabel, RISK_LABELS, riskBand, type RiskBand,
} from '@/lib/online-exam-integrity';
import { formatJalaliDateTime, formatJalaliTime } from '@/lib/calendar';
import { askConfirm } from '@/lib/ui-feedback';
import Modal from '@/components/ui/Modal';

type Row = {
  attemptId: number | null; studentId: number; studentName: string; studentCode: string; attemptNo: number; status: string;
  lockdownLevel: string; startedAt: string | null; expiresAt: string | null; submittedAt: string | null;
  lastHeartbeatAt: string | null; heartbeatAgeMs: number | null; online: boolean;
  answered: number; total: number; integrity: number; hardEvents: number; sebMismatchCount: number;
  webcamShots: number; webcamConsent: boolean; extendedMinutes: number; extraTimePercent: number;
  score: number | null; percentage: number | null; voidReason: string | null;
  lastEventType: string | null; lastEventAt: string | null;
};
type Incident = {
  id: number; attemptId: number; studentName: string; type: string; description: string | null;
  status: string; createdAt: string; resolution: string | null;
};
type Payload = {
  ok: true; serverNow: string;
  exam: {
    id: number; title: string; status: string; lockdownLevel: string; webcamRequired: boolean;
    courseCode: string; courseTitle: string; groupNumber: number; enrolled: number;
  };
  rows: Row[]; incidents: Incident[];
  summary: {
    total: number; notStarted: number; inProgress: number; online: number; submitted: number; voided: number;
    hardEvents: number; openIncidents: number;
  };
};

const STATUS_LABELS: Record<string, string> = {
  NOT_STARTED: 'شروع نکرده',
  IN_PROGRESS: 'در حال اجرا', SUBMITTED: 'ارسال‌شده', GRADING: 'در تصحیح',
  GRADED: 'تصحیح‌شده', PUBLISHED: 'منتشرشده', VOIDED: 'ابطال‌شده', CREATED: 'ایجادشده',
};
const LOCKDOWN_LABELS_FA: Record<string, string> = {
  NONE: 'بدون قفل مرورگر', BASIC: 'قفل پایه', STRICT: 'قفل سخت‌گیرانه (مرورگر امن)',
};
const INCIDENT_LABELS: Record<string, string> = {
  SEB_MISMATCH: 'ناهم‌خوانی SEB', DEVICE_CHANGE: 'تغییر دستگاه', EXTENDED_DISPLAY: 'نمایشگر دوم',
  WEBCAM_DENIED: 'رد وب‌کم', TAB_SWITCH: 'جابه‌جایی تب', IDENTITY_DOUBT: 'تردید هویت',
  MULTI_SESSION: 'نشست هم‌زمان', OTHER: 'سایر',
};
const RISK_CLASS: Record<RiskBand, string> = {
  CLEAN: 'bg-emerald-100 text-emerald-800',
  WATCH: 'bg-amber-100 text-amber-800',
  SUSPECT: 'bg-orange-100 text-orange-800',
  CRITICAL: 'bg-rose-100 text-rose-800',
};

const fmtClock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
};

const ago = (ms: number | null) => {
  if (ms == null) return '—';
  if (ms < 60_000) return `${Math.round(ms / 1000)} ثانیه پیش`;
  return `${Math.round(ms / 60_000)} دقیقه پیش`;
};

export default function MonitorClient({ examId, initial, canManageExtraTime }: { examId: number; initial: Payload; canManageExtraTime?: boolean }) {
  const [data, setData] = useState<Payload>(initial);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [quitPassword, setQuitPassword] = useState<{ attemptId: number; value: string } | null>(null);
  const [shots, setShots] = useState<{ attemptId: number; name: string; items: { id: number; at: string; url: string; trigger: string }[] } | null>(null);
  const [selected, setSelected] = useState<Row | null>(null);
  const [incidentFor, setIncidentFor] = useState<Row | null>(null);
  const [incidentType, setIncidentType] = useState('IDENTITY_DOUBT');
  const [incidentDesc, setIncidentDesc] = useState('');
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [filter, setFilter] = useState<'ALL' | 'IN_PROGRESS' | 'NOT_STARTED' | 'DONE'>('ALL');
  const offsetRef = useRef(0);
  const pollRef = useRef<number | null>(null);

  const apply = useCallback((p: Payload) => {
    setData(p);
    offsetRef.current = new Date(p.serverNow).getTime() - Date.now();
    setNow(Date.now());
  }, []);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/online-exams/${examId}/monitor`, { cache: 'no-store' });
      const d = await res.json();
      if (d.ok) apply(d as Payload);
      else setToast(d.error ?? 'تازه‌سازی ناموفق بود.');
    } catch { /* شبکهٔ لحظه‌ای */ }
  }, [examId, apply]);

  // تازه‌سازی خودکار + ساعت محلی هم‌تراز با سرور
  useEffect(() => {
    pollRef.current = window.setInterval(() => { void refresh(); }, 5000);
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
      window.clearInterval(t);
    };
  }, [refresh]);

  const serverNow = now + offsetRef.current;

  const act = async (body: Record<string, unknown>, okMsg?: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/online-exams/${examId}/monitor`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const d = await res.json();
      if (!d.ok) { setToast(d.error ?? 'عملیات ناموفق بود.'); return null; }
      setToast(okMsg ?? d.message ?? 'انجام شد.');
      await refresh();
      return d;
    } catch {
      setToast('ارتباط با سامانه برقرار نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const rows = useMemo(() => {
    let list = data.rows;
    if (onlyIssues) list = list.filter(r => r.integrity < 85 || r.hardEvents > 0 || r.sebMismatchCount > 0);
    if (filter === 'IN_PROGRESS') list = list.filter(r => r.status === 'IN_PROGRESS');
    if (filter === 'NOT_STARTED') list = list.filter(r => r.status === 'NOT_STARTED');
    if (filter === 'DONE') list = list.filter(r => ['SUBMITTED', 'GRADING', 'GRADED', 'PUBLISHED', 'VOIDED'].includes(r.status));
    return list;
  }, [data.rows, onlyIssues, filter]);

  const onExtendAll = async () => {
    const raw = window.prompt('چند دقیقه به کل آزمون اضافه شود؟ (۱ تا ۱۲۰)\nهمهٔ تلاشهای در جریان و پنجرهٔ آزمون تمدید میشود.', '10');
    const minutes = Number(raw);
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 120) return;
    const ok = await askConfirm({
      title: 'تمدید همگانی',
      body: `تمدید ${minutes} دقیقه‌ای برای همهٔ تلاشهای در جریان؟`,
      confirmText: 'تمدید',
      danger: true,
    });
    if (!ok) return;
    void act({ action: 'EXTEND_ALL', minutes }, `${minutes} دقیقه به کل آزمون اضافه شد.`);
  };

  const openShots = async (row: Row) => {
    if (row.attemptId == null) return;
    const attemptId: number = row.attemptId;
    setSelected(row);
    setShots({ attemptId, name: row.studentName, items: [] });
    try {
      const res = await fetch(`/api/admin/online-exams/${examId}/monitor?attemptId=${attemptId}`, { cache: 'no-store' });
      const d = await res.json();
      if (d.ok) setShots({ attemptId, name: row.studentName, items: d.shots ?? [] });
      else setToast(d.error ?? 'خواندن تصاویر ناموفق بود.');
    } catch { setToast('خواندن تصاویر ناموفق بود.'); }
  };

  const onVoid = async (row: Row) => {
    if (row.attemptId == null) return;
    const reason = window.prompt(`دلیل ابطال تلاش «${row.studentName}»؟\n(در گزارش و ممیزی ثبت می‌شود.)`);
    if (!reason || reason.trim().length < 3) return;
    const ok = await askConfirm({
      title: 'ابطال تلاش',
      body: `ابطال تلاش «${row.studentName}» قطعی است و نتیجهٔ آزمون او باطل می‌شود. ادامه می‌دهید؟`,
      confirmText: 'ابطال',
      danger: true,
    });
    if (!ok) return;
    void act({ action: 'VOID', attemptId: row.attemptId, reason: reason.trim() }, 'تلاش ابطال شد.');
  };

  const onExtend = async (row: Row, minutes: number) => {
    if (row.attemptId == null) return;
    const ok = await askConfirm({
      title: 'تمدید زمان آزمون',
      body: `${minutes} دقیقه به زمان آزمون «${row.studentName}» اضافه شود؟`,
      confirmText: 'تمدید',
      danger: false,
    });
    if (!ok) return;
    void act({ action: 'EXTEND', attemptId: row.attemptId, minutes }, `${minutes} دقیقه اضافه شد.`);
  };

  const onExtraTime = async (row: Row) => {
    const raw = window.prompt(
      `درصد زمان اضافه برای «${row.studentName}» (۰ تا ۱۰۰ — مثلاً 25 برای ۲۵٪).\n۰ = حذف تسهیلات. از تلاش‌های بعدی اعمال می‌شود.`,
      String(row.extraTimePercent || ''),
    );
    if (raw == null) return;
    const percent = Math.trunc(Number(raw));
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
      setToast('درصد زمان اضافه باید بین ۰ تا ۱۰۰ باشد.');
      return;
    }
    const ok = await askConfirm({
      title: percent === 0 ? 'حذف تسهیلات زمان' : 'تسهیلات زمان آزمون',
      body: percent === 0
        ? `تسهیلات زمان «${row.studentName}» حذف شود؟`
        : `${percent}٪ زمان اضافه برای «${row.studentName}» ثبت شود؟ (روی تلاش‌های بعدی اعمال می‌شود)`,
      confirmText: percent === 0 ? 'حذف' : 'ثبت',
      danger: percent === 0,
    });
    if (!ok) return;
    void act({ action: 'SET_EXTRA_TIME', studentId: row.studentId, percent },
      percent === 0 ? 'تسهیلات زمان حذف شد.' : `${percent}٪ زمان اضافه ثبت شد.`);
  };

  const onForceSubmit = async (row: Row) => {
    if (row.attemptId == null) return;
    const ok = await askConfirm({
      title: 'ارسال اجباری',
      body: `ارسال اجباری آزمون «${row.studentName}»؟ پاسخ‌های ذخیره‌شده تصحیح می‌شوند و دانشجو دیگر نمی‌تواند ادامه دهد.`,
      confirmText: 'ارسال اجباری',
      danger: true,
    });
    if (!ok) return;
    void act({ action: 'FORCE_SUBMIT', attemptId: row.attemptId }, 'ارسال اجباری انجام شد.');
  };

  // نوع تخلف با نام فارسی از فهرست انتخاب می‌شود؛ کد انگلیسی فقط به‌عنوان
  // مقدار داخلی ذخیره می‌شود و هرگز در رابط کاربری نمایش داده نمی‌شود.
  const onIncident = (row: Row) => {
    if (row.attemptId == null) return;
    setIncidentType('IDENTITY_DOUBT');
    setIncidentDesc('');
    setIncidentFor(row);
  };

  const submitIncident = async () => {
    const row = incidentFor;
    if (!row?.attemptId) return;
    const ok = await askConfirm({
      title: 'ثبت تخلف',
      body: `ثبت «${INCIDENT_LABELS[incidentType] ?? incidentType}» برای «${row.studentName}»؟`,
      confirmText: 'ثبت',
      danger: true,
    });
    if (!ok) return;
    setIncidentFor(null);
    void act(
      { action: 'INCIDENT', attemptId: row.attemptId, type: incidentType, description: incidentDesc.trim() },
      'گزارش تخلف ثبت شد.',
    );
  };

  const onRotate = async (row: Row) => {
    if (row.attemptId == null) return;
    const ok = await askConfirm({
      title: 'چرخش گذرواژه خروج',
      body: `گذرواژهٔ خروج قبلی «${row.studentName}» باطل و گذرواژهٔ تازه‌ای ساخته شود؟`,
      confirmText: 'چرخش',
      danger: true,
    });
    if (!ok) return;
    const attemptId: number = row.attemptId;
    const d = await act({ action: 'ROTATE_QUIT', attemptId }, 'گذرواژهٔ خروج تازه ساخته شد.');
    if (d?.quitPassword) setQuitPassword({ attemptId, value: d.quitPassword });
  };

  const onResolve = async (inc: Incident, status: 'RESOLVED' | 'DISMISSED') => {
    const resolution = window.prompt('نتیجهٔ بررسی را بنویسید:', status === 'RESOLVED' ? 'بررسی شد؛ موردی نبود.' : 'رد شد.');
    if (!resolution || resolution.trim().length < 3) return;
    const ok = await askConfirm({
      title: 'بستن گزارش تخلف',
      body: `بستن گزارش تخلف به‌صورت «${status === 'RESOLVED' ? 'بررسی‌شده' : 'ردشده'}»؟`,
      confirmText: 'بستن',
      danger: false,
    });
    if (!ok) return;
    void act({ action: 'RESOLVE_INCIDENT', incidentId: inc.id, status, resolution: resolution.trim() }, 'گزارش بسته شد.');
  };

  /** دکمه‌های عملیاتِ هر تلاش — مشترک بین جدول دسکتاپ و کارت موبایل */
  const actionsFor = (r: Row) => {
    const hasAttempt = r.attemptId != null;
    const base = 'min-h-[44px] sm:min-h-0 rounded-lg border px-3 py-1.5 text-xs font-bold disabled:opacity-40';
    return (
      <>
        {hasAttempt && r.status === 'IN_PROGRESS' && (
          <>
            <button onClick={() => onExtend(r, 5)} disabled={busy} className={`${base} border-slate-300`}>+۵′</button>
            <button onClick={() => onExtend(r, 15)} disabled={busy} className={`${base} border-slate-300`}>+۱۵′</button>
            <button onClick={() => onForceSubmit(r)} disabled={busy}
              className={`${base} border-amber-300 bg-amber-50 text-amber-800`}>ارسال اجباری</button>
          </>
        )}
        {hasAttempt && r.status !== 'VOIDED' && r.status !== 'PUBLISHED' && (
          <button onClick={() => onVoid(r)} disabled={busy}
            className={`${base} border-rose-300 bg-rose-50 text-rose-800`}>ابطال</button>
        )}
        {hasAttempt && (
          <button onClick={() => onIncident(r)} disabled={busy} className={`${base} border-slate-300`}>تخلف</button>
        )}
        {hasAttempt && r.lockdownLevel === 'STRICT' && (
          <button onClick={() => void onRotate(r)} disabled={busy}
            className={`${base} border-indigo-300 bg-indigo-50 text-indigo-800`}>گذرواژهٔ خروج</button>
        )}
        {canManageExtraTime && (
          <button onClick={() => void onExtraTime(r)} disabled={busy}
            className={`${base} border-sky-300 bg-sky-50 text-sky-800`}>
            زمان اضافه{r.extraTimePercent > 0 ? ` (${r.extraTimePercent}٪)` : ''}
          </button>
        )}
      </>
    );
  };

  const rowFacts = (r: Row) => ({
    band: riskBand(r.integrity),
    remaining: r.expiresAt ? new Date(r.expiresAt).getTime() - serverNow : null,
    hasAttempt: r.attemptId != null,
  });

  return (
    <div className="space-y-4" dir="rtl">
      <PanelHero
        tone="indigo"
        icon="🛡️"
        eyebrow="آزمون آنلاین"
        title={`پایش زنده — ${data.exam.title}`}
        subtitle={`${data.exam.courseTitle} · کد درس ${data.exam.courseCode} · گروه ${data.exam.groupNumber} · تازه‌سازی هر ۵ ثانیه · آخرین دریافت ${formatJalaliTime(now)}`}
        chips={
          <>
            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-2xs font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">قفل: {LOCKDOWN_LABELS_FA[data.exam.lockdownLevel] ?? data.exam.lockdownLevel}</span>
            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-2xs font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">{data.exam.status}</span>
            {data.exam.webcamRequired && <span className="rounded-full bg-indigo-100 px-2.5 py-1 text-2xs font-bold text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-200">وب‌کم</span>}
            <Link prefetch={false} href={`/admin/online-exams/${examId}`} className="rounded-full bg-indigo-50 px-2.5 py-1 text-2xs font-bold text-indigo-800 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:text-indigo-200">← سازندهٔ آزمون</Link>
          </>
        }
        stats={[
          { label: 'ثبت‌نامی', value: data.exam.enrolled.toLocaleString('fa-IR'), tone: 'text-slate-900 dark:text-slate-100' },
          { label: 'در حال اجرا', value: data.summary.inProgress.toLocaleString('fa-IR'), tone: 'text-sky-700 dark:text-sky-300' },
          { label: 'آنلاین', value: data.summary.online.toLocaleString('fa-IR'), tone: 'text-emerald-700 dark:text-emerald-300' },
          { label: 'ارسال‌شده', value: data.summary.submitted.toLocaleString('fa-IR'), tone: 'text-slate-700 dark:text-slate-200' },
        ]}
      >
        <div className="flex flex-wrap gap-2">
          <button onClick={onExtendAll} disabled={busy} className="min-h-[44px] rounded-xl bg-indigo-700 px-3.5 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-indigo-800 disabled:opacity-50" title="تمدید زمان برای همهٔ تلاش‌های در جریان + پنجرهٔ آزمون"><span aria-hidden="true">⏱</span> تمدید کل آزمون</button>
          <select value={filter} onChange={e => setFilter(e.target.value as typeof filter)} className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
            <option value="ALL">همه ({data.summary.total})</option>
            <option value="IN_PROGRESS">در حال اجرا ({data.summary.inProgress})</option>
            <option value="NOT_STARTED">شروع نکرده ({data.summary.notStarted})</option>
            <option value="DONE">تمام‌شده ({data.summary.submitted + data.summary.voided})</option>
          </select>
          <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
            <input type="checkbox" checked={onlyIssues} onChange={e => setOnlyIssues(e.target.checked)} className="w-6 h-6 shrink-0 cursor-pointer" />
            فقط نیازمند بررسی
          </label>
          <button onClick={() => void refresh()} disabled={busy} className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">تازه‌سازی</button>
        </div>
      </PanelHero>

      {toast && (
        <div className="flex items-center justify-between rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <span>{toast}</span>
          <button onClick={() => setToast(null)} aria-label="بستن" className="min-h-[44px] min-w-[44px] shrink-0 font-bold">×</button>
        </div>
      )}

      {/* گذرواژهٔ خروج — یک‌بار نمایش */}
      {quitPassword && (
        <div className="rounded-xl border border-indigo-300 bg-indigo-50 p-3 text-xs text-indigo-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <b>گذرواژهٔ خروج SEB برای تلاش #{quitPassword.attemptId}</b>
              <div className="mt-1 font-mono text-lg tracking-widest">{quitPassword.value}</div>
              <p className="mt-1 text-2xs text-indigo-700">
                این متن فقط همین حالا نمایش داده می‌شود و ذخیره نشده است. اگر گم شد، دوباره بسازید — کانفیگ قبلی دیگر معتبر نیست.
              </p>
            </div>
            <button onClick={() => setQuitPassword(null)} className="min-h-[44px] rounded-lg border border-indigo-300 bg-white px-3 py-1.5 text-xs font-bold">
              بستن
            </button>
          </div>
        </div>
      )}

      {/* آمار تکمیلی */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { k: 'شروع نکرده', v: data.summary.notStarted, c: data.summary.notStarted > 0 ? 'text-amber-800' : 'text-slate-700' },
          { k: 'ابطال‌شده', v: data.summary.voided, c: 'text-rose-800' },
          { k: 'رخداد سخت', v: data.summary.hardEvents, c: data.summary.hardEvents > 0 ? 'text-rose-800' : 'text-slate-700' },
          { k: 'گزارش باز', v: data.summary.openIncidents, c: data.summary.openIncidents > 0 ? 'text-amber-800' : 'text-slate-700' },
        ].map(c => (
          <div key={c.k} className="rounded-xl border border-slate-200 bg-white p-3 dark:bg-slate-900">
            <div className="text-2xs text-slate-500">{c.k}</div>
            <div className={`text-xl font-black ${c.c}`}>{c.v.toLocaleString('fa-IR')}</div>
          </div>
        ))}
      </div>

      {/* کارت‌های موبایل — جانشین جدول ۹ستونه در عرضهای باریک (≤۷۶۸px) */}
      <div className="mc-list">
        {rows.length === 0 && (
          <div className="mc-card mc-empty">تلاشی برای نمایش نیست.</div>
        )}
        {rows.map(r => {
          const { band, remaining, hasAttempt } = rowFacts(r);
          return (
            <div key={`m-${r.attemptId ?? `s${r.studentId}`}`}
              className={`mc-card ${r.status === 'VOIDED' ? 'border-rose-200 bg-rose-50/40' : r.status === 'NOT_STARTED' ? 'bg-amber-50/30' : ''}`}>
              <div className="mc-card__head">
                <div className="mc-card__head-main">
                  <div className="mc-card__title">{r.studentName || '—'}</div>
                  <div className="mc-card__subtitle">
                    {r.studentCode}{hasAttempt ? ` · تلاش ${r.attemptNo}` : ''} · ضربان: {ago(r.heartbeatAgeMs)}
                  </div>
                  {r.voidReason && <div className="mt-1 text-xs font-bold text-rose-700">ابطال: {r.voidReason}</div>}
                </div>
                <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${
                  r.online ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-700'
                }`}>
                  <span className={`inline-block h-2 w-2 rounded-full ${r.online ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                  {STATUS_LABELS[r.status] ?? r.status}
                </span>
              </div>

              <div className="mc-card__body">
                <div className="mc-field">
                  <span className="mc-field__label">زمان باقی</span>
                  <span className="mc-field__value">
                    {r.status === 'IN_PROGRESS' && remaining != null
                      ? <b className={remaining < 300_000 ? 'text-rose-700' : 'text-slate-900'}>{fmtClock(remaining)}</b>
                      : '—'}
                    {r.extendedMinutes > 0 && <span className="mr-2 text-sky-700">+{r.extendedMinutes} دقیقه</span>}
                    {r.extraTimePercent > 0 && <span className="mr-2 text-indigo-700">+{r.extraTimePercent}٪ تسهیلات</span>}
                  </span>
                </div>
                <div className="mc-field">
                  <span className="mc-field__label">پاسخ</span>
                  <span className="mc-field__value">{r.answered}/{r.total}</span>
                </div>
                <div className="mc-field">
                  <span className="mc-field__label">یکپارچگی</span>
                  <span className="mc-field__value">
                    <span className={`rounded px-1.5 py-0.5 font-bold ${RISK_CLASS[band]}`}>
                      {r.integrity} · {RISK_LABELS[band]}
                    </span>
                    {r.hardEvents > 0 && <span className="mr-1 text-rose-700">· {r.hardEvents} رخداد سخت</span>}
                  </span>
                </div>
                <div className="mc-field">
                  <span className="mc-field__label">SEB</span>
                  <span className="mc-field__value">
                    {r.lockdownLevel === 'STRICT'
                      ? (r.sebMismatchCount > 0
                        ? <b className="text-rose-700">{r.sebMismatchCount} ناهم‌خوانی</b>
                        : <span className="text-emerald-700">معتبر</span>)
                      : '—'}
                  </span>
                </div>
                <div className="mc-field">
                  <span className="mc-field__label">وب‌کم</span>
                  <span className="mc-field__value">
                    {hasAttempt && (
                      <button onClick={() => void openShots(r)} className="font-bold text-sky-700 underline">
                        {r.webcamShots} عکس
                      </button>
                    )}
                    {!r.webcamConsent && r.lockdownLevel !== 'NONE' && hasAttempt && (
                      <span className="mr-2 text-amber-700">بدون رضایت</span>
                    )}
                    {!hasAttempt && '—'}
                  </span>
                </div>
                <div className="mc-field">
                  <span className="mc-field__label">آخرین رخداد</span>
                  <span className="mc-field__value">
                    {hasAttempt && r.lastEventType ? (
                      <>{eventLabel(r.lastEventType)}{r.lastEventAt && <span className="mr-1 text-slate-500">· {formatJalaliTime(r.lastEventAt)}</span>}</>
                    ) : '—'}
                  </span>
                </div>
              </div>

              <div className="mc-card__foot">{actionsFor(r)}</div>
            </div>
          );
        })}
      </div>

      {/* جدول دسکتاپ (موبایل کارت‌های بالا را می‌بیند) */}
      <div className="mc-desktop overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full min-w-[900px] text-right text-2xs">
          <caption className="sr-only">وضعیت لحظه‌ای دانشجویان در آزمون</caption>
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th scope="col" className="p-2 font-bold">دانشجو</th>
              <th scope="col" className="p-2 font-bold">وضعیت</th>
              <th scope="col" className="p-2 font-bold">زمان</th>
              <th scope="col" className="p-2 font-bold">پاسخ</th>
              <th scope="col" className="p-2 font-bold">یکپارچگی</th>
              <th scope="col" className="p-2 font-bold">SEB</th>
              <th scope="col" className="p-2 font-bold">وب‌کم</th>
              <th scope="col" className="p-2 font-bold">آخرین رخداد</th>
              <th scope="col" className="p-2 font-bold">عملیات</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={9} className="p-6 text-center text-slate-500">تلاشی برای نمایش نیست.</td></tr>
            )}
            {rows.map(r => {
              const { band, remaining, hasAttempt } = rowFacts(r);
              return (
                <tr key={r.attemptId ?? `s${r.studentId}`} className={`border-t border-slate-100 ${r.status === 'VOIDED' ? 'bg-rose-50/40' : r.status === 'NOT_STARTED' ? 'bg-amber-50/30' : ''}`}>
                  <th scope="row" className="p-2 text-right font-normal">
                    <div className="font-bold text-slate-900">{r.studentName || '—'}</div>
                    <div className="text-slate-500">{r.studentCode}{hasAttempt ? ` · تلاش ${r.attemptNo}` : ''}</div>
                    {r.voidReason && <div className="mt-0.5 text-rose-700">ابطال: {r.voidReason}</div>}
                  </th>
                  <td className="p-2">
                    <div className="flex items-center gap-1">
                      <span className={`inline-block h-2 w-2 rounded-full ${r.online ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                      <span>{STATUS_LABELS[r.status] ?? r.status}</span>
                    </div>
                    <div className="text-slate-500">ضربان: {ago(r.heartbeatAgeMs)}</div>
                  </td>
                  <td className="p-2">
                    {r.status === 'IN_PROGRESS' && remaining != null
                      ? <span className={remaining < 300_000 ? 'font-bold text-rose-700' : 'font-bold text-slate-800'}>{fmtClock(remaining)}</span>
                      : <span className="text-slate-400">—</span>}
                    {r.extendedMinutes > 0 && <div className="text-sky-700">+{r.extendedMinutes} دقیقه</div>}
                  </td>
                  <td className="p-2">{r.answered}/{r.total}</td>
                  <td className="p-2">
                    <span className={`rounded px-1.5 py-0.5 font-bold ${RISK_CLASS[band]}`}>
                      {r.integrity} · {RISK_LABELS[band]}
                    </span>
                    {r.hardEvents > 0 && <div className="mt-0.5 text-rose-700">{r.hardEvents} رخداد سخت</div>}
                  </td>
                  <td className="p-2">
                    {r.lockdownLevel === 'STRICT'
                      ? (r.sebMismatchCount > 0
                        ? <span className="font-bold text-rose-700">{r.sebMismatchCount} ناهم‌خوانی</span>
                        : <span className="text-emerald-700">معتبر</span>)
                      : <span className="text-slate-400">—</span>}
                  </td>
                  <td className="p-2">
                    {hasAttempt && (
                      <button onClick={() => void openShots(r)} className="underline">
                        {r.webcamShots} عکس
                      </button>
                    )}
                    {!r.webcamConsent && r.lockdownLevel !== 'NONE' && hasAttempt && <div className="text-amber-700">بدون رضایت</div>}
                  </td>
                  <td className="p-2">
                    {hasAttempt && r.lastEventType ? (
                      <>
                        <div>{eventLabel(r.lastEventType)}</div>
                        <div className="text-slate-500">{r.lastEventAt ? formatJalaliTime(r.lastEventAt) : ''}</div>
                      </>
                    ) : <span className="text-slate-400">—</span>}
                  </td>
                  <td className="p-2">
                    <div className="flex flex-wrap gap-1">{actionsFor(r)}</div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* تصاویر وب‌کم */}
      {shots && (
        <div className="rounded-2xl border border-slate-200 bg-white p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="text-sm font-black text-slate-900">تصاویر وب‌کم — {shots.name}</h2>
            <button onClick={() => setShots(null)} className="min-h-[44px] px-2 text-xs font-bold text-slate-500">بستن</button>
          </div>
          {shots.items.length === 0
            ? <p className="text-sm text-slate-500">تصویری ثبت نشده (یا هنوز بارگذاری نشده) است.</p>
            : (
              <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                {shots.items.map(s => (
                  <a key={s.id} href={s.url} target="_blank" rel="noreferrer"
                    className="block overflow-hidden rounded-lg border border-slate-200 sm:w-32">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={s.url} alt={`snapshot ${s.id}`} className="h-24 w-full object-cover" />
                    <div className="bg-slate-50 px-1 py-0.5 text-xs text-slate-600">
                      {formatJalaliTime(s.at)} · {s.trigger}
                    </div>
                  </a>
                ))}
              </div>
            )}
          <p className="mt-2 text-2xs text-slate-500">
            نگهداری ۳۰ روز؛ دسترسی فقط مراقب/آموزش. هیچ تحلیل خودکار چهره انجام نمی‌شود — بازبینی انسانی است.
          </p>
        </div>
      )}

      {/* گزارش‌های تخلف */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3">
        <h2 className="mb-2 text-sm font-black text-slate-900">گزارش‌های تخلف</h2>
        {data.incidents.length === 0
          ? <p className="text-2xs text-slate-500">گزارشی ثبت نشده است.</p>
          : (
            <ul className="space-y-1.5">
              {data.incidents.map(i => (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-2 text-2xs">
                  <div>
                    <div className="font-bold text-slate-900">
                      {INCIDENT_LABELS[i.type] ?? eventLabel(i.type)} · {i.studentName} · تلاش #{i.attemptId}
                    </div>
                    <div className="text-slate-600">
                      {formatJalaliDateTime(i.createdAt)} · وضعیت: {i.status}
                      {i.description ? ` · ${i.description}` : ''}
                      {i.resolution ? ` · نتیجه: ${i.resolution}` : ''}
                    </div>
                  </div>
                  {(i.status === 'OPEN' || i.status === 'REVIEWING') && (
                    <div className="flex gap-1">
                      <button onClick={() => onResolve(i, 'RESOLVED')} disabled={busy}
                        className="min-h-[44px] sm:min-h-0 rounded border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 disabled:opacity-40">
                        بررسی شد
                      </button>
                      <button onClick={() => onResolve(i, 'DISMISSED')} disabled={busy}
                        className="min-h-[44px] sm:min-h-0 rounded border border-slate-300 px-3 py-1.5 text-xs font-bold disabled:opacity-40">
                        رد
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
      </div>

      {selected && (
        <p className="text-2xs text-slate-500">
          انتخاب فعلی: {selected.studentName} (#{selected.attemptId})
        </p>
      )}

      {/* مودال ثبت تخلف — فهرست فارسی به‌جای کدهای انگلیسی window.prompt */}
      {incidentFor && (
        <Modal open onClose={() => setIncidentFor(null)} title={`ثبت گزارش تخلف — ${incidentFor.studentName}`} dismissable={false}>
          <div className="space-y-3">
            <label className="block text-xs font-bold text-slate-700">
              نوع تخلف
              <select value={incidentType} onChange={e => setIncidentType(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-sm">
                {Object.entries(INCIDENT_LABELS).map(([code, label]) => (
                  <option key={code} value={code}>{label}</option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-bold text-slate-700">
              توضیح کوتاه (اختیاری)
              <textarea value={incidentDesc} onChange={e => setIncidentDesc(e.target.value)} rows={3}
                placeholder="جزئیاتی که مراقب ثبت کند…"
                className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-sm" />
            </label>
            <div className="flex gap-2">
              <button type="button" onClick={() => void submitIncident()} disabled={busy}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-lg bg-rose-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
                ثبت تخلف
              </button>
              <button type="button" onClick={() => setIncidentFor(null)}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-lg border border-slate-300 px-4 py-2 text-sm font-bold text-slate-700">
                انصراف
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
