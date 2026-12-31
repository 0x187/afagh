'use client';

import { useEffect } from 'react';

/**
 * همگام‌سازی زندهٔ توکن ارتفاع هدر (`--app-header-h`) با ارتفاع واقعی هدر پرتال.
 *
 * چرا: ارتفاع هدر ثابت نیست (در عرض‌های مختلف ردیف‌ها می‌پیچند؛ مثلاً هدر
 * مدیریت در عرض ۱۳۹۰px برابر ۸۹px است، نه ۶٫۵rem توکن). عناصر چسبان
 * (سرستون `dt-head`، سایدبار، نوار هویت) با آفست ثابت، هنگام اسکرول زیر هدر
 * می‌رفتند یا زیرشان شکاف می‌افتاد و ردیف‌های بدنه روی سرستون دیده می‌شدند.
 * این کامپوننت با ResizeObserver ارتفاع واقعی `.app-header` را روی ریشه
 * می‌نویسد تا همهٔ آفست‌های چسبان درست بنشینند.
 */
export default function HeaderHeightSync() {
  useEffect(() => {
    const header = document.querySelector<HTMLElement>('.app-header') ?? document.querySelector<HTMLElement>('header');
    if (!header) return;
    const root = document.documentElement;
    const apply = () => {
      root.style.setProperty('--app-header-h', `${Math.round(header.getBoundingClientRect().height)}px`);
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(header);
    return () => {
      ro.disconnect();
      root.style.removeProperty('--app-header-h');
    };
  }, []);
  return null;
}
