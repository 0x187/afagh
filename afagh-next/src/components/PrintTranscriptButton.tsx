'use client';

import { useState } from 'react';
import { doPrintTranscript } from '@/components/print-transcript';
import PrintStudio from '@/components/print/PrintStudio';

/**
 * دکمهٔ چاپ استاندارد اسناد رسمی — مدل واحد همهٔ فرم‌های چاپی:
 * یک دکمهٔ «چاپ»، اول استودیو چاپ با پیش‌نمایش سند (کپی `.transcript-print-area`)،
 * و دکمهٔ چاپِ داخل استودیو همان منطق کارنامهٔ تحصیلی (کپی ایزوله + A4 + شماره صفحه) را
 * با جهت نهایی انتخاب‌شده در استودیو اجرا می‌کند.
 * برای کارنامهٔ مالی/تحصیلی و هر سندی که داخل `.transcript-print-area` است.
 */
export default function PrintTranscriptButton({
  orientation = 'landscape',
  allowOrientationToggle = true,
  label = 'چاپ',
  className,
  bw,
}: {
  /** جهت اولیهٔ کاغذ؛ جهت نهایی را کاربر داخل استودیو انتخاب می‌کند */
  orientation?: 'landscape' | 'portrait';
  allowOrientationToggle?: boolean;
  label?: string;
  className?: string;
  /** چاپ سیاه‌وسفید (BW) — همان opts تابع چاپ کارنامه */
  bw?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={
          className ??
          'inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-white shadow-sm transition-colors hover:bg-slate-900 sm:min-h-0 print:hidden'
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
        cloneSelector=".transcript-print-area"
        onPrint={chosen => doPrintTranscript(chosen, { bw })}
      />
    </>
  );
}
