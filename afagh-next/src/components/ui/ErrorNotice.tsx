'use client';

type Props = {
  message: string;
  nextStep?: string;
  referenceCode?: string;
  className?: string;
};

/** نمایش یکدست خطا برای کاربر: چه شد + چه کار کند + کد پیگیری. */
export default function ErrorNotice({ message, nextStep, referenceCode, className }: Props) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className={`rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200 space-y-1 ${className ?? ''}`}
    >
      <p className="font-bold">{message}</p>
      {nextStep ? <p className="text-xs leading-6 text-red-700 dark:text-red-300">{nextStep}</p> : null}
      {referenceCode ? (
        <p className="text-2xs text-red-600/80 dark:text-red-300/80">
          کد پیگیری: <span className="font-mono" dir="ltr">{referenceCode}</span>
        </p>
      ) : null}
    </div>
  );
}
