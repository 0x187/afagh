'use client';

import { getActivePrintSettings, paperCssSize } from '@/lib/print-settings';

/**
 * منطق مشترک چاپ اسناد رسمی (کارنامهٔ تحصیلی و کارنامهٔ مالی).
 *
 * چرا این‌گونه؟ صفحهٔ اپ (منو/هدر/کارت‌ها) اگر در جریان چاپ بماند، صفحه‌های خالی
 * و بریدگی جدول‌ها می‌سازد. پس یک کپی از خودِ سند (`.transcript-print-area`) در
 * ریشهٔ body گذاشته می‌شود و هنگام چاپ فقط همان ریشه دیده می‌شود؛ سربرگ/پاصفحه
 * و اندازهٔ کاغذ هم فقط برای همین چاپ تزریق و پس از چاپ برداشته می‌شوند.
 *
 * این تابع قبلاً داخل StudentsManagerClient بود؛ حالا منبع واحد است و کارنامهٔ
 * مالی هم دقیقاً همان رفتار را دارد تا در چاپ به‌هم نریزد.
 */
export function doPrintTranscript(
  orientation: 'landscape' | 'portrait' = 'landscape',
  opts?: { bw?: boolean },
): void {
  if (typeof document === 'undefined') return;
  const bw = opts?.bw === true; // BW فقط با درخواست صریح فعال می‌شود
  const src = document.querySelector('.transcript-print-area');
  const holder = document.createElement('div');
  holder.id = 'transcript-print-root';
  if (src) holder.appendChild(src.cloneNode(true));
  document.body.appendChild(holder);
  document.body.classList.add('printing-transcript');
  if (orientation === 'portrait') document.body.classList.add('printing-portrait');
  if (bw) document.body.classList.add('printing-bw');
  const pageStyle = document.createElement('style');
  pageStyle.id = 'transcript-page-size';
  // حاشیهٔ عمودی عمداً کم است تا فضای کاغذ به جدول برسد (پاصفحهٔ شمارهٔ صفحه ~۵mm می‌خواهد)
  const margins = orientation === 'portrait' ? '8mm 7mm 11mm 7mm' : '8mm 10mm 13mm 10mm';
  // اندازهٔ کاغذ انتخاب‌شده در استودیو (پیش‌فرض A4): رشتهٔ A4 برای هر دو جهت
  // عیناً حفظ شده تا قرارداد چاپ A4 دست‌نخورده بماند؛ سایر اندازه‌ها از نقشهٔ
  // استاندارد CSS خوانده می‌شوند.
  const active = getActivePrintSettings();
  const size = active.paperSize === 'A4'
    ? (orientation === 'portrait' ? 'A4 portrait' : 'A4 landscape')
    : paperCssSize(active.paperSize, orientation);
  /**
   * ⚠ `@page` باید در سطحِ بالا باشد، نه داخلِ `@media print`.
   * قاعدهٔ گروهی (`@page` داخل `@media`) از نظر مشخصات CSS نامعتبر است و
   * مرورگر بی‌صدا نادیده‌اش می‌گرفت؛ نتیجه این بود که چاپ با اندازه و حاشیهٔ
   * پیش‌فرضِ مرورگر انجام می‌شد و سند به‌هم می‌ریخت.
   */
  pageStyle.textContent =
    `@page { size: ${size}; margin: ${margins}; }`;
  // نمره حتماً در یک سطر چاپ شود: globals.css روی سلول‌های جدول
  // overflow-wrap:anywhere میگذارد که اعداد را میشکند. قاعدهٔ اختصاصی زیر
  // هم در پیش‌نمایش و هم در کپی چاپی (inside #transcript-print-root) اعمال میشود.
  const gradeStyle = document.createElement('style');
  gradeStyle.id = 'transcript-grade-nowrap';
  gradeStyle.textContent = `
    .transcript-print-area .tr-term-table td.tr-grade-cell,
    .transcript-print-area .tr-term-table td.tr-grade-cell > * {
      white-space: nowrap !important;
      overflow-wrap: normal !important;
      word-break: keep-all !important;
    }
  `;
  document.head.appendChild(pageStyle);
  document.head.appendChild(gradeStyle);
  const done = () => {
    document.body.classList.remove('printing-transcript', 'printing-portrait', 'printing-bw');
    pageStyle.remove();
    gradeStyle.remove();
    holder.remove();
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  window.print();
  // fallback اگر afterprint نیامد (بستن دستی دیالوگ)
  setTimeout(done, 3000);
}
