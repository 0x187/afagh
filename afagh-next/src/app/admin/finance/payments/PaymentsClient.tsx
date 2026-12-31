'use client';

import { useMemo, useState, useTransition } from 'react';
import { notify } from '@/lib/ui-feedback';
import { formatJalaliDate } from '@/lib/calendar';
import { cancelPayment, saveGateway, verifyPaymentManually } from './actions';

type Row = {
  id: number;
  amount: string;
  status: string | null;
  gatewayStatus: string | null;
  bankRefId: string | null;
  authority: string | null;
  description: string | null;
  createdAt: string | null;
  payerName: string | null;
  studentCode: string | null;
  studentName: string;
};

type Gateway = {
  id: number;
  code: string;
  title: string;
  isActive: boolean;
  isSandbox: boolean;
  config: string;
};

const STATUS_LABELS: Record<string, string> = {
  INITIATED: 'آغاز شده',
  REDIRECTED: 'ارسال به درگاه',
  VERIFIED: 'تأیید و ثبت شده',
  FAILED: 'ناموفق',
  CANCELLED: 'لغو شده',
  EXPIRED: 'منقضی شده',
};

/**
 * فهرست تراکنش‌ها + 관리 درگاه‌ها — فقط خواندن و اقدامات صریح ادمین.
 * 🚫 بدون window.print / alert (قواعد پروژه)؛ وضعیت‌ها با notify نشان داده میشود.
 */
export default function PaymentsClient({ rows, gateways }: { rows: Row[]; gateways: Gateway[] }) {
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState<Gateway | null>(null);
  const [visibleCount, setVisibleCount] = useState(50);
  const [draft, setDraft] = useState<Gateway>({
    id: 0, code: '', title: '', isActive: true, isSandbox: true, config: '{}',
  });

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter(r => {
      if (status && r.status !== status) return false;
      if (!needle) return true;
      return `${r.studentCode ?? ''} ${r.studentName} ${r.authority ?? ''} ${r.bankRefId ?? ''}`
        .toLowerCase().includes(needle);
    });
  }, [rows, status, q]);

  const totalAmount = useMemo(() => filtered.reduce((sum, r) => sum + Number(r.amount || 0), 0), [filtered]);
  const shown = filtered.slice(0, visibleCount);

  const act = (fn: () => Promise<{ ok: boolean; error?: string }>, done: string) => {
    start(async () => {
      const res = await fn().catch(() => ({ ok: false, error: 'اقدام ممکن نشد.' }));
      notify((res.ok ? done : ((res.error || 'عملیات ناموفق بود.') + ((res as any).nextStep ? ' — ' + (res as any).nextStep : ''))), res.ok ? 'success' : 'error');
    });
  };

  const openEditor = (g: Gateway | null) => {
    setEditing(g ? { ...g } : { id: 0, code: '', title: '', isActive: true, isSandbox: true, config: '{}' });
    setDraft(g ? { ...g } : { id: 0, code: '', title: '', isActive: true, isSandbox: true, config: '{}' });
  };

  const fa = (n: string) => Math.round(Number(n || 0)).toLocaleString('fa-IR');

  return (
    <div className="space-y-4">
      <section className="card p-4">
        <h2 className="text-sm font-extrabold text-slate-800">تراکنش‌ها</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          <input
            type="search"
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder="جستجوی کد دانشجو، نام، authority یا کد پیگیری"
            className="min-w-[260px] flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold"
          />
          <select
            value={status}
            onChange={e => setStatus(e.target.value)}
            className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold"
          >
            <option value="">همهٔ وضعیت‌ها</option>
            {Object.entries(STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
        <div className="mt-3 overflow-x-auto max-h-[70vh] overflow-y-auto">
          <table className="w-full min-w-[920px] text-right text-xs">
            <caption className="sr-only">فهرست پرداخت‌های آنلاین</caption>
            <thead className="text-slate-700">
              <tr>
                <th scope="col" className="sticky top-0 z-10 bg-slate-50 p-2 font-bold">#</th>
                <th scope="col" className="sticky top-0 z-10 bg-slate-50 p-2 font-bold">دانشجو</th>
                <th scope="col" className="sticky top-0 z-10 bg-slate-50 p-2 font-bold">توضیح</th>
                <th scope="col" className="sticky top-0 z-10 bg-slate-50 p-2 font-bold text-end">مبلغ (ریال)</th>
                <th scope="col" className="sticky top-0 z-10 bg-slate-50 p-2 font-bold">وضعیت</th>
                <th scope="col" className="sticky top-0 z-10 bg-slate-50 p-2 font-bold">کد پیگیری</th>
                <th scope="col" className="sticky top-0 z-10 bg-slate-50 p-2 font-bold">تاریخ ثبت</th>
                <th scope="col" className="sticky top-0 z-10 bg-slate-50 p-2 font-bold">اقدام</th>
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 && (
                <tr><td colSpan={8} className="p-4 text-center text-slate-500">تراکنشی یافت نشد.</td></tr>
              )}
              {shown.map(r => (
                <tr key={r.id} className="border-t border-slate-100">
                  <th scope="row" className="p-2 font-mono tabular-nums whitespace-nowrap font-normal" dir="ltr">{r.id}</th>
                  <td className="p-2">{r.studentName} <span className="font-mono text-slate-500" dir="ltr">({r.studentCode ?? '—'})</span></td>
                  <td className="p-2">{r.description || '—'}</td>
                  <td className="p-2 font-bold text-end tabular-nums whitespace-nowrap" dir="ltr">{fa(r.amount)}</td>
                  <td className="p-2 font-bold">
                    <span className={r.status === 'VERIFIED' ? 'text-emerald-700' : r.status === 'FAILED' || r.status === 'CANCELLED' ? 'text-rose-700' : 'text-amber-700'}>
                      {STATUS_LABELS[r.status ?? ''] || r.status || '—'}
                    </span>
                    {r.gatewayStatus && <div className="text-2xs text-slate-400">{r.gatewayStatus}</div>}
                  </td>
                  <td className="p-2 font-mono tabular-nums whitespace-nowrap" dir="ltr">{r.bankRefId || r.authority || '—'}</td>
                  <td className="p-2 text-slate-600 whitespace-nowrap">{r.createdAt ? formatJalaliDate(r.createdAt) : '—'}</td>
                  <td className="p-2">
                    <div className="flex flex-wrap gap-1">
                      {(r.status === 'INITIATED' || r.status === 'REDIRECTED') && (
                        <>
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => act(() => verifyPaymentManually(r.id), 'پرداخت تأیید و در دفتر ثبت شد.')}
                            className="rounded-lg bg-emerald-700 px-2 py-1 text-2xs font-bold text-white disabled:opacity-60"
                          >
                            تأیید دستی
                          </button>
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => act(() => cancelPayment(r.id), 'تراکنش لغو شد.')}
                            className="rounded-lg border border-rose-300 px-2 py-1 text-2xs font-bold text-rose-700 disabled:opacity-60"
                          >
                            ابطال
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-300 bg-slate-50 font-black text-slate-800">
                <td className="p-2" colSpan={3}>جمعِ ردیف‌های نمایشی ({filtered.length.toLocaleString('fa-IR')} تراکنش)</td>
                <td className="p-2 text-end tabular-nums whitespace-nowrap" dir="ltr">{fa(String(totalAmount))}</td>
                <td className="p-2" colSpan={4}></td>
              </tr>
            </tfoot>
          </table>
        </div>
        {filtered.length > visibleCount && (
          <div className="mt-2 flex justify-center">
            <button
              type="button"
              onClick={() => setVisibleCount(c => c + 50)}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              نمایش بیشتر ({(filtered.length - visibleCount).toLocaleString('fa-IR')} ردیف باقی‌مانده)
            </button>
          </div>
        )}
      </section>

      <section className="card p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-extrabold text-slate-800">درگاه‌های پرداخت</h2>
          <button
            type="button"
            onClick={() => openEditor(null)}
            className="rounded-xl bg-slate-900 px-3 py-2 text-xs font-bold text-white"
          >
            درگاه جدید
          </button>
        </div>
        {editing && (
          <div className="mt-3 grid gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2">
            <input
              value={draft.code}
              onChange={e => setDraft({ ...draft, code: e.target.value })}
              placeholder="کد (مثل ZARINPAL)"
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold"
            />
            <input
              value={draft.title}
              onChange={e => setDraft({ ...draft, title: e.target.value })}
              placeholder="عنوان درگاه"
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold"
            />
            <label className="flex items-center gap-2 text-xs font-bold text-slate-700">
              <input type="checkbox" checked={draft.isActive} onChange={e => setDraft({ ...draft, isActive: e.target.checked })} />
              فعال
            </label>
            <label className="flex items-center gap-2 text-xs font-bold text-slate-700">
              <input type="checkbox" checked={draft.isSandbox} onChange={e => setDraft({ ...draft, isSandbox: e.target.checked })} />
              آزمایشی (Sandbox)
            </label>
            <textarea
              value={draft.config}
              onChange={e => setDraft({ ...draft, config: e.target.value })}
              placeholder='{"merchantId":"...","callbackUrl":"..."}'
              rows={3}
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono sm:col-span-2"
            />
            <div className="flex gap-2 sm:col-span-2">
              <button
                type="button"
                disabled={pending}
                onClick={() => act(() => saveGateway(draft), 'درگاه ذخیره شد.')}
                className="rounded-xl bg-emerald-700 px-3 py-2 text-xs font-bold text-white disabled:opacity-60"
              >
                ذخیره
              </button>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-600"
              >
                انصراف
              </button>
            </div>
          </div>
        )}
        <div className="mt-3 space-y-1">
          {gateways.length === 0 && <p className="text-xs text-slate-500">درگاهی تعریف نشده — پرداخت از تنظیمات سراسری `PAY_*` خوانده میشود.</p>}
          {gateways.map(g => (
            <div key={g.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs">
              <div className="font-bold text-slate-800">
                {g.title} <span className="font-mono text-slate-500" dir="ltr">({g.code})</span>
                {' · '}
                <span className={g.isActive ? 'text-emerald-700' : 'text-slate-500'}>{g.isActive ? 'فعال' : 'غیرفعال'}</span>
                {g.isSandbox && <span className="mr-1 text-amber-700">· آزمایشی</span>}
              </div>
              <button type="button" onClick={() => openEditor(g)} className="rounded-lg border border-slate-300 px-2 py-1 text-2xs font-bold text-slate-700">
                ویرایش
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
