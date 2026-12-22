'use client';

import { useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';

/**
 * دو فرمِ ورودِ پرتال داوطلب با یک ورودیِ مشترکِ کد ملی (دسکتاپ P1-5 /
 * SC 3.3.7 ورودِ غیرتکراری): پیش‌ازاین کد ملی در کارتِ «دریافت کد» و دوباره
 * در کارتِ «ورود به پرتال» تایپ می‌شد. حالا هر دو ورودی به یک state وصل‌اند
 * و تغییر در هر یک، دیگری را هم پر می‌کند؛ اکشن‌های سرور و نام فیلدها
 * دست‌نخورده‌اند.
 */

function Field({
  label,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  const id = props.id ?? props.name ?? undefined;
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-xs font-bold text-slate-700">
        {label}
      </label>
      <input
        {...props}
        id={id}
        className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white p-2.5 text-sm text-slate-900 outline-none focus:ring-2 focus:ring-indigo-500 lg:min-h-0"
      />
    </div>
  );
}

function PrimaryButton({ children, pendingLabel = 'در حال ارسال...' }: { children: ReactNode; pendingLabel?: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      aria-busy={pending}
      className="w-full min-h-[44px] rounded-xl bg-indigo-900 py-2.5 text-xs font-black text-white transition hover:bg-indigo-950 disabled:opacity-60 lg:min-h-0"
    >
      {pending ? pendingLabel : children}
    </button>
  );
}

export default function AccessForms({
  requestAction,
  verifyAction,
}: {
  requestAction: (formData: FormData) => Promise<void>;
  verifyAction: (formData: FormData) => Promise<void>;
}) {
  const [nationalCode, setNationalCode] = useState('');
  const sharedNcProps = {
    name: 'nationalCode',
    inputMode: 'numeric' as const,
    maxLength: 10,
    required: true,
    dir: 'ltr' as const,
    value: nationalCode,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setNationalCode(e.target.value),
  };

  return (
    <div className="grid gap-5 md:grid-cols-2">
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="mb-1 text-sm font-black text-slate-900">دریافت کد دسترسی</h2>
        <p className="mb-4 text-2xs leading-6 text-slate-500">
          کد ملی خود را وارد کنید. در صورت وجود در فهرست پذیرفتگان، کد دسترسی و کد تأیید به موبایل ثبتشده ارسال میشود.
        </p>
        <form action={requestAction} className="space-y-3">
          <Field label="کد ملی" id="request-nationalCode" placeholder="۱۰ رقم" {...sharedNcProps} />
          <PrimaryButton>دریافت کد</PrimaryButton>
        </form>
      </section>

      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="mb-1 text-sm font-black text-slate-900">ورود به پرتال</h2>
        <p className="mb-4 text-2xs leading-6 text-slate-500">
          کد دسترسی و کد تأیید ارسالشده را وارد کنید. کد ملی از فرم کناری به‌صورت خودکار پر میشود.
        </p>
        <form action={verifyAction} className="space-y-3">
          <Field label="کد ملی" id="verify-nationalCode" placeholder="۱۰ رقم" {...sharedNcProps} />
          <Field label="کد دسترسی" id="verify-portalCode" name="portalCode" maxLength={20} placeholder="مثال: AP-12AB34CD" required dir="ltr" />
          <Field label="کد تأیید" id="verify-otp" name="otp" inputMode="numeric" maxLength={6} placeholder="کد ۶ رقمی" required dir="ltr" />
          <PrimaryButton>ورود</PrimaryButton>
        </form>
      </section>
    </div>
  );
}
