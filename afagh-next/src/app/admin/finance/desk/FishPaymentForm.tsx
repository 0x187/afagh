'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { recordLedgerAction } from '../actions';
import { toJalaliDisplay } from '@/lib/shamsi';
import JalaliDateTimeField from '@/components/JalaliDateTimeField';

const fa = (n: number) => Number(n || 0).toLocaleString('fa-IR');

const inputCls =
  'w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500';
const labelCls = 'flex flex-col gap-1 text-2xs font-medium text-slate-600';
const btnCls =
  'rounded-lg bg-emerald-700 hover:bg-emerald-800 px-4 py-2 text-xs font-bold text-white disabled:opacity-50 disabled:cursor-not-allowed';

/** نگاشت نوع واریز به برچسب فارسی — همراستا با گزارش تفکیک وصولی */
const DEPOSIT_TYPES = [
  { value: 'CASH', label: 'نقدی (صندوق)' },
  { value: 'BANK', label: 'واریز بانکی' },
  { value: 'ONLINE', label: 'آنلاین (درگاه)' },
  { value: 'POS', label: 'کارتخوان' },
  { value: 'CHEQUE', label: 'چک' },
  { value: 'SPONSOR', label: 'از طرح / مبدأ (بنیاد، سازمان)' },
  { value: 'LOAN', label: 'وام' },
] as const;
const DEPOSIT_LABEL: Record<string, string> = Object.fromEntries(DEPOSIT_TYPES.map((d) => [d.value, d.label]));

/** رسید ثبت‌شده — برای نمایش و چاپ */
type Receipt = {
  ledgerId: number;
  amount: number;
  depositDate: string;
  depositTypeLabel: string;
  transactionTypeLabel: string;
  termTitle: string;
  receiptNo: string;
  voucherNo: string;
  payerName: string;
  bankName: string;
  branchName: string;
};

export default function FishPaymentForm(props: {
  studentId: number;
  terms: { id: number; termCode: string; termTitle: string; isCurrent: number | null }[];
  defaultTermId: number | null;
  studentName?: string;
  studentCode?: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);

  const today = new Date().toISOString().slice(0, 10);

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const get = (k: string) => String(f.get(k) ?? '').trim();
    const termId = get('termId') ? Number(get('termId')) : null;
    const amount = Number(get('amount')) || 0;
    const transactionType = get('transactionType') === 'POS_PAYMENT' ? 'POS_PAYMENT' as const : 'PAYMENT' as const;
    const depType = get('depositType');

    setMsg(null);
    startTransition(async () => {
      try {
        const r = await recordLedgerAction({
          studentId: props.studentId,
          termId,
          transactionType,
          amount,
          description: get('description'),
          deposit: {
            type: depType,
            date: get('depositDate'),
            receiptNo: get('receiptNo'),
            voucherNo: get('voucherNo'),
            payerName: get('payerName'),
            payerNationalCode: get('payerNationalCode'),
            bankName: get('bankName'),
            branchName: get('branchName'),
            accountNo: get('accountNo'),
            cardNo: get('cardNo'),
          },
        });
        if (r.ok) {
          setMsg({
            ok: true,
            text: `✅ پرداخت ${fa(amount)} ریال ثبت شد${r.ledgerId ? ` — ردیف دفتر #${r.ledgerId}` : ''}`,
          });
          const termTitle = termId ? (props.terms.find((t) => t.id === termId)?.termTitle || `ترم ${termId}`) : 'بدون نیمسال';
          setReceipt({
            ledgerId: r.ledgerId ?? 0,
            amount,
            depositDate: get('depositDate'),
            depositTypeLabel: DEPOSIT_LABEL[depType] || depType || '—',
            transactionTypeLabel: transactionType === 'POS_PAYMENT' ? 'پرداخت کارتخوان' : 'پرداخت شهریه',
            termTitle,
            receiptNo: get('receiptNo'),
            voucherNo: get('voucherNo'),
            payerName: get('payerName'),
            bankName: get('bankName'),
            branchName: get('branchName'),
          });
          form.reset();
          router.refresh();
        } else {
          setMsg({ ok: false, text: r.error || 'ثبت پرداخت ناموفق بود' });
        }
      } catch (err) {
        setMsg({ ok: false, text: err instanceof Error ? err.message : 'خطای ناشناخته' });
      }
    });
  }

  // input[type=date] باید میلادی ISO بدهد (درست) — ولی نمایش همیشه شمسی:
  const jalaliToday = toJalaliDisplay(new Date());

  return (
    <>
      {/* رسید قابل چاپ — فقط خود رسید در چاپ دیده میشود */}
      {receipt && (
        <>
          <style>{`@media print { body * { visibility: hidden !important; } .desk-receipt-print, .desk-receipt-print * { visibility: visible !important; } .desk-receipt-print { position: fixed; inset-inline-start: 0; top: 0; width: 100%; } }`}</style>
          <div className="desk-receipt-print mx-auto max-w-md rounded-xl border border-slate-300 bg-white p-5 text-xs text-slate-900" dir="rtl">
            <div className="mb-3 text-center">
              <h3 className="text-sm font-black">رسید ثبت پرداخت شهریه</h3>
              <p className="mt-1 text-3xs text-slate-500">رسید شمارهٔ {receipt.ledgerId} — {jalaliToday}</p>
            </div>
            <table className="w-full border-collapse text-2xs">
              <caption className="sr-only">اقلام رسید پرداخت شهریه</caption>
              <tbody>
                <tr className="border-b border-slate-200"><td className="py-1 font-bold text-slate-500">دانشجو</td><td className="py-1">{props.studentName || '—'}</td></tr>
                <tr className="border-b border-slate-200"><td className="py-1 font-bold text-slate-500">شمارهٔ دانشجویی</td><td className="py-1">{props.studentCode || '—'}</td></tr>
                <tr className="border-b border-slate-200"><td className="py-1 font-bold text-slate-500">نوع پرداخت</td><td className="py-1">{receipt.transactionTypeLabel}</td></tr>
                <tr className="border-b border-slate-200"><td className="py-1 font-bold text-slate-500">نوع واریز</td><td className="py-1">{receipt.depositTypeLabel}</td></tr>
                <tr className="border-b border-slate-200"><td className="py-1 font-bold text-slate-500">نیمسال</td><td className="py-1">{receipt.termTitle}</td></tr>
                <tr className="border-b border-slate-200"><td className="py-1 font-bold text-slate-500">تاریخ واریز</td><td className="py-1">{toJalaliDisplay(receipt.depositDate)}</td></tr>
                <tr className="border-b border-slate-200"><td className="py-1 font-bold text-slate-500">شمارهٔ فیش</td><td className="py-1">{receipt.receiptNo || '—'}</td></tr>
                <tr className="border-b border-slate-200"><td className="py-1 font-bold text-slate-500">شمارهٔ سند</td><td className="py-1">{receipt.voucherNo || '—'}</td></tr>
                <tr className="border-b border-slate-200"><td className="py-1 font-bold text-slate-500">پرداخت‌کننده</td><td className="py-1">{receipt.payerName || '—'}</td></tr>
                <tr className="border-b border-slate-200"><td className="py-1 font-bold text-slate-500">بانک / شعبه</td><td className="py-1">{[receipt.bankName, receipt.branchName].filter(Boolean).join(' — ') || '—'}</td></tr>
                <tr><td className="py-2 font-black text-slate-800">مبلغ (ریال)</td><td className="py-2 text-sm font-black tabular-nums">{fa(receipt.amount)}</td></tr>
              </tbody>
            </table>
            <p className="mt-3 text-center text-3xs text-slate-400">این رسید پس از ثبت در دفتر مالی صادر شده است.</p>
          </div>
          <div className="flex justify-center print:hidden">
            <button type="button" onClick={() => window.print()} className="rounded-lg bg-slate-700 hover:bg-slate-800 px-4 py-1.5 text-xs font-bold text-white">
              
              <span aria-hidden="true">🖨️</span> چاپ رسید #{receipt.ledgerId}
            </button>
          </div>
        </>
      )}

      <form onSubmit={submit} className="card space-y-3 print:hidden">
      <div className="flex items-center justify-between border-b border-slate-100 pb-2">
        <h3 className="text-sm font-black text-slate-800"><span aria-hidden="true">🧾</span> ثبت پرداخت / فیش بانکی</h3>
        <span className="text-3xs text-slate-500">فیلد‌های ستاره‌دار الزامی‌اند</span>
      </div>

      {msg && (
        <p className={`rounded-lg px-3 py-2 text-xs font-bold ${msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>
          {msg.text}
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
        <label className={labelCls}>
          نوع تراکنش *
          <select name="transactionType" className={inputCls} defaultValue="PAYMENT">
            <option value="PAYMENT">پرداخت شهریه</option>
            <option value="POS_PAYMENT">پرداخت کارتخوان (POS)</option>
          </select>
        </label>
        <label className={labelCls}>
          نوع واریز *
          <select name="depositType" className={inputCls} defaultValue="BANK">
            {DEPOSIT_TYPES.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
          </select>
        </label>
        <label className={labelCls}>
          نیمسال
          <select name="termId" className={inputCls} defaultValue={props.defaultTermId ? String(props.defaultTermId) : ''}>
            <option value="">بدون نیمسال</option>
            {props.terms.map((t) => (
              <option key={t.id} value={t.id}>{t.termTitle}{t.isCurrent === 1 ? ' (جاری)' : ''}</option>
            ))}
          </select>
        </label>
        <label className={labelCls}>
          تاریخ واریز
          <JalaliDateTimeField name="depositDate" defaultValue={today ? `${today}T00:00` : ''} withTime={false} showPicker={false} className="w-full" />
        </label>
        <label className={labelCls}>
          مبلغ (ریال) *
          <input name="amount" type="number" min={1} step={1} required placeholder="مثلاً ۲۵۰۰۰۰۰۰" dir="ltr" inputMode="numeric" className={`${inputCls} tabular-nums whitespace-nowrap`} />
        </label>
        <label className={labelCls}>
          شماره فیش
          <input name="receiptNo" dir="ltr" inputMode="numeric" className={`${inputCls} tabular-nums whitespace-nowrap`} />
        </label>
        <label className={labelCls}>
          شماره سند
          <input name="voucherNo" dir="ltr" inputMode="numeric" className={`${inputCls} tabular-nums whitespace-nowrap`} />
        </label>
        <label className={labelCls}>
          نام پرداخت‌کننده
          <input name="payerName" placeholder="اگر از طرف مبدأ/طرح است" className={inputCls} />
        </label>
        <label className={labelCls}>
          کد ملی پرداخت‌کننده
          <input name="payerNationalCode" dir="ltr" inputMode="numeric" className={`${inputCls} tabular-nums whitespace-nowrap`} />
        </label>
        <label className={labelCls}>
          بانک
          <input name="bankName" className={inputCls} />
        </label>
        <label className={labelCls}>
          شعبه
          <input name="branchName" className={inputCls} />
        </label>
        <label className={labelCls}>
          شماره حساب / کارت
          <input name="accountNo" dir="ltr" inputMode="numeric" className={`${inputCls} tabular-nums whitespace-nowrap`} />
        </label>
        <label className={labelCls}>
          شماره کارت پرداخت‌کننده
          <input name="cardNo" dir="ltr" inputMode="numeric" className={`${inputCls} tabular-nums whitespace-nowrap`} />
        </label>
        <label className={`${labelCls} sm:col-span-3 lg:col-span-6`}>
          توضیحات
          <input name="description" placeholder="مثلاً پرداخت شهریه نیمسال ۱۴۰۵۱ از طریق بانک ملی" className={inputCls} />
        </label>
      </div>

      <div className="flex items-center gap-2">
        <button type="submit" disabled={pending} className={btnCls}>
          {pending ? 'در حال ثبت…' : 'ثبت پرداخت'}
        </button>
        <span className="text-3xs text-slate-500">پس از ثبت، ردیف در «دفتر مالی» و کارنامهٔ مالی دانشجو ظاهر می‌شود.</span>
      </div>
    </form>
    </>
  );
}
