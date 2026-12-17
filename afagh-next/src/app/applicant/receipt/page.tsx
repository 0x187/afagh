import Link from 'next/link';
import { redirect } from 'next/navigation';
import { loadApplicantReceipt, readApplicantSession } from '@/lib/applicant-portal-server';
import PrintButton from '../PrintButton';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'رسید ثبتنام داوطلب',
  robots: { index: false, follow: false },
};

const STEP_FA: Record<string, string> = {
  IDENTITY: 'اطلاعات هویتی',
  EDUCATION: 'اطلاعات آموزشی',
  CONFIRM: 'تأیید نهایی',
};

export default async function ApplicantReceiptPage() {
  const ctx = await readApplicantSession();
  if (!ctx) redirect('/applicant');

  const receipt = await loadApplicantReceipt(ctx);
  if (!receipt) redirect('/applicant');

  return (
    <main className="min-h-screen bg-slate-100 px-4 py-10 font-sans" dir="rtl">
      <div className="mx-auto w-full max-w-2xl space-y-4">
        <div className="flex items-center justify-between gap-3 print:hidden">
          <PrintButton />
          <Link prefetch={false} href="/applicant" className="text-xs font-bold text-indigo-700 hover:underline">
            بازگشت به پرتال داوطلب
          </Link>
        </div>

        <article className="rounded-3xl border border-slate-300 bg-white p-8 shadow-sm print:rounded-none print:border-0 print:shadow-none">
          <header className="border-b-2 border-slate-800 pb-4 text-center">
            <h1 className="text-base font-black text-slate-900">{receipt.meta.universityTitle}</h1>
            <h2 className="mt-1 text-sm font-extrabold text-indigo-900">{receipt.meta.title}</h2>
            <p className="mt-1 text-2xs text-slate-500">نسخهٔ رسمی ثبت اطلاعات داوطلب — فاقد شمارهٔ دانشجویی</p>
          </header>

          <dl className="mt-6 space-y-3 text-xs">
            <div className="flex items-center justify-between gap-4 border-b border-dashed border-slate-200 pb-2">
              <dt className="font-bold text-slate-600">کد رهگیری</dt>
              <dd className="font-mono text-sm font-black text-slate-900" dir="ltr">{receipt.meta.trackingCode}</dd>
            </div>
            <div className="flex items-center justify-between gap-4 border-b border-dashed border-slate-200 pb-2">
              <dt className="font-bold text-slate-600">نام داوطلب</dt>
              <dd className="font-extrabold text-slate-900">{receipt.fullName || '—'}</dd>
            </div>
            <div className="flex items-center justify-between gap-4 border-b border-dashed border-slate-200 pb-2">
              <dt className="font-bold text-slate-600">کد ملی</dt>
              <dd className="font-mono font-bold text-slate-900" dir="ltr">{receipt.maskedNationalCode}</dd>
            </div>
            <div className="flex items-center justify-between gap-4 border-b border-dashed border-slate-200 pb-2">
              <dt className="font-bold text-slate-600">موبایل</dt>
              <dd className="font-mono font-bold text-slate-900" dir="ltr">{receipt.maskedMobile}</dd>
            </div>
            <div className="flex items-center justify-between gap-4 border-b border-dashed border-slate-200 pb-2">
              <dt className="font-bold text-slate-600">تاریخ صدور</dt>
              <dd className="font-bold text-slate-900">{receipt.meta.jalali}</dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="font-bold text-slate-600">وضعیت</dt>
              <dd className="font-black text-emerald-800">{receipt.stage.label}</dd>
            </div>
          </dl>

          <section className="mt-6 rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <h3 className="mb-2 text-2xs font-black text-slate-700">مراحل تکمیلشده</h3>
            <ul className="grid gap-1.5 text-2xs text-slate-600">
              {receipt.steps.map((s) => (
                <li key={s.key} className="flex items-center justify-between">
                  <span>{STEP_FA[s.key] ?? s.key}</span>
                  <span className={s.done ? 'font-black text-emerald-700' : 'font-bold text-slate-400'}>
                    {s.done ? 'تکمیل شد' : '—'}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <p className="mt-6 text-2xs leading-6 text-slate-600">
            اطلاعات پس از ثبت نهایی قفل شده است. شمارهٔ دانشجویی پس از تأیید نهایی آموزش و تکمیل فرایند حضوری تخصیص داده میشود.
            از این رسید تا روز مراجعه به دانشگاه نگهداری کنید.
          </p>

          <footer className="mt-10 grid grid-cols-2 gap-6 border-t border-slate-300 pt-5 text-2xs text-slate-500">
            <div>امضای داوطلب: ____________________</div>
            <div>تأیید آموزش: ____________________</div>
          </footer>
        </article>
      </div>
    </main>
  );
}
