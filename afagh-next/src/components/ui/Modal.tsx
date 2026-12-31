'use client';

import { useRef } from 'react';
import Button from './Button';
import { useFocusTrap } from './useFocusTrap';

/**
 * دیالوگ مشترک — جانشین مودال‌های دستیِ `fixed inset-0` و دیالوگ‌های بومی.
 *
 * چرا: در کدبیس ۵۰ پوششِ مودالِ دستی وجود داشت که تنها ۴ مورد `role="dialog"`
 * داشتند و **هیچ‌کدام** ترپ فوکوس، Escape، قفل اسکرول و بازگردانی فوکوس
 * نداشتند؛ کاربر کیبورد پشت مودال گم می‌شد.
 *
 * این کامپوننت:
 *  • `role="dialog"` + `aria-modal` + `aria-labelledby`
 *  • حلقهٔ فوکوس با Tab/Shift+Tab
 *  • بستن با Escape و کلیک روی پرده
 *  • قفل اسکرول بدن و بازگردانی فوکوس به عنصر فراخوان
 *  • در موبایل به‌صورت شیت پایین‌چسب (thumb-friendly) و با `max-h-[90dvh]`
 */
export default function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  size = 'md',
  dismissable = true,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg';
  /** با کلیک روی پرده یا Escape بسته نشود (فرم‌های حساس با دادهٔ ازدست‌رفتنی)؛
      دکمهٔ ✕ و دکمه‌های داخل فرم همچنان کار می‌کنند. */
  dismissable?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  /* دام فوکوس + Escape + قفل اسکرول + بازگردانی فوکوس — مشترک با شیت‌های
     ناوبری (useFocusTrap). پیش‌تر همین منطق این‌جا به‌صورت دستی بود. */
  useFocusTrap(box, open, dismissable ? onClose : undefined);

  if (!open) return null;

  const maxW = size === 'sm' ? 'sm:max-w-sm' : size === 'lg' ? 'sm:max-w-3xl' : 'sm:max-w-lg';

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-slate-950/60 p-0 sm:items-center sm:p-4 animate-in fade-in print:hidden"
      onClick={dismissable ? onClose : undefined}
    >
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby="afagh-modal-title"
        onClick={e => e.stopPropagation()}
        className={`max-h-[90dvh] w-full overflow-y-auto rounded-t-2xl border border-slate-200 bg-white p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] shadow-xl sm:rounded-2xl sm:pb-4 dark:border-slate-700 dark:bg-slate-900 ${maxW}`}
      >
        <div className="mb-3 flex items-center justify-between gap-2 border-b border-slate-100 pb-2 dark:border-slate-800">
          <h2 id="afagh-modal-title" className="text-sm font-black text-slate-900 dark:text-slate-100">
            {title}
          </h2>
          <Button size="icon" variant="ghost" aria-label="بستن" label="بستن" onClick={onClose} className="min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0">
            ✕
          </Button>
        </div>
        {children}
        {footer ? (
          <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">{footer}</div>
        ) : null}
      </div>
    </div>
  );
}
