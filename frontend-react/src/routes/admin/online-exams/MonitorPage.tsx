import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import PanelHero from '@/components/PanelHero';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { faDigits } from '@/lib/fa';
import {
  ATTEMPT_STATUS_FA, faDateTime, monitorData, proctorAction, webcamShots,
  type MonitorRow,
} from '@/lib/online-exam-api';

// ═══ نظارت زنده — port of admin/online-exams/[id]/monitor ═══

// نوع تخلف با نام فارسی از فهرست انتخاب می‌شود؛ کد انگلیسی فقط مقدار
// داخلی است و هرگز در رابط کاربری نمایش داده نمی‌شود.
const INCIDENT_LABELS: Record<string, string> = {
  SEB_MISMATCH: 'ناهم‌خوانی SEB', DEVICE_CHANGE: 'تغییر دستگاه', EXTENDED_DISPLAY: 'نمایشگر دوم',
  WEBCAM_DENIED: 'رد وب‌کم', TAB_SWITCH: 'جابه‌جایی تب', IDENTITY_DOUBT: 'تردید هویت',
  MULTI_SESSION: 'نشست هم‌زمان', OTHER: 'سایر',
};

export function OnlineExamMonitorPage() {
  const { id } = useParams();
  const examId = Number(id);
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [extendAll, setExtendAll] = useState('10');
  const [shotsFor, setShotsFor] = useState<number | null>(null);
  const [incidentFor, setIncidentFor] = useState<number | null>(null);
  const [incidentType, setIncidentType] = useState('IDENTITY_DOUBT');
  const [incidentDesc, setIncidentDesc] = useState('');
  const [resolveText, setResolveText] = useState<Record<number, string>>({});

  const q = useQuery({
    queryKey: ['oe-monitor', examId],
    queryFn: () => monitorData(examId),
    refetchInterval: 10000,
  });
  const shotsQ = useQuery({
    queryKey: ['oe-webcam', examId, shotsFor],
    queryFn: () => webcamShots(examId, shotsFor as number),
    enabled: shotsFor != null,
  });

  const refresh = () => void qc.invalidateQueries({ queryKey: ['oe-monitor', examId] });
  const act = async (body: Record<string, unknown>, okMsg?: string) => {
    setMsg(null);
    setBusy(true);
    try {
      const r = await proctorAction(examId, body);
      if (r.quitPassword) setMsg(`گذرواژهٔ خروج SEB (فقط همین یک‌بار): ${r.quitPassword}`);
      else if (okMsg) setMsg(okMsg);
      refresh();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const data = q.data;
  const rowActions = (r: MonitorRow) => {
    if (!r.attemptId) return null;
    const attemptId = r.attemptId;
    return (
      <div className="flex flex-wrap gap-1">
        {r.status === 'IN_PROGRESS' && (
          <>
            <Button variant="outline" size="sm" disabled={busy}
              onClick={() => void act({ action: 'EXTEND', attemptId, minutes: 10 }, '۱۰ دقیقه تمدید شد.')}>+۱۰ دقیقه</Button>
            <Button variant="outline" size="sm" disabled={busy}
              onClick={() => void act({ action: 'FORCE_SUBMIT', attemptId }, 'تلاش ثبت نهایی شد.')}>ثبت اجباری</Button>
            {data?.exam.lockdownLevel === 'STRICT' && (
              <Button variant="outline" size="sm" disabled={busy}
                onClick={() => void act({ action: 'ROTATE_QUIT', attemptId })}>گذرواژهٔ خروج</Button>
            )}
          </>
        )}
        {r.status !== 'VOIDED' && r.status !== 'PUBLISHED' && (
          <Button variant="outline" size="sm" disabled={busy} onClick={() => {
            const reason = window.prompt('دلیل ابطال تلاش؟');
            if (reason) void act({ action: 'VOID', attemptId, reason }, 'تلاش ابطال شد.');
          }}>ابطال</Button>
        )}
        <Button variant="outline" size="sm" className="min-h-[44px] sm:min-h-0" disabled={busy}
          onClick={() => { setIncidentType('IDENTITY_DOUBT'); setIncidentDesc(''); setIncidentFor(attemptId); }}>تخلف</Button>
        {r.webcamShots > 0 && (
          <Button variant="outline" size="sm" disabled={busy}
            onClick={() => setShotsFor(shotsFor === attemptId ? null : attemptId)}>
            تصاویر وب‌کم ({faDigits(r.webcamShots)})
          </Button>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <PanelHero
        tone="indigo"
        icon="🛡️"
        eyebrow="آزمون آنلاین"
        title={`پایش زنده${data ? ` — ${data.exam.title}` : ''}`}
        subtitle={data
          ? `قفل: ${data.exam.lockdownLevel} · وضعیت: ${data.exam.status}${data.exam.webcamRequired ? ' · وب‌کم' : ''} · تازه‌سازی خودکار`
          : 'در حال دریافت وضعیت آزمون…'}
        chips={(
          <>
            <Link className="rounded-full bg-indigo-50 px-2.5 py-1 text-[11px] font-bold text-indigo-800 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:text-indigo-200" to={`/admin/online-exams/${examId}`}>← سازندهٔ آزمون</Link>
            <Link className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200" to={`/admin/online-exams/${examId}/grading`}>تصحیح</Link>
            <Link className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200" to={`/admin/online-exams/${examId}/report`}>گزارش</Link>
          </>
        )}
        stats={data ? [
          { label: 'ثبت‌نامی', value: data.summary.enrolled.toLocaleString('fa-IR'), tone: 'text-slate-900 dark:text-slate-100' },
          { label: 'در حال اجرا', value: data.summary.inProgress.toLocaleString('fa-IR'), tone: 'text-sky-700 dark:text-sky-300' },
          { label: 'آنلاین', value: data.summary.online.toLocaleString('fa-IR'), tone: 'text-emerald-700 dark:text-emerald-300' },
          { label: 'ارسال‌شده', value: data.summary.submitted.toLocaleString('fa-IR'), tone: 'text-slate-700 dark:text-slate-200' },
        ] : undefined}
      >
        <Button variant="outline" className="min-h-[44px]" disabled={busy} onClick={() => refresh()}>تازه‌سازی</Button>
      </PanelHero>

      {msg && <p className="rounded-md bg-amber-50 p-3 text-sm font-bold text-amber-900">{msg}</p>}

      <Card>
        <CardContent className="flex flex-wrap items-center gap-2 p-4">
          <span className="text-sm font-black">تمدید همگانی</span>
          <Input className="w-24" inputMode="numeric" value={extendAll}
            onChange={(e) => setExtendAll(e.target.value)} />
          <span className="text-xs">دقیقه برای همهٔ تلاش‌های در حال اجرا و پایان پنجره</span>
          <Button disabled={busy} onClick={() => void act(
            { action: 'EXTEND_ALL', minutes: Number(extendAll) }, 'تمدید همگانی انجام شد.')}>
            اعمال
          </Button>
        </CardContent>
      </Card>

      {data && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            { k: 'شروع نکرده', v: data.summary.notStarted, c: data.summary.notStarted > 0 ? 'text-amber-800 dark:text-amber-300' : 'text-slate-700 dark:text-slate-200' },
            { k: 'ابطال‌شده', v: data.summary.voided, c: 'text-rose-800 dark:text-rose-300' },
            { k: 'رخداد سخت', v: data.rows.reduce((n, r) => n + r.hardEvents, 0), c: 'text-rose-800 dark:text-rose-300' },
            { k: 'گزارش باز', v: data.incidents.filter((i) => i.status === 'OPEN' || i.status === 'REVIEWING').length, c: 'text-amber-800 dark:text-amber-300' },
          ].map((c) => (
            <div key={c.k} className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500">{c.k}</div>
              <div className={`text-xl font-black ${c.c}`}>{c.v.toLocaleString('fa-IR')}</div>
            </div>
          ))}
        </div>
      )}

      {q.isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : !data || data.rows.length === 0 ? (
        <p className="rounded-md bg-muted p-4 text-sm">دانشجویی در این آزمون ثبت‌نام نشده است.</p>
      ) : (
        <>
        {/* کارت‌های موبایل — جانشین جدول در عرض‌های باریک */}
        <div className="mc-list">
          {data.rows.map((r) => (
            <div key={`m-${r.studentId}`} className="mc-card">
              <div className="mc-card__head">
                <div className="mc-card__head-main">
                  <div className="mc-card__title">{r.studentName || '—'}</div>
                  <div className="mc-card__subtitle">
                    {faDigits(r.studentCode)}{r.attemptId ? ` · تلاش ${faDigits(r.attemptNo)}` : ''} · ضربان: {faDateTime(r.lastHeartbeatAt)}
                  </div>
                </div>
                <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${
                  r.online ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'}`}>
                  <span className={`inline-block h-2 w-2 rounded-full ${r.online ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                  {ATTEMPT_STATUS_FA[r.status] ?? r.status}
                </span>
              </div>
              <div className="mc-card__body">
                <div className="mc-field">
                  <span className="mc-field__label">پاسخ</span>
                  <span className="mc-field__value">{faDigits(r.answered)}/{faDigits(r.total)}</span>
                </div>
                <div className="mc-field">
                  <span className="mc-field__label">یکپارچگی</span>
                  <span className="mc-field__value">
                    {faDigits(r.integrity)}
                    {r.hardEvents > 0 && <span className="mr-1 text-rose-700">· {faDigits(r.hardEvents)} رخداد سخت</span>}
                  </span>
                </div>
                <div className="mc-field">
                  <span className="mc-field__label">SEB</span>
                  <span className="mc-field__value">{r.sebMismatches > 0 ? `${faDigits(r.sebMismatches)} ناهم‌خوانی` : '—'}</span>
                </div>
                <div className="mc-field">
                  <span className="mc-field__label">وب‌کم</span>
                  <span className="mc-field__value">
                    {faDigits(r.webcamShots)} عکس{r.webcamConsent ? '' : ' · بدون رضایت'}
                  </span>
                </div>
                <div className="mc-field">
                  <span className="mc-field__label">نمره</span>
                  <span className="mc-field__value">
                    {r.score != null ? `${faDigits(r.score)} (${faDigits(r.percentage ?? 0)}٪)` : '—'}
                  </span>
                </div>
              </div>
              <div className="mc-card__foot">{rowActions(r)}</div>
            </div>
          ))}
        </div>
        <div className="mc-desktop overflow-auto rounded-md border">
          <table className="w-full text-xs">
            <thead className="bg-muted">
              <tr>
                <th className="p-2 text-right">دانشجو</th><th className="p-2">وضعیت</th>
                <th className="p-2">پاسخ‌ها</th><th className="p-2">یکپارچگی</th>
                <th className="p-2">رخداد سخت</th><th className="p-2">SEB</th>
                <th className="p-2">وب‌کم</th><th className="p-2">آخرین ضربان</th>
                <th className="p-2">نمره</th><th className="p-2 text-right">اقدام مراقب</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.studentId} className="border-t align-top">
                  <td className="p-2">
                    <span className="font-black">{r.studentName}</span>
                    <br /><span className="text-muted-foreground">{faDigits(r.studentCode)}</span>
                  </td>
                  <td className="p-2 text-center">
                    <span className={`rounded-full px-2 py-0.5 font-black ${
                      r.online ? 'bg-emerald-100 text-emerald-900'
                        : r.status === 'IN_PROGRESS' ? 'bg-amber-100 text-amber-900'
                          : 'bg-muted'}`}>
                      {r.online ? 'آنلاین' : ATTEMPT_STATUS_FA[r.status] ?? r.status}
                    </span>
                    {r.extendedMinutes > 0 && <div>+{faDigits(r.extendedMinutes)} دقیقه</div>}{(r.extraTimePercent ?? 0) > 0 && <div>تسهیلات {faDigits(r.extraTimePercent ?? 0)}٪</div>}<button type="button" className="underline" onClick={() => { const v = window.prompt('درصد تسهیلات زمان (۰ تا ۱۰۰؛ ۰ = حذف)', String(r.extraTimePercent ?? 0)); if (v != null) void act({ action: 'SET_EXTRA_TIME', studentId: r.studentId, extraTimePercent: Number(v) }, 'تسهیلات زمان ذخیره شد.'); }}>تسهیلات زمان</button>
                  </td>
                  <td className="p-2 text-center">{faDigits(r.answered)}/{faDigits(r.total)}</td>
                  <td className={`p-2 text-center font-black ${r.integrity < 70 ? 'text-rose-700' : ''}`}>
                    {faDigits(r.integrity)}
                  </td>
                  <td className="p-2 text-center">{faDigits(r.hardEvents)}</td>
                  <td className="p-2 text-center">{faDigits(r.sebMismatches)}</td>
                  <td className="p-2 text-center">
                    {faDigits(r.webcamShots)}{r.webcamConsent ? ' ✓' : ''}
                  </td>
                  <td className="p-2 text-center">{faDateTime(r.lastHeartbeatAt)}</td>
                  <td className="p-2 text-center">
                    {r.score != null ? `${faDigits(r.score)} (${faDigits(r.percentage ?? 0)}٪)` : '—'}
                  </td>
                  <td className="p-2">{rowActions(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}

      {incidentFor != null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" dir="rtl">
          <div className="w-full max-w-md space-y-3 rounded-2xl bg-white p-4 shadow-xl dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-black">ثبت گزارش تخلف</h2>
              <button type="button" onClick={() => setIncidentFor(null)} aria-label="بستن"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">×</button>
            </div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
              نوع تخلف
              <select className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-sm dark:border-slate-600 dark:bg-slate-800"
                value={incidentType} onChange={(e) => setIncidentType(e.target.value)}>
                {Object.entries(INCIDENT_LABELS).map(([code, label]) => (
                  <option key={code} value={code}>{label}</option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
              توضیح کوتاه (اختیاری)
              <textarea value={incidentDesc} onChange={(e) => setIncidentDesc(e.target.value)} rows={3}
                placeholder="جزئیاتی که مراقب ثبت کند…"
                className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-sm dark:border-slate-600 dark:bg-slate-800" />
            </label>
            <div className="flex gap-2">
              <Button className="min-h-[44px] flex-1" disabled={busy} onClick={() => void act(
                { action: 'INCIDENT', attemptId: incidentFor, type: incidentType, description: incidentDesc.trim() },
                'گزارش تخلف ثبت شد.').then(() => { setIncidentFor(null); setIncidentDesc(''); })}>
                ثبت تخلف
              </Button>
              <Button variant="outline" className="min-h-[44px] flex-1" onClick={() => setIncidentFor(null)}>
                انصراف
              </Button>
            </div>
          </div>
        </div>
      )}

      {shotsFor != null && (
        <Card>
          <CardContent className="space-y-2 p-4">
            <h2 className="text-sm font-black">تصاویر وب‌کم (مدرک — نگهداری ۳۰ روز)</h2>
            {shotsQ.isLoading ? <Skeleton className="h-24 w-full" /> : (
              <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                {(shotsQ.data?.shots ?? []).map((s) => (
                  <figure key={s.id} className="w-36">
                    {s.url
                      ? <img src={s.url} alt="تصویر وب‌کم" className="h-24 w-36 rounded-md object-cover" />
                      : <div className="flex h-24 w-36 items-center justify-center rounded-md bg-muted text-xs">حذف‌شده</div>}
                    <figcaption className="mt-1 text-center text-[10px] text-muted-foreground">
                      {faDateTime(s.at)} · {s.trigger}
                    </figcaption>
                  </figure>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {data && data.incidents.length > 0 && (
        <Card>
          <CardContent className="space-y-2 p-4">
            <h2 className="text-sm font-black">گزارش‌های تخلف</h2>
            {data.incidents.map((inc) => (
              <div key={inc.id} className="rounded-md border p-3 text-sm">
                <p className="font-bold">
                  {inc.studentName} ({faDigits(inc.studentCode)}) — {INCIDENT_LABELS[inc.type] ?? inc.type}
                  <span className="mr-2 rounded-full bg-muted px-2 py-0.5 text-[10px] font-black">{inc.status}</span>
                </p>
                {inc.description && <p className="mt-1 text-xs">{inc.description}</p>}
                <p className="text-xs text-muted-foreground">{faDateTime(inc.createdAt)}</p>
                {inc.resolution && <p className="mt-1 text-xs">نتیجه: {inc.resolution}</p>}
                {inc.status === 'OPEN' && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Input className="min-w-56 flex-1" placeholder="نتیجهٔ بررسی"
                      value={resolveText[inc.id] ?? ''}
                      onChange={(e) => setResolveText({ ...resolveText, [inc.id]: e.target.value })} />
                    <Button size="sm" disabled={busy} onClick={() => void act(
                      { action: 'RESOLVE_INCIDENT', incidentId: inc.id, resolution: resolveText[inc.id] ?? '', status: 'RESOLVED' },
                      'گزارش بسته شد.')}>حل‌شده</Button>
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(
                      { action: 'RESOLVE_INCIDENT', incidentId: inc.id, resolution: resolveText[inc.id] ?? '', status: 'DISMISSED' },
                      'گزارش رد شد.')}>رد گزارش</Button>
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
