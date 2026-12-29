'use client';

import { useState } from 'react';
import PrintStudio from '@/components/print/PrintStudio';

/**
 * دکمهٔ چاپ عمومی استاندارد — مدل واحد همهٔ فرم‌های چاپی: یک دکمهٔ «چاپ» که
 * استودیو چاپ را با پیش‌نمایش ناحیهٔ چاپی صفحه باز می‌کند (پیش‌فرض `.print-area`).
 * چاپ واقعی از مسیر خود صفحه است: اگر `onPrint` داده شود همان اجرا می‌شود
 * (با جهت نهایی انتخاب‌شده در استودیو)، وگرنه قواعد `@media print` صفحه
 * (استودیو `print:hidden` است). اگر ناحیهٔ چاپی و `onPrint` نبود، چاپ مستقیم مرورگر.
 */
export default function PrintButton({
  orientation = 'portrait',
  allowOrientationToggle = true,
  label = 'چاپ',
  className,
  cloneSelector = '.print-area',
  onPrint,
}: {
  /** جهت اولیهٔ کاغذ؛ جهت نهایی با allowOrientationToggle در استودیو عوض می‌شود */
  orientation?: 'landscape' | 'portrait';
  allowOrientationToggle?: boolean;
  label?: string;
  className?: string;
  /** سلکتور ناحیهٔ چاپی که در استودیو پیش‌نمایش داده می‌شود */
  cloneSelector?: string;
  /** چاپ واقعی سفارشی صفحه — جهت نهایی استودیو را می‌گیرد */
  onPrint?: (orientation: 'landscape' | 'portrait') => void;
}) {
  const [open, setOpen] = useState(false);
  const handleClick = () => {
    if (onPrint || document.querySelector(cloneSelector)) setOpen(true);
    else window.print();
  };
  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={
          className ??
          'inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-white shadow-sm transition-colors hover:bg-slate-900 print:hidden'
        }
      >
        <span><span aria-hidden="true">🖨️</span></span>
        <span>{label}</span>
      </button>
      <PrintStudio
        open={open}
        onClose={() => setOpen(false)}
        title={label}
        orientation={orientation}
        allowOrientationToggle={allowOrientationToggle}
        cloneSelector={cloneSelector}
        onPrint={onPrint}
      />
    </>
  );
}
