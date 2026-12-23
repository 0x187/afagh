import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';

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

const INCIDENT_TYPES = [
  'SEB_MISMATCH', 'DEVICE_CHANGE', 'EXTENDED_DISPLAY', 'WEBCAM_DENIED',
  'TAB_SWITCH', 'IDENTITY_DOUBT', 'MULTI_SESSION', 'OTHER',
];

export function OnlineExamMonitorPage() {
  const { id } = useParams();
  const examId = Number(id);
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [extendAll, setExtendAll] = useState('10');
  const [shotsFor, setShotsFor] = useState<number | null>(null);
  const [incidentFor, setIncidentFor] = useState<number | null>(null);
  const [incidentType, setIncidentType] = useState('OTHER');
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
        <Button variant="outline" size="sm" disabled={busy}
          onClick={() => setIncidentFor(incidentFor === attemptId ? null : attemptId)}>گزارش تخلف</Button>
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
      <Card className="border-0 bg-gradient-to-l from-rose-900 to-slate-900 text-white">
        <CardContent className="p-5">
          <h1 className="text-base font-black">👁️ نظارت زنده{data ? ` — ${data.exam.title}` : ''}</h1>
          {data && (
            <p className="mt-1 text-xs opacity-80">
              ثبت‌نامی: {faDigits(data.summary.enrolled)} · شروع‌نشده: {faDigits(data.summary.notStarted)}
              {' · '}در حال اجرا: {faDigits(data.summary.inProgress)} (آنلاین: {faDigits(data.summary.online)})
              {' · '}ثبت‌شده: {faDigits(data.summary.submitted)} · ابطال: {faDigits(data.summary.voided)}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2 text-xs font-bold">
            <Link className="rounded-full bg-white/15 px-3 py-1" to={`/admin/online-exams/${examId}`}>تنظیمات آزمون</Link>
            <Link className="rounded-full bg-white/15 px-3 py-1" to={`/admin/online-exams/${examId}/grading`}>تصحیح</Link>
            <Link className="rounded-full bg-white/15 px-3 py-1" to={`/admin/online-exams/${examId}/report`}>گزارش</Link>
          </div>
        </CardContent>
      </Card>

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
          <Button variant="outline" disabled={busy} onClick={() => refresh()}>به‌روزرسانی</Button>
        </CardContent>
      </Card>

      {q.isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : !data || data.rows.length === 0 ? (
        <p className="rounded-md bg-muted p-4 text-sm">دانشجویی در این آزمون ثبت‌نام نشده است.</p>
      ) : (
        <div className="overflow-auto rounded-md border">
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
                    {r.extendedMinutes > 0 && <div>+{faDigits(r.extendedMinutes)} دقیقه</div>}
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
      )}

      {incidentFor != null && (
        <Card>
          <CardContent className="space-y-2 p-4">
            <h2 className="text-sm font-black">ثبت گزارش تخلف</h2>
            <div className="flex flex-wrap gap-2">
              <select className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                value={incidentType} onChange={(e) => setIncidentType(e.target.value)}>
                {INCIDENT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <Input className="min-w-64 flex-1" placeholder="توضیح" value={incidentDesc}
                onChange={(e) => setIncidentDesc(e.target.value)} />
              <Button disabled={busy} onClick={() => void act(
                { action: 'INCIDENT', attemptId: incidentFor, type: incidentType, description: incidentDesc },
                'گزارش تخلف ثبت شد.').then(() => { setIncidentFor(null); setIncidentDesc(''); })}>
                ثبت گزارش
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {shotsFor != null && (
        <Card>
          <CardContent className="space-y-2 p-4">
            <h2 className="text-sm font-black">تصاویر وب‌کم (مدرک — نگهداری ۳۰ روز)</h2>
            {shotsQ.isLoading ? <Skeleton className="h-24 w-full" /> : (
              <div className="flex flex-wrap gap-2">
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
                  {inc.studentName} ({faDigits(inc.studentCode)}) — {inc.type}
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
