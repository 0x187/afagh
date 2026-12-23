'use client';

import { useEffect } from 'react';
import { initRum } from '@/lib/rum/collector';

/**
 * mount‌کنندهٔ جمع‌آورندهٔ سنجهٔ میدانی (LCP / INP / CLS).
 *
 * هیچ خروجی رندر نمی‌شود؛ فقط در `useEffect` جمع‌آورنده را راه می‌اندازد و
 * در cleanup آن را می‌بندد. به‌صورت پیش‌فرض خاموش است — تا وقتی
 * `NEXT_PUBLIC_RUM_ENABLED=1` تنظیم نشود هیچ داده‌ای ارسال نمی‌شود.
 */
export default function RumCollector() {
  useEffect(() => {
    const dispose = initRum();
    return dispose;
  }, []);
  return null;
}
