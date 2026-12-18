'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { homeForClient } from './roles';
import { chooseLoginAccountAction, loginAndReport } from './actions';
import { toEnDigits } from '@/lib/persian-search';
import ErrorNotice from '@/components/ui/ErrorNotice';

type Candidate = {
  id: number;
  name: string;
  staffCodes: string[];
  universityTitle: string | null;
  roles: string[];
};

type ErrState = { message: string; nextStep?: string } | null;

/** کارت ورود اصلی */
export default function LoginCard({
  rememberDays = 0,
  rememberDaysLabel = '',
  defaultRemember = false,
}: {
  rememberDays?: number;
  rememberDaysLabel?: string;
  defaultRemember?: boolean;
}) {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [pass, setPass] = useState('');
  const [err, setErr] = useState<ErrState>(null);
  const [busy, setBusy] = useState(false);
  const [choice, setChoice] = useState<{ token: string; candidates: Candidate[] } | null>(null);
  const [remember, setRemember] = useState(rememberDays > 0 && defaultRemember);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setReady(true);
    const e = new URLSearchParams(window.location.search).get('e');
    if (e === 'norole') {
      setErr({
        message: 'حساب شما شناسایی شد اما نقشی برای ورود ندارد.',
        nextStep: 'با مدیر سامانه تماس بگیرید تا نقش مناسب برای شما فعال شود.',
      });
    }
    if (e === 'expired') {
      setErr({
        message: 'نشست شما منقضی شده است.',
        nextStep: 'برای ادامه دوباره وارد شوید.',
      });
    }
  }, []);

  function afterOk(mustChange?: boolean) {
    if (mustChange) {
      router.replace('/change-password');
      router.refresh();
      return;
    }
    router.replace(homeForClient());
    router.refresh();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!code.trim() || !pass) {
      setErr({
        message: 'شناسه کاربری و رمز عبور را وارد کنید.',
        nextStep: 'شناسه می‌تواند کد ملی، کد دانشجویی یا نام کاربری باشد.',
      });
      return;
    }
    setBusy(true);
    setErr(null);
    setChoice(null);
    let res: Awaited<ReturnType<typeof loginAndReport>> | null;
    try {
      res = await loginAndReport(code, pass, remember);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e ?? '');
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setErr({
          message: 'اتصال اینترنت برقرار نیست.',
          nextStep: 'اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.',
        });
      } else if (/failed to fetch|network|load failed|timeout/i.test(msg)) {
        setErr({
          message: 'ارتباط با سامانه برقرار نشد.',
          nextStep: 'اتصال اینترنت را بررسی کنید. اگر مشکل ادامه داشت، چند لحظه بعد دوباره تلاش کنید.',
        });
      } else {
        setErr({
          message: 'ورود انجام نشد.',
          nextStep: 'دوباره تلاش کنید. اگر مشکل ادامه داشت با پشتیبانی تماس بگیرید.',
        });
      }
      setBusy(false);
      return;
    }
    if (!res) {
      setErr({
        message: 'پاسخی از سامانه دریافت نشد.',
        nextStep: 'صفحه را تازه‌سازی کنید و دوباره تلاش کنید.',
      });
      setBusy(false);
      return;
    }
    if ((res as { needChoice?: boolean }).needChoice) {
      const r = res as unknown as { token: string; candidates: Candidate[] };
      setChoice({ token: r.token, candidates: r.candidates || [] });
      setBusy(false);
      return;
    }
    if (!res.ok) {
      setErr({
        message: res.error || 'ورود انجام نشد.',
        nextStep: (res as { nextStep?: string }).nextStep || 'شناسه کاربری و رمز عبور را بررسی کنید.',
      });
      setBusy(false);
      return;
    }
    afterOk(res.mustChange);
  }

  async function pick(id: number) {
    if (!choice) return;
    setBusy(true);
    setErr(null);
    let res: Awaited<ReturnType<typeof chooseLoginAccountAction>> | null;
    try {
      res = await chooseLoginAccountAction(choice.token, id, remember);
    } catch (e) {
      setErr({
        message: 'انتخاب حساب انجام نشد.',
        nextStep: 'دوباره تلاش کنید. اگر مشکل ادامه داشت یک بار خارج شوید و دوباره وارد شوید.',
      });
      setBusy(false);
      return;
    }
    if (!res) {
      setErr({ message: 'پاسخی از سامانه دریافت نشد.', nextStep: 'دوباره تلاش کنید.' });
      setBusy(false);
      return;
    }
    if (!res.ok) {
      setErr({
        message: res.error || 'انتخاب حساب انجام نشد.',
        nextStep: (res as { nextStep?: string }).nextStep || 'دوباره تلاش کنید.',
      });
      setBusy(false);
      return;
    }
    afterOk(res.mustChange);
  }

  return (
    <form onSubmit={submit} method="post" className="card w-full space-y-4 shadow-2xl">
      <div className="text-center">
        <h2 className="text-base font-black text-slate-900">ورود به سامانه</h2>
        <p className="text-xs text-slate-500 mt-1">با کد ملی / کد دانشجویی / نام کاربری و رمز عبور وارد شوید.</p>
      </div>
      {!choice ? (
        <>
          <input
            className="input text-left"
            dir="ltr"
            placeholder="کد ملی یا کد دانشجویی"
            value={code}
            onChange={e => setCode(toEnDigits(e.target.value))}
            name="code"
            autoComplete="username"
            inputMode="text"
            enterKeyHint="next"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            aria-label="کد ملی یا کد دانشجویی"
          />
          <input
            className="input text-left"
            dir="ltr"
            type="password"
            placeholder="رمز عبور"
            value={pass}
            onChange={e => setPass(toEnDigits(e.target.value))}
            name="password"
            autoComplete="current-password"
            enterKeyHint="go"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            aria-label="رمز عبور"
          />
          {rememberDays > 0 && (
            <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-200">
              <input
                type="checkbox"
                checked={remember}
                onChange={e => setRemember(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-emerald-600"
              />
              <span className="leading-5">
                <b>این دستگاه را به خاطر بسپار</b>
                <span className="block text-2xs text-slate-500 dark:text-slate-400">
                  تا {rememberDaysLabel || rememberDays} روز برای ورود مجدد روی این دستگاه نیاز به رمز ندارید. در دستگاه‌های عمومی این گزینه را فعال نکنید.
                </span>
              </span>
            </label>
          )}
          {err && <ErrorNotice message={err.message} nextStep={err.nextStep} />}
          <button className="btn-primary w-full" disabled={!ready || busy}>{busy ? 'در حال بررسی...' : 'ورود'}</button>
          <p className="text-center text-xs">
            <a href="/forgot-password" className="font-bold text-indigo-700 hover:underline dark:text-indigo-300">رمز عبور را فراموش کرده‌اید؟</a>
          </p>
          <p className="text-center text-2xs text-slate-500 dark:text-slate-400 leading-5">
            برای ورود اول با شماره موبایل از گزینهٔ <b className="font-black text-slate-700 dark:text-slate-200">رمز یکبارمصرف</b> استفاده کنید.
            {' '}<a href="/help?tab=shared" className="text-indigo-700 dark:text-indigo-300 font-bold hover:underline">راهنمای ورود</a>
          </p>
        </>
      ) : (
        <>
          <p className="rounded-xl bg-amber-50 p-2 text-center text-sm font-bold text-amber-900 dark:border dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
            بیش از یک حساب با این شناسه پیدا شد. حساب موردنظر را انتخاب کنید.
          </p>
          <div className="space-y-2">
            {choice.candidates.map(c => (
              <button
                key={c.id}
                type="button"
                disabled={busy}
                onClick={() => pick(c.id)}
                className="w-full rounded-xl border border-slate-200 bg-white p-3 text-right shadow-xs transition hover:border-emerald-500 hover:bg-emerald-50 disabled:opacity-60"
              >
                <span className="block text-sm font-extrabold text-slate-900">{c.name}</span>
                <span className="mt-0.5 block text-xs text-slate-500">
                  {c.staffCodes.length ? `کد پرسنلی: ${c.staffCodes.join('، ')}` : 'بدون کد پرسنلی'}
                  {c.universityTitle ? ` — ${c.universityTitle}` : ''}
                </span>
              </button>
            ))}
          </div>
          {err && <ErrorNotice message={err.message} nextStep={err.nextStep} />}
          <button type="button" className="w-full text-center text-xs text-slate-500 hover:underline" disabled={busy} onClick={() => { setChoice(null); setErr(null); }}>
            بازگشت به ورود
          </button>
        </>
      )}
    </form>
  );
}
