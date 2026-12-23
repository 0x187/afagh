import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

/**
 * لایهٔ موبایل (طرح چهارلایهٔ FINAL): جدول‌ها روی صفحه‌های کوچک به «کارت به
 * ازای هر سطر» تبدیل می‌شوند (CSS در index.css، بخش mobile-tables).
 *
 * در Next هر صفحه با کلاس `rt` opt-in می‌کرد (۲۱۶ جدول)؛ در React فقط
 * جدول‌های سند رسمی `rt` داشتند و بقیهٔ ۲۰۰+ جدول در موبایل اسکرول افقی
 * می‌خوردند. این مؤلفه همان قرارداد را بدون بازنویسی صفحه‌ها اعمال می‌کند:
 *  - به هر جدولِ دارای thead+tbody کلاس `rt` می‌دهد، مگر جدول‌های سند/چاپ
 *    (`.print-area`، `.transcript-print-area`، `#transcript-print-root`،
 *    کلاس‌های `tr-*`) و جدول‌های تو در تو یا `data-no-rt`.
 *  - متن سرستون‌ها را به‌صورت `data-label` روی سلول‌های بدنه تزریق می‌کند.
 *  - به سرستون‌های بدون `scope` مقدار `scope="col"` می‌دهد (دسترسی‌پذیری
 *    caption/scope؛ caption واقعی را نمی‌شود حدس زد و به صفحه‌ها می‌ماند).
 * با MutationObserver داده‌های async (react-query) هم پوشش داده می‌شوند؛
 * روی دسکتاپ فقط scope اعمال می‌شود و پیمایش data-label انجام نمی‌شود.
 */
const SKIP_SELECTOR =
  '.print-area, .transcript-print-area, #transcript-print-root, [data-no-rt]';

function isDocumentTable(table: HTMLTableElement): boolean {
  if (table.closest(SKIP_SELECTOR)) return true;
  if (table.parentElement?.closest('table')) return true; // nested table
  return Array.from(table.classList).some(c => c.startsWith('tr-'));
}

function enhance(root: ParentNode, mobile: boolean) {
  root.querySelectorAll<HTMLTableElement>('table').forEach(table => {
    const headerRow = table.querySelector(':scope > thead > tr');
    if (!headerRow || !table.querySelector(':scope > tbody')) return;
    const headers = Array.from(headerRow.querySelectorAll(':scope > th'));
    headers.forEach(th => {
      if (!th.hasAttribute('scope')) th.setAttribute('scope', 'col');
    });
    if (isDocumentTable(table)) return;
    if (!table.classList.contains('rt')) table.classList.add('rt');
    if (!mobile) return;
    const labels = headers.map(th => (th.getAttribute('data-label') || th.textContent || '').trim());
    table.querySelectorAll(':scope > tbody > tr').forEach(tr => {
      Array.from(tr.querySelectorAll(':scope > td')).forEach((td, i) => {
        const label = labels[i];
        if (label && !td.hasAttribute('data-label')) td.setAttribute('data-label', label);
      });
    });
  });
}

export function MobileTableEnhancer() {
  const { pathname } = useLocation();

  useEffect(() => {
    let scheduled = false;
    const run = () => {
      scheduled = false;
      enhance(document, window.matchMedia('(max-width: 768px)').matches);
    };
    const schedule = () => {
      if (scheduled) return;
      scheduled = true;
      // Idle-time so first interaction is never blocked (reference behaviour).
      type IdleWin = Window & {
        requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number;
      };
      const w = window as IdleWin;
      if (typeof w.requestIdleCallback === 'function') w.requestIdleCallback(run, { timeout: 600 });
      else window.setTimeout(run, 120);
    };
    schedule();
    const observer = new MutationObserver(mutations => {
      // Ignore our own attribute writes (class/data-label/scope).
      if (mutations.some(m => m.type === 'childList' && m.addedNodes.length > 0)) schedule();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    const mq = window.matchMedia('(max-width: 768px)');
    mq.addEventListener('change', schedule);
    return () => {
      observer.disconnect();
      mq.removeEventListener('change', schedule);
    };
  }, [pathname]);

  return null;
}
