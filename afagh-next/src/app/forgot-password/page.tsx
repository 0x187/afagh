'use client';

import { useState } from 'react';
import Link from 'next/link';
import { confirmPasswordResetAction, requestPasswordResetAction } from './actions';
import { toEnDigits } from '@/lib/persian-search';

type Step = 'request' | 'verify' | 'done';

export default function ForgotPasswordPage() {
  const [step, setStep] = useState<Step>('request');
  const [identifier, setIdentifier] = useState('');
  const [otp, setOtp] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [info, setInfo] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function sendCode(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    if (!identifier.trim()) { setErr('کد پرسنلی یا شماره دانشجویی را وارد کنید.'); return; }
    setBusy(true);
    const res = await requestPasswordResetAction(identifier.trim()).catch(() => null);
    setBusy(false);
    if (!res) { setErr('ارتباط با سرور برقرار نشد. دوباره تلاش کنید.'); return; }
    if (!res.ok) { setErr(res.error || 'خطا'); return; }
    setInfo(res.message || 'اگر این شناسه در سامانه فعال باشد، کد تأیید ارسال می‌شود.');
    setStep('verify');
  }

  async function resetPassword(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    if (!/^\d{6}$/.test(otp.trim())) { setErr('کد تأیید باید ۶ رقم باشد.'); return; }
    if (!next) { setErr('رمز جدید را وارد کنید.'); return; }
    if (next !== confirm) { setErr('تکرار رمز جدید با رمز جدید یکسان نیست.'); return; }
    setBusy(true);
    const res = await confirmPasswordResetAction(identifier.trim(), otp.trim(), next).catch(() => null);
    setBusy(false);
    if (!res) { setErr('ارتباط با سرور برقرار نشد. دوباره تلاش کنید.'); return; }
    if (!res.ok) { setErr(res.error || 'خطا'); return; }
    setStep('done');
  }

  return (
    <main dir="rtl" className="flex min-h-screen items-center justify-center p-4">
      <div className="card w-full max-w-sm space-y-4 shadow-2xl">
        <div className="text-center">
          <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-600 text-xl font-bold text-white">آ</div>
          <h1 className="text-lg font-black text-slate-900 dark:text-white">بازیابی رمز عبور</h1>
          <p className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">
            کد تأیید به شمارهٔ موبایل ثبت‌شده و پیام‌رسان‌هایی که قبلاً در سامانه عضو شده‌اید ارسال می‌شود.
          </p>
        </div>

        {step === 'request' && (
          <form onSubmit={sendCode} method="post" className="space-y-3">
            <label className="block text-xs font-bold text-slate-600 dark:text-slate-300" htmlFor="fp-identifier">
              کد پرسنلی یا شماره دانشجویی
            </label>
            <input
              id="fp-identifier"
              className="input text-left"
              dir="ltr"
              name="identifier"
              placeholder="کد پرسنلی یا شماره دانشجویی"
              value={identifier}
              onChange={(e) => setIdentifier(toEnDigits(e.target.value))}
              autoComplete="username"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
            {err && (
              <p role="alert" className="rounded-xl bg-red-50 p-2 text-center text-sm text-red-700 dark:border dark:border-red-800 dark:bg-red-950 dark:text-red-200">{err}</p>
            )}
            <button className="btn-primary w-full" disabled={busy || !identifier.trim()}>
              {busy ? 'در حال ارسال…' : 'ارسال کد بازیابی'}
            </button>
            <p className="text-center text-2xs leading-5 text-slate-500 dark:text-slate-400">
              حساب‌های ساخته‌شده در پذیرش با رمز اولیهٔ کد ملی، پس از ورود به تغییر رمز هدایت می‌شوند.
            </p>
            <p className="text-center text-xs">
              <Link prefetch={false} href="/login" className="font-bold text-indigo-700 hover:underline dark:text-indigo-300">
                بازگشت به صفحهٔ ورود
              </Link>
            </p>
          </form>
        )}

        {step === 'verify' && (
          <form onSubmit={resetPassword} method="post" className="space-y-3">
            <p className="rounded-xl bg-sky-50 p-2.5 text-center text-xs leading-5 text-sky-900 dark:border dark:border-sky-800 dark:bg-sky-950 dark:text-sky-200">
              {info}
            </p>
            <input
              className="input text-left tracking-widest"
              dir="ltr"
              name="otp"
              inputMode="numeric"
              maxLength={6}
              placeholder="کد ۶ رقمی"
              value={otp}
              onChange={(e) => setOtp(toEnDigits(e.target.value).replace(/\D/g, '').slice(0, 6))}
              autoComplete="one-time-code"
            />
            <input
              className="input text-left"
              dir="ltr"
              type="password"
              name="new-password"
              placeholder="رمز جدید"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              autoComplete="new-password"
            />
            <input
              className="input text-left"
              dir="ltr"
              type="password"
              name="confirm-password"
              placeholder="تکرار رمز جدید"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
            />
            <p className="text-2xs leading-5 text-slate-500 dark:text-slate-400">
              حداقل طول رمز: دانشجو/استاد ۱۰ کاراکتر و کارکنان ۱۲ کاراکتر. رمز نباید شامل کد ملی یا شناسهٔ کاربری باشد.
            </p>
            {err && (
              <p role="alert" className="rounded-xl bg-red-50 p-2 text-center text-sm text-red-700 dark:border dark:border-red-800 dark:bg-red-950 dark:text-red-200">{err}</p>
            )}
            <button className="btn-primary w-full" disabled={busy || otp.length !== 6 || !next || !confirm}>
              {busy ? 'در حال تغییر رمز…' : 'تغییر رمز'}
            </button>
            <div className="flex items-center justify-between text-xs">
              <button type="button" className="text-slate-500 hover:underline" disabled={busy} onClick={() => { setStep('request'); setErr(''); setOtp(''); }}>
                ارسال دوبارهٔ کد
              </button>
              <Link prefetch={false} href="/login" className="font-bold text-indigo-700 hover:underline dark:text-indigo-300">
                بازگشت به ورود
              </Link>
            </div>
          </form>
        )}

        {step === 'done' && (
          <div className="space-y-3 text-center">
            <p className="rounded-xl bg-emerald-50 p-3 text-sm font-bold text-emerald-800 dark:border dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
              ✅ رمز عبور شما با موفقیت تغییر کرد. همهٔ نشست‌های قبلی بسته شدند.
            </p>
            <Link prefetch={false} href="/login" className="btn-primary block w-full text-center">
              ورود با رمز جدید
            </Link>
          </div>
        )}
      </div>
    </main>
  );
}
