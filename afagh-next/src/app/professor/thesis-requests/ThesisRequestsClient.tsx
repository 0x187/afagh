'use client';

import { useMemo, useState, useTransition } from 'react';
import { useToast } from '@/components/ui/Toast';
import { formatJalaliDate } from '@/lib/calendar';

type Row = {
  id: number;
  status: string;
  studentName: string;
  studentCode: string;
  majorName: string | null;
  titleFa: string | null;
  academicYear: number;
  createdAt: string | null;
  supervisorDecisionNote: string | null;
  attachments: { documentId: number; label: string | null; fileName: string }[];
};

type QuotaRow = {
  id: number;
  majorName: string | null;
  academicYear: number;
  approvedCapacity: number | null;
  used: number;
  remaining: number;
  status: string;
};

type ActionResult<T> = { ok: true } & T | { ok: false; error: string };

const STATUS_FA: Record<string, string> = {
  SUBMITTED: 'در انتظار بررسی استاد',
  SUPERVISOR_APPROVED: 'تأیید استاد (در انتظار نهایی‌سازی)',
  SUPERVISOR_REJECTED: 'رد شده توسط استاد',
  CONFIRMED: 'نهایی شده',
  RETURNED: 'ارجاع‌شده به دانشجو جهت اصلاح',
  CANCELLED: 'لغو شده توسط دانشجو',
  EXPIRED: 'منقضی',
  SUPERSEDED: 'جایگزین‌شده',
};

export default function ThesisRequestsClient({
  initialRows,
  quotas,
  academicYear,
  onDecide,
  onReturn,
  onEditTitle,
}: {
  initialRows: Row[];
  quotas: QuotaRow[];
  academicYear: number | null;
  onDecide: (input: { requestId: number; decision: 'APPROVE' | 'REJECT'; note?: string }) => Promise<ActionResult<{ status: string }>>;
  onReturn: (input: { requestId: number; note: string }) => Promise<ActionResult<{ status: string }>>;
  onEditTitle: (input: { requestId: number; titleFa: string }) => Promise<ActionResult<{ titleFa: string }>>;
}) {
  const [rows, setRows] = useState(initialRows);
  const [note, setNote] = useState<Record<number, string>>({});
  const [editing, setEditing] = useState<Record<number, string>>({});
  const [pending, start] = useTransition();
  const toast = useToast();

  const pendingRows = useMemo(() => rows.filter(r => r.status === 'SUBMITTED'), [rows]);
  const historyRows = useMemo(() => rows.filter(r => r.status !== 'SUBMITTED'), [rows]);

  /* ظرفیت راهنمایی خودِ استاد — تا بداند چند ظرفیت دارد و چند تا مانده. */
  const activeQuotas = quotas.filter(q => q.status === 'APPROVED' || q.status === 'PROPOSED');
  const totalApproved = activeQuotas.reduce((s, q) => s + (q.approvedCapacity ?? 0), 0);
  const totalUsed = activeQuotas.reduce((s, q) => s + q.used, 0);
  const totalRemaining = activeQuotas.reduce((s, q) => s + q.remaining, 0);

  const act = (row: Row, decision: 'APPROVE' | 'REJECT') => start(async () => {
    const n = (note[row.id] ?? '').trim();
    if (decision === 'REJECT' && !n) {
      toast('برای رد درخواست، دلیل را بنویسید.', 'error');
      return;
    }
    const res = await onDecide({ requestId: row.id, decision, note: n || undefined });
    if (!res.ok) {
      toast(((res.error || 'خطا در انجام عملیات.') + ((res as any).nextStep ? ' — ' + (res as any).nextStep : '')), 'error');
      return;
    }
    setRows(prev => prev.map(r => r.id === row.id ? { ...r, status: res.status, supervisorDecisionNote: n || r.supervisorDecisionNote } : r));
    toast(decision === 'APPROVE' ? 'درخواست تأیید شد.' : 'درخواست رد شد.', 'success');
  });

  const refer = (row: Row) => start(async () => {
    const n = (note[row.id] ?? '').trim();
    if (n.length < 3) {
      toast('دلیلِ ارجاع را بنویسید — برای دانشجو نمایش داده می‌شود.', 'error');
      return;
    }
    const res = await onReturn({ requestId: row.id, note: n });
    if (!res.ok) {
      toast(((res.error || 'خطا در انجام عملیات.') + ((res as any).nextStep ? ' — ' + (res as any).nextStep : '')), 'error');
      return;
    }
    setRows(prev => prev.map(r => r.id === row.id ? { ...r, status: 'RETURNED', supervisorDecisionNote: n } : r));
    toast('درخواست به دانشجو ارجاع شد؛ ظرفیت برای او محفوظ ماند.', 'success');
  });

  const saveTitle = (row: Row) => start(async () => {
    const t = (editing[row.id] ?? '').trim();
    if (t.length < 5) {
      toast('عنوان حداقل ۵ نویسه باشد.', 'error');
      return;
    }
    const res = await onEditTitle({ requestId: row.id, titleFa: t });
    if (!res.ok) {
      toast(((res.error || 'خطا در انجام عملیات.') + ((res as any).nextStep ? ' — ' + (res as any).nextStep : '')), 'error');
      return;
    }
    setRows(prev => prev.map(r => r.id === row.id ? { ...r, titleFa: res.titleFa } : r));
    setEditing(prev => ({ ...prev, [row.id]: '' }));
    toast('عنوان ویرایش شد.', 'success');
  });

  const attachments = (r: Row) => (
    r.attachments.length > 0 && (
      <div className="text-xs mt-1">
        <span className="text-slate-500">پیوست‌ها:</span>{' '}
        {r.attachments.map((a) => (
          <a key={a.documentId} href={`/api/archive/${a.documentId}`} target="_blank" rel="noreferrer"
            className="inline-block mr-1 mb-1 px-2 py-0.5 rounded bg-sky-50 text-sky-700 hover:bg-sky-100 border border-sky-200">
            
            <span aria-hidden="true">📎</span> {a.label || a.fileName}
          </a>
        ))}
      </div>
    )
  );

  const faNum = (v: number) => v.toLocaleString('fa-IR');

  return (
    <div className="space-y-4">
      {/* ── ظرفیت راهنمایی من ── */}
      <div className="card !p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h2 className="text-sm font-extrabold text-slate-900">ظرفیت راهنمایی من {academicYear ? `(سال ${academicYear.toLocaleString('fa-IR', { useGrouping: false })})` : ''}</h2>
          <div className="flex gap-3 text-xs">
            <span className="px-2 py-1 rounded bg-slate-100 font-bold text-slate-700">تأییدشده: {faNum(totalApproved)}</span>
            <span className="px-2 py-1 rounded bg-amber-50 font-bold text-amber-800">مصرف‌شده: {faNum(totalUsed)}</span>
            <span className="px-2 py-1 rounded bg-emerald-50 font-bold text-emerald-800">باقی‌مانده: {faNum(totalRemaining)}</span>
          </div>
        </div>
        {activeQuotas.length === 0 ? (
          <div className="text-xs text-slate-500">
            سهمیهٔ راهنمایی ثبت‌شده‌ای برای شما در این سال تحصیلی نیست. برای دریافت ظرفیت با مدیر گروه خود تماس بگیرید.
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {activeQuotas.map((q) => (
              <div key={q.id} className="border border-slate-200 rounded-xl p-2.5 bg-slate-50">
                <div className="text-xs font-bold text-slate-800">{q.majorName ?? '—'}</div>
                <div className="text-2xs text-slate-500 mt-1">
                  ظرفیت: {q.approvedCapacity === null ? '—' : faNum(q.approvedCapacity)} • مصرف: {faNum(q.used)} • باقی‌مانده:{' '}
                  <span className={q.remaining > 0 ? 'font-black text-emerald-700' : 'font-black text-rose-700'}>{faNum(q.remaining)}</span>
                  {q.status === 'PROPOSED' && <span className="text-amber-700"> (در انتظار تأیید معاونت)</span>}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card !p-4">
        <h2 className="text-sm font-extrabold text-slate-900 mb-3">درخواست‌های در انتظار بررسی ({pendingRows.length.toLocaleString('fa-IR')})</h2>
        {pendingRows.length === 0 ? (
          <div className="text-sm text-slate-500">درخواستی در انتظار بررسی ندارید.</div>
        ) : (
          <div className="space-y-3">
            {pendingRows.map((r) => (
              <div key={r.id} className="border border-slate-200 rounded-xl p-3 space-y-2 bg-slate-50">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-slate-900">{r.studentName} <span className="font-mono text-xs text-slate-500">({r.studentCode})</span></div>
                    <div className="text-xs text-slate-600">{r.majorName ?? '—'} · سال {r.academicYear.toLocaleString('fa-IR', { useGrouping: false })}</div>
                  </div>
                  <span className="px-2 py-1 rounded bg-amber-100 text-amber-800 text-xs font-bold">{STATUS_FA[r.status] ?? r.status}</span>
                </div>
                <div className="text-xs text-slate-700"><span className="text-slate-500">عنوان/موضوع:</span> {r.titleFa || '—'}</div>
                {attachments(r)}
                <div className="text-xs text-slate-500">تاریخ ثبت: {r.createdAt ? formatJalaliDate(r.createdAt) : '—'}</div>
                <div className="space-y-2">
                  <label className="block text-xs text-slate-600">
                    توضیح (الزامی برای رد/ارجاع — برای دانشجو نمایش داده می‌شود)
                    <textarea className="input w-full mt-1" rows={2} value={note[r.id] ?? ''} onChange={(e) => setNote(prev => ({ ...prev, [r.id]: e.target.value }))} />
                  </label>
                  <div className="flex gap-2 flex-wrap items-center">
                    <button onClick={() => act(r, 'APPROVE')} disabled={pending} className="min-h-9 px-3 py-2 rounded-lg bg-emerald-700 text-white text-xs font-black disabled:opacity-50">تأیید درخواست</button>
                    <button onClick={() => refer(r)} disabled={pending} className="min-h-9 px-3 py-2 rounded-lg bg-amber-600 text-white text-xs font-black disabled:opacity-50">ارجاع جهت اصلاح</button>
                    <button onClick={() => act(r, 'REJECT')} disabled={pending} className="min-h-9 px-3 py-2 rounded-lg bg-rose-700 text-white text-xs font-black disabled:opacity-50">رد درخواست</button>
                  </div>
                  <div className="flex gap-2 items-center flex-wrap border-t border-slate-200 pt-2">
                    <span className="text-2xs text-slate-500">ویرایش عنوان:</span>
                    <input
                      className="input !py-1 flex-1 min-w-60 text-xs"
                      value={editing[r.id] ?? r.titleFa ?? ''}
                      onChange={(e) => setEditing(prev => ({ ...prev, [r.id]: e.target.value }))}
                      maxLength={300}
                    />
                    <button onClick={() => saveTitle(r)} disabled={pending} className="min-h-9 px-3 py-2 rounded-lg bg-slate-700 text-white text-xs font-black disabled:opacity-50">ذخیرهٔ عنوان</button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card !p-4">
        <h2 className="text-sm font-extrabold text-slate-900 mb-3">سوابق درخواست‌ها</h2>
        {historyRows.length === 0 ? (
          <div className="text-sm text-slate-500">سابقه‌ای وجود ندارد.</div>
        ) : (
          <div className="overflow-auto">
            <table className="w-full text-sm rt">
              <caption className="sr-only">جدول درخواست‌های پایان‌نامه</caption>
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th scope="col" className="p-2 text-right">دانشجو</th>
                  <th scope="col" className="p-2 text-right">عنوان</th>
                  <th scope="col" className="p-2 text-center">سال</th>
                  <th scope="col" className="p-2 text-center">وضعیت</th>
                  <th scope="col" className="p-2 text-right">توضیح</th>
                </tr>
              </thead>
              <tbody>
                {historyRows.map((r) => (
                  <tr key={r.id} className="border-t align-top">
                    <td className="p-2">
                      {r.studentName} <span className="text-xs text-slate-500">({r.studentCode})</span>
                      {attachments(r)}
                    </td>
                    <td className="p-2">{r.titleFa ?? '—'}</td>
                    <td className="p-2 text-center">{r.academicYear.toLocaleString('fa-IR', { useGrouping: false })}</td>
                    <td className="p-2 text-center">
                      <span className={`px-2 py-1 rounded text-xs ${r.status === 'RETURNED' ? 'bg-amber-100 text-amber-800 font-bold' : 'bg-slate-100'}`}>
                        {STATUS_FA[r.status] ?? r.status}
                      </span>
                    </td>
                    <td className="p-2 text-xs text-slate-600">{r.supervisorDecisionNote ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
