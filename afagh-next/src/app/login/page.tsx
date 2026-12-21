import Link from 'next/link';
import { cookies, headers } from 'next/headers';
import LoginCard from './LoginCard';
import ThemeToggle from '@/components/ThemeToggle';
import ShowcaseSlider from './ShowcaseSlider';
import UniversitySwitcher from './UniversitySwitcher';
import { candidateSummaries, rememberDeviceDays, type LoginCandidate } from '@/lib/auth';
import { govSsoEnabled } from '@/lib/gov-sso';
import { verifyTokenSignature } from '@/lib/verification';
import { getBool } from '@/lib/settings';
import { faDigits } from '@/lib/calendar';
import { getLoginShowcase, type ShowcaseNotice } from '@/lib/login-showcase';

export const metadata = { title: 'ورود | سامانه جامع آفاق' };
export const dynamic = 'force-dynamic';

const NOTICE_STYLE: Record<string, string> = {
  important: 'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-200',
  warning: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200',
  info: 'border-sky-200 bg-white/95 text-slate-700 dark:border-sky-800 dark:bg-slate-900 dark:text-slate-200',
};
const NOTICE_ICON: Record<string, string> = { important: '📢', warning: '⚠️', info: 'ℹ️' };

/**
 * پس‌زمینهٔ متحرک صفحهٔ ورود — بدون تصویر خارجی و کاملاً CSS:
 * هالهٔ چرخان (aurora) + سه گوی نورانی شناور + شبکهٔ هندسی ستارهٔ هشت‌پر (کاشی‌کاری ایرانی)
 * + پرتو نورِ آرام + وینیت برای خوانایی کارت ورود. با prefers-reduced-motion متوقف می‌شود.
 */
function LoginBackdrop() {
  return (
    <div aria-hidden className="login-bg pointer-events-none fixed inset-0 overflow-hidden">
      <div className="login-aurora" />
      <div className="login-orb login-orb-a" />
      <div className="login-orb login-orb-b" />
      <div className="login-orb login-orb-c" />
      <div className="login-pattern" />
      <div className="login-sheen" />
      <div className="login-vignette" />
    </div>
  );
}

function NoticeCard({ n }: { n: ShowcaseNotice }) {
  return (
    <div className={`rounded-2xl border p-3.5 shadow-sm ${NOTICE_STYLE[n.kind] ?? NOTICE_STYLE.info}`}>
      <p className="text-[13px] font-black flex items-center gap-1.5">
        <span>{NOTICE_ICON[n.kind] ?? 'ℹ️'}</span>
        <span>{n.title}</span>
      </p>
      {n.body ? <p className="mt-1 text-xs leading-6 opacity-90">{n.body}</p> : null}
    </div>
  );
}

export default async function LoginPage(props: { searchParams: Promise<{ u?: string; expired?: string }> }) {
  const sp = await props.searchParams;
  const show = await getLoginShowcase(sp.u);
  // «این دستگاه را به خاطر بسپار» — مدت از تنظیمات؛ ۰ = گزینه نمایش داده نمی‌شود.
  // روی موبایل پیش‌فرض روشن است (دستگاه شخصیِ کاربر)، روی رایانه پیش‌فرض خاموش
  // (کاربر ایستگاه‌های عمومی باید آگاهانه انتخاب کند).
  const rememberDays = await rememberDeviceDays().catch(() => 0);
  const ua = (await headers()).get('user-agent') ?? '';
  const defaultRemember = /android|iphone|ipad|ipod|mobile|samsungbrowser/i.test(ua);
  const rememberDaysLabel = rememberDays > 0 ? faDigits(rememberDays) : '';
  // ورود با کد یکبارمصرف — از تنظیمات پنل (LOGIN_OTP_ENABLED، پیش‌فرض روشن)
  const otpEnabled = await getBool('LOGIN_OTP_ENABLED').catch(() => true);
  // ── ورود با پنجرهٔ واحد خدمات دولت ──
  // دکمه فقط وقتی نمایش داده می‌شود که env کامل پیکربندی شده باشد (وجود/طول
  // کلیدها؛ مقدارها هرگز خوانده/چاپ نمی‌شوند). callback در حالت چندحسابی، توکن
  // انتخاب حساب را در کوکی httpOnly گذاشته و اینجا یک بار برای همان UI انتخاب
  // قبلیِ ورود رمزی خوانده می‌شود.
  const govSsoOn = govSsoEnabled();
  let govChoice: { token: string; candidates: LoginCandidate[] } | null = null;
  if (govSsoOn) {
    const govToken = (await cookies()).get('gov_sso_choice')?.value;
    if (govToken) {
      try {
        const v = await verifyTokenSignature<{ uids: string }>(govToken);
        if (v.ok) {
          const ids = String(v.payload.uids ?? '').split(',').map(Number).filter(Boolean);
          if (ids.length) govChoice = { token: govToken, candidates: await candidateSummaries(ids) };
        }
      } catch {
        /* توکن نامعتبر/منقضی → بدون انتخاب حساب؛ کاربر دوباره وارد می‌شود */
      }
    }
  }
  const important = show.notices.filter(n => n.kind === 'important');
  const rest = show.notices.filter(n => n.kind !== 'important');
  const uni = show.university;

  return (
    <main dir="rtl" className="relative min-h-screen overflow-hidden login-bg p-4 sm:p-8 flex items-start sm:items-center justify-center">
      <LoginBackdrop />
      <div className="relative z-10 w-full max-w-6xl grid gap-6 lg:grid-cols-5 items-start">
        {/* ── پنل معرفی / اسلایدر — فقط دسکتاپ ──
            بازخورد موبایل: صفحهٔ ورود در موبایل شلوغ بود (اسلایدر + معرفی +
            سلکتور دانشگاه + اطلاعیه‌ها). از زیرِ `lg` فقط بخش ورود می‌ماند؛
            نشانِ دانشگاه و تم در یک ردیفِ کوچک بالای کارت ورود. */}
        <div className="hidden lg:block order-1 space-y-4 lg:order-1 lg:col-span-3">
          <div className="flex items-center gap-4">
            {uni.logoUrl ? (
              <img src={uni.logoUrl} alt={uni.title} className="h-16 w-16 sm:h-20 sm:w-20 object-contain rounded-3xl bg-white p-2 shadow-xl ring-1 ring-emerald-900/10 dark:shadow-2xl dark:ring-0" />
            ) : (
              <div className="h-16 w-16 sm:h-20 sm:w-20 rounded-3xl bg-emerald-500 flex items-center justify-center font-black text-3xl text-emerald-950 shadow-xl ring-1 ring-emerald-700/20 dark:shadow-2xl">
                آ
              </div>
            )}
            <div>
              <h1 className="text-slate-900 dark:text-white font-black text-lg sm:text-2xl leading-9">{uni.title}</h1>
              <p className="text-emerald-700/80 dark:text-emerald-200/80 text-xs sm:text-sm mt-0.5">سامانه جامع آموزشی، مالی و پژوهشی</p>
            </div>
          </div>

          <div className="flex items-center justify-between">
            <UniversitySwitcher universities={show.universities} currentCode={uni.code} />
            <ThemeToggle />
          </div>

          <ShowcaseSlider slides={show.slides} />

          {rest.length > 0 && (
            <div className="space-y-2.5">
              {rest.map(n => (
                <NoticeCard key={n.id} n={n} />
              ))}
            </div>
          )}
        </div>

        {/* ── ستون ورود ── */}
        <div className="order-2 space-y-4 lg:order-2 lg:col-span-2 lg:sticky lg:top-6">
          {/* فقط در موبایل: نوارِ کوچکِ هویت (ارم + نام دانشگاه + تم) تا صفحه
              بدون معرفیِ بلند هم هویت دانشگاه را نشان دهد — بدون اسلایدر و
              اطلاعیه‌های جانبی که صفحه را شلوغ می‌کردند. */}
          <div className="flex items-center justify-between gap-3 lg:hidden">
            <div className="flex min-w-0 items-center gap-2.5">
              {uni.logoUrl ? (
                <img src={uni.logoUrl} alt="" className="h-10 w-10 shrink-0 object-contain rounded-xl bg-white p-1 shadow ring-1 ring-emerald-900/10" />
              ) : (
                <div className="h-10 w-10 shrink-0 rounded-xl bg-emerald-500 flex items-center justify-center font-black text-lg text-emerald-950 shadow">آ</div>
              )}
              <div className="min-w-0">
                <p className="truncate font-black text-sm text-slate-900 dark:text-white">{uni.title}</p>
                <p className="truncate text-2xs text-emerald-700/80 dark:text-emerald-200/70">سامانه جامع آموزشی، مالی و پژوهشی</p>
              </div>
            </div>
            <ThemeToggle />
          </div>
          {sp.expired === '1' && (
            <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3.5 text-xs font-bold leading-6 text-amber-900 shadow-sm">
              ⏰ به دلیل عدم فعالیت طولانی، نشست شما در این دستگاه بسته شد. لطفاً دوباره وارد شوید.
            </div>
          )}
          <LoginCard rememberDays={rememberDays} rememberDaysLabel={rememberDaysLabel} defaultRemember={defaultRemember} otpEnabled={otpEnabled} govSsoEnabled={govSsoOn} initialChoice={govChoice} />
          {important.length > 0 && (
            <div className="space-y-2.5">
              {important.map(n => (
                <NoticeCard key={n.id} n={n} />
              ))}
            </div>
          )}
          <p className="text-center text-2xs text-emerald-800/70 dark:text-emerald-200/60">
            <Link prefetch={false} href="/help?tab=shared" className="hover:underline">📖 راهنمای ورود و حساب‌ها</Link>
          </p>
        </div>
      </div>
    </main>
  );
}
