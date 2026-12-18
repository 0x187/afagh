import type { InputHTMLAttributes, ReactNode } from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import {
  APPLICANT_DPIA_VERSION,
  APPLICANT_PRIVACY_VERSION,
  APPLICANT_STEPS,
} from '@/lib/applicant-portal-core';
import {
  loadApplicantSessionView,
  readApplicantSession,
} from '@/lib/applicant-portal-server';
import {
  logoutApplicantAction,
  readApplicantFlash,
  requestAccessAction,
  saveApplicantStepAction,
  submitApplicantAction,
  verifyAccessAction,
} from './actions';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'پرتال خودخدمت داوطلب',
  robots: { index: false, follow: false },
};

const STEP_LABEL: Record<string, string> = {
  IDENTITY: 'اطلاعات هویتی',
  EDUCATION: 'اطلاعات آموزشی',
  SUPPLEMENTARY: 'اطلاعات تکمیلی و تماس اضطراری',
  FOREIGN: 'اطلاعات اتباع خارجی',
  CONFIRM: 'تأیید نهایی و پذیرشها',
};

function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className="w-full rounded-xl border border-slate-300 bg-white p-2.5 text-sm text-slate-900 outline-none focus:ring-2 focus:ring-indigo-500"
    />
  );
}

function PrimaryButton({ children }: { children: ReactNode }) {
  return (
    <button
      type="submit"
      className="w-full rounded-xl bg-indigo-900 py-2.5 text-xs font-black text-white transition hover:bg-indigo-950"
    >
      {children}
    </button>
  );
}

export default async function ApplicantPage({
  searchParams,
}: {
  searchParams?: Promise<{ step?: string }>;
}) {
  const sp = (await searchParams) ?? {};
  const flash = await readApplicantFlash();
  const ctx = await readApplicantSession();

  if (ctx) {
    const view = await loadApplicantSessionView(ctx);
    if (view.isLocked) redirect('/applicant/receipt');

    const requested = String(sp.step ?? '').toUpperCase();
    let step = APPLICANT_STEPS.includes(requested as (typeof APPLICANT_STEPS)[number])
      ? requested
      : view.next ?? 'CONFIRM';
    if (step === 'FOREIGN' && !view.form.isForeignNational) {
      step = view.next && view.next !== 'FOREIGN' ? view.next : 'CONFIRM';
    }
    const stepIndex = APPLICANT_STEPS.indexOf(step as (typeof APPLICANT_STEPS)[number]);

    return (
      <main className="min-h-screen bg-slate-100 px-4 py-10 font-sans" dir="rtl">
        <div className="mx-auto w-full max-w-2xl space-y-5">
          <header className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h1 className="text-lg font-black text-slate-900">تکمیل اطلاعات ثبتنام</h1>
                <p className="mt-1 text-2xs text-slate-500">
                  کد ملی: <span dir="ltr" className="font-mono">{view.maskedNationalCode}</span>
                  {' · '}موبایل: <span dir="ltr" className="font-mono">{view.maskedMobile}</span>
                </p>
              </div>
              <form action={logoutApplicantAction}>
                <button type="submit" className="rounded-lg border border-slate-300 px-3 py-1.5 text-2xs font-bold text-slate-600 hover:bg-slate-50">
                  خروج
                </button>
              </form>
            </div>

            <div className="mt-5 flex gap-1.5" aria-label="مراحل ثبتنام">
              {APPLICANT_STEPS.map((s, i) => (
                <div key={s} className="flex-1">
                  <div className={`h-1.5 rounded-full ${i <= stepIndex ? 'bg-indigo-700' : 'bg-slate-200'}`} />
                  <p className={`mt-1 text-center text-2xs ${i === stepIndex ? 'font-black text-indigo-900' : 'text-slate-400'}`}>
                    {STEP_LABEL[s]}
                  </p>
                </div>
              ))}
            </div>
          </header>

          {flash.error ? (
            <p className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-800">{flash.error}</p>
          ) : null}
          {flash.notice ? (
            <p className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-800">{flash.notice}</p>
          ) : null}

          <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="mb-4 text-sm font-black text-slate-900">{STEP_LABEL[step]}</h2>

            {step === 'IDENTITY' ? (
              <form action={saveApplicantStepAction} className="space-y-4">
                <input type="hidden" name="step" value="IDENTITY" />
                <div className="rounded-xl bg-slate-50 p-3 text-2xs text-slate-600">
                  <p>نام و نام خانوادگی ثبتشده: <b className="text-slate-900">{view.fullName || '—'}</b></p>
                  <p className="mt-1">کد ملی: <span dir="ltr" className="font-mono">{view.maskedNationalCode}</span> (قفل)</p>
                  <p className="mt-1">در صورت مغایرت با آموزش تماس بگیرید.</p>
                </div>
                <label className="block">
                  <span className="mb-1 block text-2xs font-bold text-slate-600">شمارهٔ موبایل</span>
                  <Input name="mobile" dir="ltr" inputMode="numeric" maxLength={11} placeholder={view.maskedMobile} />
                </label>
                <PrimaryButton>ذخیره و ادامه</PrimaryButton>
              </form>
            ) : null}

            {step === 'EDUCATION' ? (
              <form action={saveApplicantStepAction} className="space-y-4">
                <input type="hidden" name="step" value="EDUCATION" />
                <p className="rounded-xl bg-slate-50 p-3 text-2xs leading-6 text-slate-600">
                  اطلاعات آموزشی از پروندهٔ سنجش خوانده میشود و قابل تغییر توسط داوطلب نیست. با تأیید این مرحله، صحت آن را میپذیرید.
                </p>
                <PrimaryButton>تأیید اطلاعات آموزشی</PrimaryButton>
              </form>
            ) : null}

            {step === 'SUPPLEMENTARY' ? (
              <form action={saveApplicantStepAction} className="space-y-4">
                <input type="hidden" name="step" value="SUPPLEMENTARY" />
                <p className="rounded-xl bg-slate-50 p-3 text-2xs leading-6 text-slate-600">
                  این اطلاعات را خودتان وارد میکنید و تا پیش از ثبت نهایی قابل ویرایش است. نشانی و تماس اضطراری برای اطلاعرسانی و پیگیری پرونده استفاده میشود.
                </p>
                <label className="block">
                  <span className="mb-1 block text-2xs font-bold text-slate-600">نشانی محل سکونت</span>
                  <textarea
                    name="address"
                    required
                    maxLength={300}
                    defaultValue={view.form.address}
                    rows={2}
                    className="w-full rounded-xl border border-slate-300 bg-white p-2.5 text-sm text-slate-900 outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </label>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1 block text-2xs font-bold text-slate-600">کد پستی (۱۰ رقم)</span>
                    <Input name="postalCode" required inputMode="numeric" maxLength={10} defaultValue={view.form.postalCode} dir="ltr" />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-2xs font-bold text-slate-600">نام پدر</span>
                    <Input name="fatherName" required maxLength={100} defaultValue={view.form.fatherName} />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-2xs font-bold text-slate-600">نام مادر</span>
                    <Input name="motherName" required maxLength={100} defaultValue={view.form.motherName} />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-2xs font-bold text-slate-600">نسبت تماس اضطراری (اختیاری)</span>
                    <Input name="emergencyContactRelation" maxLength={50} defaultValue={view.form.emergencyContactRelation} />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-2xs font-bold text-slate-600">نام تماس اضطراری</span>
                    <Input name="emergencyContactName" required maxLength={100} defaultValue={view.form.emergencyContactName} />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-2xs font-bold text-slate-600">موبایل تماس اضطراری</span>
                    <Input name="emergencyContactPhone" required inputMode="numeric" maxLength={11} defaultValue={view.form.emergencyContactPhone} dir="ltr" />
                  </label>
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input type="checkbox" name="isForeignNational" defaultChecked={view.form.isForeignNational} className="h-4 w-4" />
                  دانشجوی بینالمللی / تابعیت غیرایرانی دارم.
                </label>
                <PrimaryButton>ذخیره و ادامه</PrimaryButton>
              </form>
            ) : null}

            {step === 'FOREIGN' && view.form.isForeignNational ? (
              <form action={saveApplicantStepAction} className="space-y-4">
                <input type="hidden" name="step" value="FOREIGN" />
                <p className="rounded-xl bg-slate-50 p-3 text-2xs leading-6 text-slate-600">
                  اطلاعات اتباع خارجی برای تشکیل پرونده و هماهنگی مجوز تحصیل ضروری است.
                </p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1 block text-2xs font-bold text-slate-600">تابعیت</span>
                    <Input name="nationality" required maxLength={60} defaultValue={view.form.nationality} />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-2xs font-bold text-slate-600">شمارهٔ پاسپورت</span>
                    <Input name="passportNo" required maxLength={30} defaultValue={view.form.passportNo} dir="ltr" />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-2xs font-bold text-slate-600">شمارهٔ مجوز اقامت/تحصیل</span>
                    <Input name="permitNo" required maxLength={30} defaultValue={view.form.permitNo} dir="ltr" />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-2xs font-bold text-slate-600">کشور محل اقامت</span>
                    <Input name="residenceCountry" required maxLength={60} defaultValue={view.form.residenceCountry} />
                  </label>
                </div>
                <PrimaryButton>ذخیره و ادامه</PrimaryButton>
              </form>
            ) : null}

            {step === 'CONFIRM' ? (
              <div className="space-y-4">
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-2xs font-bold leading-6 text-amber-900">
                  پس از ثبت نهایی، اطلاعات قفل میشود و کد رهگیری صادر میگردد. دیگر امکان ویرایش نخواهید داشت.
                  پرونده برای بازبینی به آموزش ارسال میشود و شمارهٔ دانشجویی تنها پس از تأیید نهایی آموزش تخصیص داده میشود.
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-2xs leading-6 text-slate-600">
                  <p><b className="text-slate-800">ارزیابی اثر حفاظت داده (DPIA) — نسخهٔ {APPLICANT_DPIA_VERSION}:</b> دادههای هویتی و تماس شما رمزنگاری و فقط برای فرایند پذیرش و با دسترسی محدود پردازش میشود؛ فیلدهای حساس در نمایش اداری ماسک میشوند.</p>
                  <p className="mt-1"><b className="text-slate-800">سیاست حفظ حریم خصوصی — نسخهٔ {APPLICANT_PRIVACY_VERSION}:</b> با ثبت نهایی، پردازش دادهها برای پذیرش، صدور شمارهٔ دانشجویی و اطلاعرسانیهای مرتبط را میپذیرید.</p>
                </div>
                <form action={saveApplicantStepAction} className="space-y-3">
                  <input type="hidden" name="step" value="CONFIRM" />
                  <label className="flex items-center gap-2 text-xs text-slate-700">
                    <input type="checkbox" name="accepted" required className="h-4 w-4" />
                    صحت اطلاعات هویتی، آموزشی و تکمیلی را تأیید میکنم.
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-700">
                    <input type="checkbox" name="ackLock" required className="h-4 w-4" />
                    قفل شدن اطلاعات پس از ثبت نهایی را میپذیرم.
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-700">
                    <input type="checkbox" name="dpiaAccepted" required className="h-4 w-4" />
                    مطالعه و پذیرش ارزیابی اثر حفاظت داده (DPIA) را تأیید میکنم.
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-700">
                    <input type="checkbox" name="privacyAccepted" required className="h-4 w-4" />
                    سیاست حفظ حریم خصوصی را مطالعه و میپذیرم.
                  </label>
                  <PrimaryButton>ذخیرهٔ تأییدیه</PrimaryButton>
                </form>
                {view.next === null ? (
                  <form action={submitApplicantAction}>
                    <PrimaryButton>ثبت نهایی و صدور کد رهگیری</PrimaryButton>
                  </form>
                ) : null}
              </div>
            ) : null}
          </section>

          {view.trackingCode ? (
            <Link prefetch={false} href="/applicant/receipt" className="inline-block text-xs font-bold text-indigo-700 hover:underline">
              مشاهده و چاپ رسید ثبتنام
            </Link>
          ) : null}
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-100 px-4 py-10 font-sans" dir="rtl">
      <div className="mx-auto w-full max-w-4xl space-y-5">
        <header className="rounded-3xl border border-slate-200 bg-white p-6 text-center shadow-sm">
          <h1 className="text-lg font-black text-slate-900">پرتال خودخدمت داوطلب</h1>
          <p className="mt-1 text-2xs text-slate-500">
            تکمیل اطلاعات، پیگیری وضعیت و چاپ رسید ثبتنام پیش از صدور شمارهٔ دانشجویی
          </p>
        </header>

        {flash.error ? (
          <p className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-center text-xs font-bold text-rose-800">{flash.error}</p>
        ) : null}
        {flash.notice ? (
          <p className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-center text-xs font-bold text-emerald-800">{flash.notice}</p>
        ) : null}

        <div className="grid gap-5 md:grid-cols-2">
          <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="mb-1 text-sm font-black text-slate-900">دریافت کد دسترسی</h2>
            <p className="mb-4 text-2xs leading-6 text-slate-500">
              کد ملی خود را وارد کنید. در صورت وجود در فهرست پذیرفتگان، کد دسترسی و کد تأیید به موبایل ثبتشده ارسال میشود.
            </p>
            <form action={requestAccessAction} className="space-y-3">
              <Input name="nationalCode" inputMode="numeric" maxLength={10} placeholder="کد ملی (۱۰ رقم)" required dir="ltr" />
              <PrimaryButton>دریافت کد</PrimaryButton>
            </form>
          </section>

          <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="mb-1 text-sm font-black text-slate-900">ورود به پرتال</h2>
            <p className="mb-4 text-2xs leading-6 text-slate-500">
              کد دسترسی و کد تأیید ارسالشده به همراه کد ملی را وارد کنید.
            </p>
            <form action={verifyAccessAction} className="space-y-3">
              <Input name="nationalCode" inputMode="numeric" maxLength={10} placeholder="کد ملی" required dir="ltr" />
              <Input name="portalCode" maxLength={20} placeholder="کد دسترسی (مثال AP-12AB34CD)" required dir="ltr" />
              <Input name="otp" inputMode="numeric" maxLength={6} placeholder="کد تأیید ۶ رقمی" required dir="ltr" />
              <PrimaryButton>ورود</PrimaryButton>
            </form>
          </section>
        </div>

        <p className="text-center text-2xs text-slate-500">
          <Link prefetch={false} href="/track-request" className="text-indigo-700 hover:underline">پیگیری وضعیت درخواست</Link>
        </p>
      </div>
    </main>
  );
}
