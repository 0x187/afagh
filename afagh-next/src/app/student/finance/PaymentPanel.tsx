'use client';

import { useState } from 'react';
import { askConfirm, notify } from '@/lib/ui-feedback';

/** نوع نمای وضعیت پرداخت - بدون import از ماژول server-only */
type PolicyStateView = {
  allowed: boolean;
  error: string | null;
  previousDebt: number;
  currentFixedTuition: number;
  advanceRequired: number;
  advancePaid: number;
  fixedPaid: number;
  requiredAmount: number;
};

type PaymentKind = 'FIXED' | 'ADVANCE' | 'BALANCE';

/**
 * پنل پرداخت شهریه دانشجو.
 * شروع پرداخت از API انجام می‌شود تا secrets سمت سرور بماند.
 */
export default function PaymentPanel({
  state,
  termId,
  termTitle,
  payResult,
}: {
  state: PolicyStateView | null;
  termId: number | null;
  termTitle: string;
  payResult?: string;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [amountInputs, setAmountInputs] = useState<Record<string, string>>({});

  const start = async (kind: PaymentKind, max: number) => {
    if (!termId) {
      notify('ترم فعال برای پرداخت مشخص نیست. صفحه را تازه‌سازی کنید یا با آموزش تماس بگیرید.', 'error');
      return;
    }
    const raw = amountInputs[kind];
    const hasCustom = raw != null && raw.trim() !== '';
    const amount = hasCustom ? parseAmountInput(raw) : max;

    if (!Number.isFinite(amount) || amount <= 0) {
      notify('مبلغ واردشده معتبر نیست. یک مبلغ عددی بزرگ‌تر از صفر وارد کنید.', 'error');
      return;
    }
    if (amount > max) {
      notify(`مبلغ واردشده بیشتر از مبلغ قابل پرداخت است. حداکثر مبلغ قابل پرداخت ${fa(max)} ریال است.`, 'error');
      return;
    }
    if (amount < max) {
      const ok = await askConfirm({
        title: 'پرداخت بخشی از مبلغ',
        body: `شما می‌خواهید ${fa(amount)} ریال از ${fa(max)} ریال را پرداخت کنید. مبلغ باقی‌مانده (${fa(max - amount)} ریال) همچنان بدهکار خواهد ماند. آیا ادامه می‌دهید؟`,
        confirmText: 'ادامه و پرداخت',
        cancelText: 'انصراف',
      });
      if (!ok) return;
    }

    setBusy(kind);
    try {
      const res = await fetch('/api/payment/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, termId, amount }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok || !data?.redirectUrl) {
        const msg = data?.error || 'شروع پرداخت انجام نشد.';
        const next = data?.nextStep ? ` ${data.nextStep}` : ' لطفاً دوباره تلاش کنید. اگر مشکل ادامه داشت با امور مالی تماس بگیرید.';
        notify(msg + next, 'error');
        return;
      }
      window.location.href = data.redirectUrl;
    } catch {
      notify('ارتباط با سامانه پرداخت برقرار نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const allowed: boolean | null = state ? state.allowed : null;
  const amounts = [
    {
      kind: 'FIXED' as const,
      label: 'پرداخت شهریه ثابت ترم جاری',
      amount: Math.max(0, state?.currentFixedTuition ? state.currentFixedTuition - state.fixedPaid : 0),
    },
    {
      kind: 'ADVANCE' as const,
      label: 'پرداخت علی‌الحساب شهریه',
      amount: Math.max(0, state?.advanceRequired ? state.advanceRequired - state.advancePaid : 0),
    },
    {
      kind: 'BALANCE' as const,
      label: 'پرداخت بخشی از بدهی معوقه قبلی',
      amount: Math.max(0, state?.previousDebt ?? 0),
    },
  ].filter(a => a.amount > 0);

  return (
    <section className="card print:hidden mt-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-extrabold text-slate-800 text-sm">پرداخت آنلاین شهریه</h2>
          <p className="text-xs text-slate-500 mt-1">
            ترم: {termTitle || '-'} — وضعیت قفل/مجاز بودن انتخاب واحد:{' '}
            <span className={
              allowed === null
                ? 'font-bold text-slate-500'
                : allowed
                  ? 'font-bold text-emerald-700'
                  : 'font-bold text-rose-700'
            }>
              {allowed === null ? 'نامشخص' : allowed ? 'مجاز' : 'نیاز به اقدام مالی'}
            </span>
          </p>
        </div>
        {payResult === 'success' && (
          <span className="rounded-xl bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">
            پرداخت با موفقیت ثبت شد. وضعیت مالی شما به‌روزرسانی شده است.
          </span>
        )}
        {payResult === 'failed' && (
          <span className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">
            پرداخت ناموفق بود. اگر مبلغی از حساب شما کسر شده، وضعیت را با آموزش یا امور مالی بررسی کنید.
          </span>
        )}
        {payResult === 'cancelled' && (
          <span className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">
            پرداخت لغو شد و مبلغی ثبت نشد.
          </span>
        )}
      </div>

      {!termId && (
        <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900">
          ترم فعال مشخص نیست. برای پرداخت، صفحه را تازه‌سازی کنید یا با آموزش تماس بگیرید.
        </div>
      )}

      {state?.error && (
        <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 space-y-1">
          <p className="font-bold">{state.error}</p>
          <p className="text-xs text-amber-800">اگر این پیام را واضح نمی‌دانید، صفحه را تازه‌سازی کنید یا با امور مالی/آموزش تماس بگیرید.</p>
        </div>
      )}

      {amounts.length === 0 ? (
        <p className="mt-3 text-xs text-slate-600">
          در حال حاضر بدهی قابل پرداختی برای شما ثبت نشده است.
        </p>
      ) : (
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          {amounts.map(a => {
            const raw = amountInputs[a.kind] ?? '';
            const preview = raw.trim() === '' ? a.amount : parseAmountInput(raw);
            const invalid = raw.trim() !== '' && (!Number.isFinite(preview) || preview <= 0 || preview > a.amount);
            return (
              <div
                key={a.kind}
                className="rounded-xl border border-slate-300 bg-white p-3 text-right text-xs font-bold text-slate-800"
              >
                <div>{a.label}</div>
                <div className="mt-1 text-2xs font-bold text-slate-500">
                  مبلغ قابل پرداخت: <span className="font-mono">{fa(a.amount)}</span> ریال
                </div>
                <label className="mt-2 block">
                  <span className="mb-1 block text-3xs font-bold text-slate-500">مبلغ دلخواه (ریال)</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    value={raw}
                    onChange={e => setAmountInputs(prev => ({ ...prev, [a.kind]: e.target.value }))}
                    placeholder={fa(a.amount)}
                    aria-label={`مبلغ پرداخت ${a.label}`}
                    className={`w-full rounded-lg border px-2 py-1.5 text-left font-mono text-xs outline-none transition focus:ring-2 ${
                      invalid
                        ? 'border-rose-400 focus:ring-rose-200'
                        : 'border-slate-200 focus:border-emerald-400 focus:ring-emerald-100'
                    }`}
                  />
                </label>
                {invalid && (
                  <div className="mt-1 text-3xs font-bold text-rose-700">
                    مبلغ باید بزرگ‌تر از صفر و حداکثر {fa(a.amount)} ریال باشد.
                  </div>
                )}
                <button
                  type="button"
                  disabled={busy !== null || invalid}
                  onClick={() => start(a.kind, a.amount)}
                  className="mt-2 w-full rounded-xl bg-emerald-700 px-3 py-2.5 text-xs font-extrabold text-white hover:bg-emerald-800 disabled:opacity-60"
                >
                  {busy === a.kind
                    ? 'در حال انتقال به درگاه...'
                    : `پرداخت ${fa(preview > 0 && Number.isFinite(preview) ? preview : a.amount)} ریال`}
                </button>
              </div>
            );
          })}
        </div>
      )}

      <p className="mt-2 text-3xs text-slate-400">
        پس از پرداخت، نتیجه از طریق درگاه بانک بررسی می‌شود و وضعیت مالی به‌روزرسانی خواهد شد.
      </p>
    </section>
  );
}

function parseAmountInput(raw: string): number {
  const faToEn = raw
    .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  const cleaned = faToEn.replace(/[^\d]/g, '');
  if (!cleaned) return NaN;
  return Number(cleaned);
}

function fa(n: number) {
  return n.toLocaleString('fa-IR');
}
