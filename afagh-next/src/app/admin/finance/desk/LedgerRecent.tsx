'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { recordReversalAction } from '../actions';

const fa = (n: number) => Number(n || 0).toLocaleString('fa-IR');

const inputCls =
  'w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-rose-400';

export type LedgerRowView = {
  id: number;
  studentId: number;
  termId: number | null;
  transactionType: string;
  /** تاریخ ثبت (شمسی، آمادهٔ نمایش) */
  createdAt: string;
  /** تاریخ واریز (شمسی) */
  depositDate: string;
  typeFa: string;
  depositFa: string | null;
  amount: number;
  description: string | null;
  receiptFa: string | null;
};

/** انواع تراکنشی که برگشتی دارند (همراستا با recordReversalAction) */
const REVERSABLE = new Set(['PAYMENT', 'POS_PAYMENT', 'CHARGE']);

export default function LedgerRecent({ rows }: { rows: LedgerRowView[] }) {
  const router = useRouter();
  const [openId, setOpenId] = useState<number | null>(null);
  const [pending, startTransition] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  function reverse(row: LedgerRowView, amount: number, reason: string) {
    setMsg(null);
    startTransition(async () => {
      try {
        const r = await recordReversalAction({
          studentId: row.studentId,
          termId: row.termId,
          originalLedgerId: row.id,
          transactionType: row.transactionType as 'PAYMENT' | 'CHARGE' | 'POS_PAYMENT',
          amount,
          reason,
        });
        if (r.ok) {
          setMsg({ ok: true, text: `✅ برگشتی ${fa(amount)} ریال برای ردیف #${row.id} ثبت شد${r.ledgerId ? ` (ردیف #${r.ledgerId})` : ''}` });
          setOpenId(null);
          router.refresh();
        } else {
          setMsg({ ok: false, text: r.error || 'ثبت برگشتی ناموفق بود' });
        }
      } catch (err) {
        setMsg({ ok: false, text: err instanceof Error ? err.message : 'خطای ناشناخته' });
      }
    });
  }

  return (
    <div className="card overflow-x-auto p-4" dir="rtl">
      <h3 className="mb-3 text-sm font-black text-slate-800"><span aria-hidden="true">🧮</span> دفتر مالی — ۳۰ ردیف آخر</h3>
      {msg && (
        <p className={`mb-2 rounded-lg px-3 py-2 text-xs font-bold ${msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>
          {msg.text}
        </p>
      )}
      <table className="w-full min-w-[820px] text-right text-2xs">
        <caption className="sr-only">آخرین تراکنش‌های دفترچه مالی</caption>
        <thead>
          <tr className="border-b border-slate-200 text-slate-500">
            <th scope="col" className="px-2 py-1.5 font-bold">ثبت</th>
            <th scope="col" className="px-2 py-1.5 font-bold">واریز</th>
            <th scope="col" className="px-2 py-1.5 font-bold">نوع</th>
            <th scope="col" className="px-2 py-1.5 font-bold">واریز از</th>
            <th scope="col" className="px-2 py-1.5 font-bold">مبلغ (ریال)</th>
            <th scope="col" className="px-2 py-1.5 font-bold">شرح</th>
            <th scope="col" className="px-2 py-1.5 font-bold">فیش / بانک</th>
            <th scope="col" className="px-2 py-1.5 font-bold">اقدام</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const canReverse = REVERSABLE.has(r.transactionType) && r.amount > 0;
            return (
              <tr key={r.id} className={`border-b border-slate-100 hover:bg-slate-50 ${openId === r.id ? 'bg-rose-50/50' : ''}`}>
                <td className="px-2 py-1.5 text-slate-500">{r.createdAt}</td>
                <td className="px-2 py-1.5 text-slate-500">{r.depositDate}</td>
                <td className="px-2 py-1.5">{r.typeFa}</td>
                <td className="px-2 py-1.5 text-slate-500">{r.depositFa || '—'}</td>
                <td className={`px-2 py-1.5 font-bold tabular-nums ${r.amount < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>{fa(r.amount)}</td>
                <td className="max-w-[220px] truncate px-2 py-1.5 text-slate-600" dir="auto" title={r.description ?? ''}>{r.description || '-'}</td>
                <td className="px-2 py-1.5 text-slate-500">{r.receiptFa || '—'}</td>
                <td className="px-2 py-1.5">
                  {canReverse ? (
                    openId === r.id ? (
                      <button type="button" onClick={() => setOpenId(null)} className="rounded border border-slate-300 px-1.5 py-0.5 text-3xs text-slate-600 hover:bg-slate-100">
                        بستن فرم
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setOpenId(r.id)}
                        title="برگشتی این ردیف — باید توسط کاربری متفاوت از ثبت‌کننده انجام شود"
                        className="rounded border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-3xs font-bold text-rose-700 hover:bg-rose-100"
                      >
                        
                        <span aria-hidden="true">↩</span> برگشتی
                      </button>
                    )
                  ) : (
                    <span className="text-3xs text-slate-300">—</span>
                  )}
                </td>
              </tr>
            );
          })}
          {rows.length === 0 && (
            <tr><td colSpan={8} className="px-2 py-4 text-center text-slate-400">هنوز تراکنشی ثبت نشده است.</td></tr>
          )}
        </tbody>
      </table>

      {/* فرم برگشتی inline زیر جدول */}
      {openId !== null && (() => {
        const row = rows.find((r) => r.id === openId);
        if (!row) return null;
        return (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              reverse(row, Number(f.get('amount')) || 0, String(f.get('reason') ?? '').trim());
            }}
            className="mt-3 rounded-lg border border-rose-200 bg-rose-50/40 p-3"
          >
            <h4 className="mb-2 text-xs font-black text-rose-800">
              
              <span aria-hidden="true">↩</span> برگشتی ردیف #{row.id} — {row.typeFa} · مبلغ اصل {fa(row.amount)} ریال
            </h4>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <label className="flex flex-col gap-1 text-2xs font-medium text-slate-600">
                مبلغ برگشتی (ریال) *
                <input name="amount" type="number" min={1} max={row.amount} step={1} defaultValue={row.amount} required className={inputCls} />
              </label>
              <label className="flex flex-col gap-1 text-2xs font-medium text-slate-600 sm:col-span-2">
                دلیل برگشتی *
                <input name="reason" required placeholder="مثلاً اشتباه در ثبت مبلغ فیش" className={inputCls} />
              </label>
            </div>
            <div className="mt-2 flex items-center gap-2">
              <button type="submit" disabled={pending} className="rounded-lg bg-rose-600 hover:bg-rose-700 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">
                {pending ? 'در حال ثبت…' : 'ثبت برگشتی'}
              </button>
              <span className="text-3xs text-slate-500">
                مبلغ برگشتی منفی در دفتر ثبت میشود و سقف آن «اصل − برگشتی‌های قبلی» است؛ به دلیل تفکیک وظایف، ثبتکنندهٔ ردیف اصلی نمیتواند خودش برگشتی بزند.
              </span>
            </div>
          </form>
        );
      })()}
    </div>
  );
}
