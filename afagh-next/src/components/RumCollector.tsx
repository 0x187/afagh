'use client';

import { useEffect } from 'react';
import { initRum } from '@/lib/rum/collector';

/**
 * mount‌کنندهٔ جمع‌آورندهٔ سنجهٔ میدانی (LCP / INP / CLS).
 *
 * هیچ خروجی رندر نمی‌شود؛ فقط در `useEffect` جمع‌آورنده را راه می‌اندازد و
 * در cleanup آن را می‌بندد. گیت کد Only-Opt-In (`NEXT_PUBLIC_RUM_ENABLED=1`)
 * حفظ شده است (گارد حریم خصوصی)؛ پیش‌فرض آرگومان بیلد ایمیج ۱ است تا
 * جمع‌آوری بی‌نام به‌صورت تدریجی فعال باشد و با `=0` بتوان آن را خاموش کرد.
 */
export default function RumCollector() {
  useEffect(() => {
    const dispose = initRum();
    return dispose;
  }, []);
  return null;
}
