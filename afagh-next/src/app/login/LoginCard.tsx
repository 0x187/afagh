'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { homeForClient } from './roles';
import { chooseLoginAccountAction, loginAndReport, loginWithOtpAction, requestLoginOtpAction } from './actions';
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

/** آیا متن واردشده شبیه شماره موبایل ایران است؟ (برای هشدار زیر فیلد شناسه) */
function looksLikeMobileInput(v: string): boolean {
  return /^09\d{9}$/.test(v.replace(/\D/g, ''));
}

/** خطای شبکه/استثنا → پیام کاربرپسند (هرگز متن خام انگلیسی نمایش داده نمی‌شود) */
function errFromException(e: unknown, fallback: string): ErrState {
  const msg = e instanceof Error ? e.message : String(e ?? '');
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { message: 'اتصال اینترنت برقرار نیست.', nextStep: 'اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.' };
  }
  if (/failed to fetch|network|load failed|timeout/i.test(msg)) {
    return { message: 'ارتباط با سامانه برقرار نشد.', nextStep: 'اتصال اینترنت را بررسی کنید. اگر مشکل ادامه داشت، چند لحظه بعد دوباره تلاش کنید.' };
  }
  return { message: fallback, nextStep: 'دوباره تلاش کنید. اگر مشکل ادامه داشت با پشتیبانی تماس بگیرید.' };
}

/** کارت ورود اصلی — با سوییچ «رمز» / «کد یکبارمصرف» (اگر تنظیم LOGIN_OTP_ENABLED روشن باشد) */
export default function LoginCard({
  rememberDays = 0,
  rememberDaysLabel = '',
  defaultRemember = false,
  otpEnabled = false,
  govSsoEnabled = false,
  initialChoice = null,
}: {
  rememberDays?: number;
  rememberDaysLabel?: string;
  defaultRemember?: boolean;
  otpEnabled?: boolean;
  /** دکمهٔ «پنجرهٔ واحد خدمات دولت» فقط وقتی env کامل پیکربندی شده باشد */
  govSsoEnabled?: boolean;
  /** انتخاب حسابِ برگشتی از callback SSO (کوکی httpOnly) — همان UI انتخاب قبلی */
  initialChoice?: { token: string; candidates: Candidate[] } | null;
}) {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [pass, setPass] = useState('');
  const [err, setErr] = useState<ErrState>(null);
  const [busy, setBusy] = useState(false);
  const [choice, setChoice] = useState<{ token: string; candidates: Candidate[] } | null>(initialChoice);
  const [remember, setRemember] = useState(rememberDays > 0 && defaultRemember);
  const [ready, setReady] = useState(false);
  // ── ورود با کد یکبارمصرف ──
  const [mode, setMode] = useState<'password' | 'otp'>('password');
  const [otpSent, setOtpSent] = useState(false);
  const [otp, setOtp] = useState('');
  const [otpMobile, setOtpMobile] = useState('');
  const [info, setInfo] = useState<string | null>(null);
  // مسیر بازگشت پس از ورود دولتی (از `?next=` صفحهٔ ورود؛ فقط مسیر داخلی)
  const [nextPath, setNextPath] = useState('');

  useEffect(() => {
    setReady(true);
    const params = new URLSearchParams(window.location.search);
    const e = params.get('e');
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
    if (e === 'govsso') {
      // شکست/انصرافِ ورود با پنجرهٔ واحد — پیام عمومی واحد؛ بدون افشاء جزئیات
      setErr({
        message: 'ورود با پنجرهٔ واحد خدمات دولت انجام نشد.',
        nextStep: 'دوباره تلاش کنید یا با کد کاربری و رمز عبور وارد شوید.',
      });
    }
    // مسیر بازگشت برای دکمهٔ ورود دولتی — فقط مسیر داخلیِ امن
    const nx = params.get('next');
    if (nx && nx.startsWith('/') && !nx.startsWith('//')) setNextPath(nx);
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

  function switchMode(m: 'password' | 'otp') {
    if (m === mode) return;
    setMode(m);
    setErr(null);
    setInfo(null);
    setOtp('');
    setOtpSent(false);
    setOtpMobile('');
    setPass('');
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (mode === 'otp') {
      await submitOtp();
      return;
    }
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
    setInfo(null);
    let res: Awaited<ReturnType<typeof loginAndReport>> | null;
    try {
      res = await loginAndReport(code, pass, remember);
    } catch (e) {
      setErr(errFromException(e, 'ورود انجام نشد.'));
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

  /** درخواست کد یکبارمصرف — پاسخ سرور همیشه عمومی است (بدون افشاء وجود حساب) */
  async function sendOtp() {
    if (!code.trim()) {
      setErr({
        message: 'شناسه کاربری را وارد کنید.',
        nextStep: 'کد پرسنلی یا شماره دانشجویی خود را وارد کنید.',
      });
      return;
    }
    setBusy(true);
    setErr(null);
    setInfo(null);
    let res: Awaited<ReturnType<typeof requestLoginOtpAction>> | null = null;
    // یک تلاش مجدد خودکار فقط روی خطای استثنای ارتباط (مثلاً قطع شدن درخواست
    // وسط بازسازی سرویس هنگام به‌روزرسانی)؛ پاسخ خطای ساخت‌یافتهٔ سرور
    // (مثل سقف نرخ تلاش) عمداً تلاش مجدد نمی‌شود. اگر تلاش اول رسیده و پاسخ
    // گم شده باشد، کد دوم همان کد معتبر نهایی است (کد قبلی باطل می‌شود).
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        res = await requestLoginOtpAction(code, otpMobile);
        break;
      } catch (e) {
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 2500));
          continue;
        }
        setErr(errFromException(e, 'ارسال کد انجام نشد.'));
        setBusy(false);
        return;
      }
    }
    if (!res) {
      setErr({ message: 'پاسخی از سامانه دریافت نشد.', nextStep: 'صفحه را تازه‌سازی کنید و دوباره تلاش کنید.' });
      setBusy(false);
      return;
    }
    if (!res.ok) {
      setErr({
        message: res.error || 'ارسال کد انجام نشد.',
        nextStep: (res as { nextStep?: string }).nextStep || 'چند دقیقه صبر کنید و سپس دوباره تلاش کنید.',
      });
      setBusy(false);
      return;
    }
    setOtpSent(true);
    setOtp('');
    setInfo(res.message || 'کد تأیید برای شما ارسال شد. کد تا ۵ دقیقه معتبر است.');
    setBusy(false);
  }

  /** تأیید کد و ورود (در صورت چندحسابی، انتخاب حساب مانند ورود رمزی) */
  async function submitOtp() {
    if (!code.trim()) {
      setErr({ message: 'شناسه کاربری را وارد کنید.', nextStep: 'کد پرسنلی یا شماره دانشجویی خود را وارد کنید.' });
      return;
    }
    if (!otpSent) {
      setErr({ message: 'کد تأیید هنوز ارسال نشده است.', nextStep: 'اول دکمهٔ «ارسال کد تأیید» را بزنید.' });
      return;
    }
    if (!/^\d{6}$/.test(otp)) {
      setErr({ message: 'کد تأیید باید ۶ رقم باشد.', nextStep: 'کد دریافتی از پیام‌رسان را کامل وارد کنید.' });
      return;
    }
    setBusy(true);
    setErr(null);
    setInfo(null);
    setChoice(null);
    let res: Awaited<ReturnType<typeof loginWithOtpAction>> | null;
    try {
      res = await loginWithOtpAction(code, otp, remember);
    } catch (e) {
      setErr(errFromException(e, 'ورود انجام نشد.'));
      setBusy(false);
      return;
    }
    if (!res) {
      setErr({ message: 'پاسخی از سامانه دریافت نشد.', nextStep: 'صفحه را تازه‌سازی کنید و دوباره تلاش کنید.' });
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
        nextStep: (res as { nextStep?: string }).nextStep || 'کد تأیید را بررسی کنید و دوباره تلاش کنید.',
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

  const idLooksMobile = looksLikeMobileInput(code);
  const tabCls = (active: boolean) =>
    `rounded-lg px-2 py-2 text-xs transition ${active
      ? 'bg-white font-black text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
      : 'font-bold text-slate-500 hover:text-slate-700 dark:text-slate-400'}`;

  return (
    <form onSubmit={submit} method="post" className="card w-full space-y-4 shadow-2xl">
      <div className="text-center">
        <h2 className="text-base font-black text-slate-900">ورود به سامانه</h2>
        <p className="text-xs text-slate-500 mt-1">
          {mode === 'password'
            ? 'با کد ملی / کد دانشجویی / نام کاربری و رمز عبور وارد شوید.'
            : 'کد ۶ رقمی به پیام‌رسان ثبت‌شدهٔ شما ارسال می‌شود.'}
        </p>
      </div>
      {!choice ? (
        <>
          {otpEnabled && (
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800" role="tablist" aria-label="روش ورود">
              <button type="button" role="tab" aria-selected={mode === 'password'} onClick={() => switchMode('password')} className={tabCls(mode === 'password')}>
                ورود با رمز
              </button>
              <button type="button" role="tab" aria-selected={mode === 'otp'} onClick={() => switchMode('otp')} className={tabCls(mode === 'otp')}>
                ورود با کد یکبارمصرف
              </button>
            </div>
          )}
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-200">شناسهٔ کاربری</span>
            <input
              className="input text-left"
              dir="ltr"
              placeholder="کد ملی یا کد کاربری"
              value={code}
              onChange={e => setCode(toEnDigits(e.target.value))}
              name="code"
              autoComplete="username"
              inputMode="text"
              enterKeyHint="next"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              aria-label="کد ملی یا کد کاربری"
              aria-describedby={err ? 'login-error' : undefined}
            />
          </label>
          {idLooksMobile && (
            <p className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-2xs leading-5 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
              {mode === 'password'
                ? 'به نظر می‌رسد شماره موبایل وارد کرده‌اید. شناسه، کد پرسنلی یا شماره دانشجویی شماست؛ در ورود با رمز، موبایل پذیرفته نمی‌شود.'
                : 'به نظر می‌رسد شماره موبایل وارد کرده‌اید. شناسه، کد پرسنلی یا شماره دانشجویی شماست؛ موبایل را در فیلد اختصاصی پایین‌تر (اختیاری) وارد کنید.'}
            </p>
          )}
          {mode === 'password' ? (
            <label className="block">
              <span className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-200">رمز عبور</span>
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
                aria-describedby={err ? 'login-error' : undefined}
              />
            </label>
          ) : (
            <>
              {!otpSent && (
                <label className="block">
                  <span className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-200">شماره موبایل ثبت‌شده (اختیاری)</span>
                  <input
                    className="input text-left"
                    dir="ltr"
                    placeholder="09xxxxxxxxx"
                    value={otpMobile}
                    onChange={e => setOtpMobile(toEnDigits(e.target.value))}
                    inputMode="numeric"
                    autoComplete="tel"
                    enterKeyHint="next"
                    spellCheck={false}
                    aria-label="شماره موبایل ثبت‌شده، اختیاری"
                    aria-describedby={err ? 'login-error' : undefined}
                  />
                </label>
              )}
              {otpSent && (
                <label className="block">
                  <span className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-200">کد تأیید ۶ رقمی</span>
                  <input
                    className="input text-center tracking-[0.4em]"
                    dir="ltr"
                    placeholder="کد ۶ رقمی"
                    value={otp}
                    onChange={e => setOtp(toEnDigits(e.target.value).replace(/\D/g, '').slice(0, 6))}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    enterKeyHint="go"
                    spellCheck={false}
                    aria-label="کد تأیید ۶ رقمی"
                    aria-describedby={err ? 'login-error' : undefined}
                  />
                </label>
              )}
            </>
          )}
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
          {err && <div id="login-error"><ErrorNotice message={err.message} nextStep={err.nextStep} /></div>}
          {info && !err && (
            <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-2xs leading-5 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
              {info}
            </p>
          )}
          {mode === 'password' ? (
            <button className="btn-primary w-full" disabled={!ready || busy} aria-busy={busy}>{busy ? 'در حال بررسی...' : 'ورود'}</button>
          ) : !otpSent ? (
            <button type="button" className="btn-primary w-full" disabled={!ready || busy} aria-busy={busy} onClick={sendOtp}>
              {busy ? 'در حال ارسال...' : 'ارسال کد تأیید'}
            </button>
          ) : (
            <button className="btn-primary w-full" disabled={!ready || busy} aria-busy={busy}>
              {busy ? 'در حال بررسی...' : 'ورود با کد'}
            </button>
          )}
          {/* ── ورود با پنجرهٔ واحد خدمات دولت — فقط وقتی env کامل پیکربندی شده
              باشد (در غیر این صورت `govSsoEnabled`=false و این بخش رندر نمی‌شود)؛
              پس از تأیید هویت بیرونی، callback کد ملی را با حساب‌ها تطبیق می‌دهد. */}
          {govSsoEnabled && (
            <>
              <div className="flex items-center gap-3 text-2xs text-slate-400 dark:text-slate-500" aria-hidden>
                <span className="h-px flex-1 bg-slate-200 dark:bg-slate-700" />
                <span>یا</span>
                <span className="h-px flex-1 bg-slate-200 dark:bg-slate-700" />
              </div>
              <a
                href={nextPath ? `/api/auth/gov-sso/start?next=${encodeURIComponent(nextPath)}` : '/api/auth/gov-sso/start'}
                className="block w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-center text-xs font-black text-slate-700 transition hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                ورود با پنجرهٔ واحد خدمات دولت
              </a>
            </>
          )}
          {mode === 'otp' && otpSent && (
            <p className="text-center text-xs">
              <button
                type="button"
                className="font-bold text-indigo-700 hover:underline dark:text-indigo-300 disabled:opacity-60"
                disabled={busy}
                onClick={sendOtp}
              >
                ارسال مجدد کد
              </button>
            </p>
          )}
          <p className="text-center text-xs">
            <a href="/forgot-password" className="font-bold text-indigo-700 hover:underline dark:text-indigo-300">رمز عبور را فراموش کرده‌اید؟</a>
          </p>
          <p className="text-center text-2xs text-slate-500 dark:text-slate-400 leading-5">
            {mode === 'password' ? (
              otpEnabled ? (
                <>
                  برای ورود بدون رمز از گزینهٔ <b className="font-black text-slate-700 dark:text-slate-200">کد یکبارمصرف</b> استفاده کنید؛ کد به پیام‌رسان ثبت‌شدهٔ شما ارسال می‌شود.
                </>
              ) : (
                <>اگر رمز اولیهٔ خود را ندارید از بازیابی رمز استفاده کنید.</>
              )
            ) : (
              <>کد به پیام‌رسان ثبت‌شدهٔ شما ارسال می‌شود و تا ۵ دقیقه معتبر است. اگر کد دریافت نکردید، با رمز عبور وارد شوید.</>
            )}
            {/* لینک «راهنمای ورود» از داخل فرم حذف شد — فقط لینک بالای صفحه
                («📖 راهنمای ورود و حساب‌ها») می‌ماند تا تکرار نشود. */}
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
          {err && <div id="login-error-choice"><ErrorNotice message={err.message} nextStep={err.nextStep} /></div>}
          <button type="button" className="w-full text-center text-xs text-slate-500 hover:underline" disabled={busy} onClick={() => { setChoice(null); setErr(null); }}>
            بازگشت به ورود
          </button>
        </>
      )}
    </form>
  );
}
