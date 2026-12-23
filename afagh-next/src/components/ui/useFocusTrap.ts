'use client';

import { useEffect, useRef, type RefObject } from 'react';

/**
 * دام فوکوس مشترک برای دیالوگ‌ها و شیت‌های ناوبری.
 *
 * چرا: `Modal` این منطق را خودش داشت، ولی شیت‌های موبایلِ سه کارتابل
 * (`AdminNav`/`StudentNav`/`ProfessorNav`) و نورگیرِ راهنما (`HelpScreenshot`)
 * `role="dialog"`/`aria-modal` داشتند بدون اینکه Tab از پس‌زمینه قفل‌شده
 * بیرون نرود یا فوکوس بعد از بستن به دکمهٔ فراخوان برگردد؛ کاربر کیبورد
 * پشت دیالوگ گم می‌شد (نقشهٔ اصلاح دسکتاپ P0-3).
 *
 * رفتار:
 *  • هنگام فعال‌شدن، عنصر فوکوس‌دارِ فعلی ذخیره و فوکوس به اولین کنترل
 *    داخل ظرف می‌رود (`initialSelector` اگر داده شود اول است).
 *  • Tab/Shift+Tab روی اولین/آخرین کنترل می‌پیچد؛ اگر فوکوس بیرون از ظرف
 *    باشد به داخل برگردانده می‌شود.
 *  • Escape همان `onEscape` را صدا می‌زند؛ اسکرول بدنه قفل می‌شود.
 *  • هنگام غیرفعال‌شدن/حذف، فوکوس (بدون اسکرول) به عنصر ذخیره‌شده برمی‌گردد.
 */
const FOCUSABLE_SELECTOR =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

export function useFocusTrap<T extends HTMLElement>(
  ref: RefObject<T | null>,
  active: boolean,
  onEscape?: () => void,
  initialSelector?: string,
) {
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;
  const initialSelectorRef = useRef(initialSelector);
  initialSelectorRef.current = initialSelector;

  useEffect(() => {
    if (!active) return;
    const container = ref.current;
    if (!container) return;

    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusables = () =>
      Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        el => el.getClientRects().length > 0,
      );

    const timer = window.setTimeout(() => {
      const selector = initialSelectorRef.current;
      const preferred = selector ? container.querySelector<HTMLElement>(selector) : null;
      (preferred ?? focusables()[0])?.focus({ preventScroll: true });
    }, 0);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onEscapeRef.current?.();
        return;
      }
      if (e.key !== 'Tab') return;
      const list = focusables();
      if (!list.length) return;
      const first = list[0];
      const last = list[list.length - 1];
      const current = document.activeElement;
      if (!container.contains(current)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus({ preventScroll: true });
      } else if (e.shiftKey && current === first) {
        e.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!e.shiftKey && current === last) {
        e.preventDefault();
        first.focus({ preventScroll: true });
      }
    };
    window.addEventListener('keydown', onKey);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      if (previouslyFocused && document.contains(previouslyFocused)) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
}
