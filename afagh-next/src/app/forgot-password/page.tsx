'use client';

import { useState } from 'react';
import { toEnDigits } from '@/lib/persian-search';
import { confirmPasswordResetAction, requestPasswordResetAction } from './actions';
import ErrorNotice from '@/components/ui/ErrorNotice';

export default function ForgotPasswordPage() {
  const [step, setStep] = useState<'request' | 'confirm' | 'done'>('request');
  const [identifier, setIdentifier] = useState('');
  const [mobile, setMobile] = useState('');
  const [otp, setOtp] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [err, setErr] = useState<{ message: string; nextStep?: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const idLooksMobile = /^09\d{9}$/.test(identifier.replace(/\D/g, ''));

  async function request() {
    setBusy(true);
    setErr(null);
    if (!identifier.trim()) {
      setErr({ message: 'شناسه کاربری را وارد کنید.', nextStep: 'می‌توانید کد پرسنلی، شماره دانشجویی یا کد ملی خود را وارد کنید.' });
      setBusy(false);
      return;
    }
    if (idLooksMobile) {
      setErr({
        message: 'شناسه، شماره موبایل نیست.',
        nextStep: 'کد پرسنلی یا شماره دانشجویی (یا کد ملی) را در این فیلد و موبایل را در فیلد پایین‌تر وارد کنید.',
      });
      setBusy(false);
      return;
    }
    const res = await requestPasswordResetAction(identifier.trim(), mobile.trim()).catch(() => null);
    setBusy(false);
    if (!res) {
      setErr({ message: 'ارتباط با سامانه برقرار نشد.', nextStep: 'اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.' });
      return;
    }
    if (!res.ok) {
      setErr({ message: res.error || 'ارسال کد بازیابی انجام نشد.', nextStep: (res as any).nextStep || 'دوباره تلاش کنید.' });
      return;
    }
    setStep('confirm');
  }

  async function submit() {
    setBusy(true);
    setErr(null);
    if (!/^\d{6}$/.test(otp.trim())) {
      setErr({ message: 'کد تأیید باید ۶ رقم باشد.', nextStep: 'کد پیامک‌شده را دقیق وارد کنید.' });
      setBusy(false);
      return;
    }
    if (!next) {
      setErr({ message: 'رمز عبور جدید را وارد کنید.', nextStep: 'یک رمز قوی انتخاب کنید.' });
      setBusy(false);
      return;
    }
    if (next !== confirm) {
      setErr({ message: 'تکرار رمز عبور با رمز جدید یکسان نیست.', nextStep: 'هر دو فیلد رمز جدید را یکسان وارد کنید.' });
      setBusy(false);
      return;
    }
    const res = await confirmPasswordResetAction(identifier.trim(), otp.trim(), next).catch(() => null);
    setBusy(false);
    if (!res) {
      setErr({ message: 'ارتباط با سامانه برقرار نشد.', nextStep: 'اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.' });
      return;
    }
    if (!res.ok) {
      setErr({ message: res.error || 'تغییر رمز انجام نشد.', nextStep: (res as any).nextStep || 'کد تأیید و رمز جدید را بررسی کنید.' });
      return;
    }
    setStep('done');
  }

  return (
    <main dir="rtl" className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-sm border border-slate-200 p-6">
        <h1 className="text-xl font-black text-slate-900">بازیابی رمز عبور</h1>
        <p className="text-xs text-slate-500 mt-1 leading-6">
          کد تأیید به پیام‌رسان یا شماره موبایل ثبت‌شدهٔ شما ارسال می‌شود. شناسه، کد پرسنلی یا شماره دانشجویی شماست (کد ملی هم پذیرفته می‌شود).
        </p>

        {step === 'request' && (
          <div className="mt-5 space-y-3">
            <label className="block">
              <span className="text-xs font-bold text-slate-700">کد پرسنلی، شماره دانشجویی یا کد ملی</span>
              <input
                value={identifier}
                onChange={e => setIdentifier(toEnDigits(e.target.value))}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                inputMode="text"
                autoComplete="username"
                placeholder="شناسه کاربری"
                aria-describedby={err ? 'forgot-request-error' : undefined}
                aria-invalid={err ? true : undefined}
              />
            </label>
            {idLooksMobile && (
              <p className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-2xs leading-5 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
                به نظر می‌رسد شماره موبایل وارد کرده‌اید. شناسه، کد پرسنلی یا شماره دانشجویی شماست؛ موبایل را در فیلد پایین‌تر وارد کنید.
              </p>
            )}
            <label className="block">
              <span className="text-xs font-bold text-slate-700">شماره موبایل ثبت‌شده (اختیاری)</span>
              <input
                value={mobile}
                onChange={e => setMobile(toEnDigits(e.target.value))}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                inputMode="numeric"
                autoComplete="tel"
                placeholder="09xxxxxxxxx"
                dir="ltr"
                aria-describedby={err ? 'forgot-request-error forgot-mobile-hint' : 'forgot-mobile-hint'}
              />
              <span id="forgot-mobile-hint" className="mt-1 block text-2xs leading-5 text-slate-500">
                اگر وارد کنید، کد فقط برای حساب‌هایی با همین شماره ارسال می‌شود. اگر مطمئن نیستید خالی بگذارید.
              </span>
            </label>
            {err && <div id="forgot-request-error"><ErrorNotice message={err.message} nextStep={err.nextStep} /></div>}
            <button onClick={request} disabled={busy} aria-busy={busy} className="w-full rounded-xl bg-indigo-900 text-white py-2.5 text-sm font-bold disabled:opacity-60">
              {busy ? 'در حال ارسال...' : 'ارسال کد تأیید'}
            </button>
            <a href="/login" className="block text-center text-xs text-indigo-700 font-bold hover:underline">بازگشت به ورود</a>
          </div>
        )}

        {step === 'confirm' && (
          <div className="mt-5 space-y-3">
            <p className="rounded-xl bg-emerald-50 text-emerald-800 text-xs p-3 leading-6">
              اگر شناسه واردشده معتبر باشد، کد تأیید ارسال شده است. کد را وارد کنید و رمز جدید بسازید.
            </p>
            <label className="block">
              <span className="text-xs font-bold text-slate-700">کد تأیید ۶ رقمی</span>
              <input
                value={otp}
                onChange={e => setOtp(toEnDigits(e.target.value).replace(/\D/g, '').slice(0, 6))}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm tracking-[0.4em] text-center"
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="------"
                aria-describedby={err ? 'forgot-confirm-error' : undefined}
              />
            </label>
            <label className="block">
              <span className="text-xs font-bold text-slate-700">رمز عبور جدید</span>
              <input
                type="password"
                value={next}
                onChange={e => setNext(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                autoComplete="new-password"
                aria-describedby={err ? 'forgot-confirm-error' : undefined}
              />
            </label>
            <label className="block">
              <span className="text-xs font-bold text-slate-700">تکرار رمز عبور جدید</span>
              <input
                type="password"
                value={confirm}
                onChange={e => setConfirm(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                autoComplete="new-password"
                aria-describedby={err ? 'forgot-confirm-error' : undefined}
              />
            </label>
            {err && <div id="forgot-confirm-error"><ErrorNotice message={err.message} nextStep={err.nextStep} /></div>}
            <button onClick={submit} disabled={busy} aria-busy={busy} className="w-full rounded-xl bg-indigo-900 text-white py-2.5 text-sm font-bold disabled:opacity-60">
              {busy ? 'در حال بررسی...' : 'ثبت رمز جدید'}
            </button>
            <button type="button" className="w-full text-xs text-slate-500 hover:underline" disabled={busy} aria-busy={busy} onClick={() => { setStep('request'); setErr(null); setOtp(''); }}>
              ارسال دوباره کد
            </button>
          </div>
        )}

        {step === 'done' && (
          <div className="mt-5 space-y-3">
            <div className="rounded-xl bg-emerald-50 text-emerald-800 text-sm p-4 font-bold">رمز عبور با موفقیت تغییر کرد.</div>
            <a href="/login" className="block w-full text-center rounded-xl bg-indigo-900 text-white py-2.5 text-sm font-bold">ورود به سامانه</a>
          </div>
        )}
      </div>
    </main>
  );
}
