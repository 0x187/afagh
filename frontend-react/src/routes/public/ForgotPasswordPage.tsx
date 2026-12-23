import { useState } from 'react';
import { Link } from 'react-router-dom';

import { apiPost } from '@/lib/api';
import { toEnDigits } from '@/lib/fa';

// ═══ /forgot-password — port of app/forgot-password/page.tsx ═══

type Err = { message: string; nextStep?: string } | null;

function ErrorNotice({ message, nextStep }: { message: string; nextStep?: string }) {
  return (
    <div role="alert" className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs leading-6 text-rose-800">
      <p className="font-bold">{message}</p>
      {nextStep ? <p>{nextStep}</p> : null}
    </div>
  );
}

export function ForgotPasswordPage() {
  const [step, setStep] = useState<'request' | 'confirm' | 'done'>('request');
  const [identifier, setIdentifier] = useState('');
  const [mobile, setMobile] = useState('');
  const [otp, setOtp] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [err, setErr] = useState<Err>(null);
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
    try {
      await apiPost('/auth/forgot-password/request', {
        identifier: identifier.trim(),
        mobile: mobile.trim(),
      });
      setStep('confirm');
    } catch (e) {
      setErr({
        message: e instanceof Error ? e.message : 'ارسال کد بازیابی انجام نشد.',
        nextStep: 'دوباره تلاش کنید.',
      });
    } finally {
      setBusy(false);
    }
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
    try {
      await apiPost('/auth/forgot-password/confirm', {
        identifier: identifier.trim(),
        otp: otp.trim(),
        newPassword: next,
      });
      setStep('done');
    } catch (e) {
      setErr({
        message: e instanceof Error ? e.message : 'تغییر رمز انجام نشد.',
        nextStep: 'کد تأیید و رمز جدید را بررسی کنید.',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main dir="rtl" className="flex min-h-screen items-center justify-center bg-slate-100 p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="text-xl font-black text-slate-900">بازیابی رمز عبور</h1>
        <p className="mt-1 text-xs leading-6 text-slate-500">
          کد تأیید به پیام‌رسان یا شماره موبایل ثبت‌شدهٔ شما ارسال می‌شود. شناسه، کد پرسنلی یا شماره دانشجویی شماست (کد ملی هم پذیرفته می‌شود).
        </p>

        {step === 'request' && (
          <div className="mt-5 space-y-3">
            <label className="block">
              <span className="text-xs font-bold text-slate-700">کد پرسنلی، شماره دانشجویی یا کد ملی</span>
              <input
                value={identifier}
                onChange={(e) => setIdentifier(toEnDigits(e.target.value))}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                inputMode="text"
                autoComplete="username"
                placeholder="شناسه کاربری"
              />
            </label>
            {idLooksMobile && (
              <p className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] leading-5 text-amber-900">
                به نظر می‌رسد شماره موبایل وارد کرده‌اید. شناسه، کد پرسنلی یا شماره دانشجویی شماست؛ موبایل را در فیلد پایین‌تر وارد کنید.
              </p>
            )}
            <label className="block">
              <span className="text-xs font-bold text-slate-700">شماره موبایل ثبت‌شده (اختیاری)</span>
              <input
                value={mobile}
                onChange={(e) => setMobile(toEnDigits(e.target.value))}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                inputMode="numeric"
                autoComplete="tel"
                placeholder="09xxxxxxxxx"
                dir="ltr"
              />
              <span className="mt-1 block text-[11px] leading-5 text-slate-500">
                اگر وارد کنید، کد فقط برای حساب‌هایی با همین شماره ارسال می‌شود. اگر مطمئن نیستید خالی بگذارید.
              </span>
            </label>
            {err && <ErrorNotice message={err.message} nextStep={err.nextStep} />}
            <button
              type="button"
              onClick={() => void request()}
              disabled={busy}
              aria-busy={busy}
              className="w-full rounded-xl bg-indigo-900 py-2.5 text-sm font-bold text-white disabled:opacity-60"
            >
              {busy ? 'در حال ارسال...' : 'ارسال کد تأیید'}
            </button>
            <Link to="/login" className="block text-center text-xs font-bold text-indigo-700 hover:underline">
              بازگشت به ورود
            </Link>
          </div>
        )}

        {step === 'confirm' && (
          <div className="mt-5 space-y-3">
            <p className="rounded-xl bg-emerald-50 p-3 text-xs leading-6 text-emerald-800">
              اگر شناسه واردشده معتبر باشد، کد تأیید ارسال شده است. کد را وارد کنید و رمز جدید بسازید.
            </p>
            <label className="block">
              <span className="text-xs font-bold text-slate-700">کد تأیید ۶ رقمی</span>
              <input
                value={otp}
                onChange={(e) => setOtp(toEnDigits(e.target.value).replace(/\D/g, '').slice(0, 6))}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-center text-sm tracking-[0.4em]"
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="------"
              />
            </label>
            <label className="block">
              <span className="text-xs font-bold text-slate-700">رمز عبور جدید</span>
              <input
                type="password"
                value={next}
                onChange={(e) => setNext(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                autoComplete="new-password"
              />
            </label>
            <label className="block">
              <span className="text-xs font-bold text-slate-700">تکرار رمز عبور جدید</span>
              <input
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                autoComplete="new-password"
              />
            </label>
            {err && <ErrorNotice message={err.message} nextStep={err.nextStep} />}
            <button
              type="button"
              onClick={() => void submit()}
              disabled={busy}
              aria-busy={busy}
              className="w-full rounded-xl bg-indigo-900 py-2.5 text-sm font-bold text-white disabled:opacity-60"
            >
              {busy ? 'در حال بررسی...' : 'ثبت رمز جدید'}
            </button>
            <button
              type="button"
              className="w-full text-xs text-slate-500 hover:underline"
              disabled={busy}
              onClick={() => {
                setStep('request');
                setErr(null);
                setOtp('');
              }}
            >
              ارسال دوباره کد
            </button>
          </div>
        )}

        {step === 'done' && (
          <div className="mt-5 space-y-3">
            <div className="rounded-xl bg-emerald-50 p-4 text-sm font-bold text-emerald-800">
              رمز عبور با موفقیت تغییر کرد.
            </div>
            <Link
              to="/login"
              className="block w-full rounded-xl bg-indigo-900 py-2.5 text-center text-sm font-bold text-white"
            >
              ورود به سامانه
            </Link>
          </div>
        )}
      </div>
    </main>
  );
}
