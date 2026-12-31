// ═══ Print studio (full) — port of components/print/PrintStudio.tsx ═══
//
// Replaces the simplified PrintStudioHost in PrintStudio.tsx once wired
// (AppShell swaps the import; the 'afagh:print-studio' event contract and
// PrintButton/PrintTranscriptButton exports are preserved/extended).
// Behavior per docs/print-studio-standard.md: toolbar (close/print/PDF,
// page navigation, zoom fit-width/fit-page/50–200% ±, fullscreen), global
// settings row (paper A4/A3/A5/Letter, orientation, font family, font size
// 70–160%, real print scale default/fit-width/custom 25–200%, bw), focus
// trap + Esc, aria labels, light preview even in dark mode, clone keeps
// the source root class (door-sign rules apply in preview too) and drops
// print:hidden descendants + scripts/handlers so nothing screen-only or
// executable leaks into the print output.
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';

import { faDigits } from '@/lib/fa';
import {
  FONT_FAMILIES, PAGE_MARGIN_PX, PAPER_SIZES, clampFontSize, clampPrintScalePercent,
  fitWidthScale, fontFamilyStack, loadPrintStudioSettings, pageCount, paperSheetPx,
  parseNumberInput, resolvePrintScalePercent, resolveZoom, savePrintStudioSettings,
  setActivePrintScale, syncPrintStudioPageStyle,
  type FontFamilyId, type PaperSizeId, type PrintOrientation, type PrintScaleMode,
  type PrintStudioSettings, type ZoomMode,
} from '@/lib/print_studio-core';

export type PrintStudioOpenDetail = {
  selector?: string;
  title?: string;
  orientation?: PrintOrientation;
  bw?: boolean;
  /** موتور چاپ اختصاصی صفحه (چارت/گزارش) — به‌جای چاپ عمومی صدا زده می‌شود */
  onPrint?: (settings: PrintStudioSettings) => void;
};

export function openPrintStudioFull(detail: PrintStudioOpenDetail = {}): void {
  window.dispatchEvent(new CustomEvent('afagh:print-studio', { detail }));
}

/** کلون امن ناحیهٔ چاپی: بدون اسکریپت/هندلر/عناصر print:hidden. */
function cloneForPrint(src: Element): { html: string; rootClass: string; fixedPoster: boolean } {
  const clone = src.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('script, iframe, object, embed, link, meta, base').forEach((el) => el.remove());
  clone.querySelectorAll('*').forEach((el) => {
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || ((name === 'href' || name === 'src' || name === 'xlink:href')
        && /^\s*(javascript|data:text\/html|vbscript):/i.test(attr.value))) {
        el.removeAttribute(attr.name);
      }
    }
    if (el.classList.contains('print:hidden')) el.remove();
  });
  return {
    html: clone.innerHTML,
    rootClass: src.className && typeof src.className === 'string' ? src.className : '',
    fixedPoster: !!src.querySelector('.ds-sheet') || src.classList.contains('ds-sheet'),
  };
}

const toolBtn = 'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg bg-white/10 px-2 text-sm font-bold text-white hover:bg-white/20 disabled:opacity-40';
const selectCls = 'min-h-[44px] rounded-lg bg-white px-2 text-sm font-bold text-slate-900';

export function PrintStudioFullHost() {
  const [open, setOpen] = useState(false);
  const [doc, setDoc] = useState<{ html: string; rootClass: string; fixedPoster: boolean; title: string }>({ html: '', rootClass: '', fixedPoster: false, title: 'سند' });
  const [settings, setSettings] = useState<PrintStudioSettings>(() => loadPrintStudioSettings());
  const [zoomMode, setZoomMode] = useState<ZoomMode>('fit-width');
  const [scale, setScale] = useState(0.6);
  const [contentH, setContentH] = useState(0);
  const [fitScale, setFitScale] = useState(1);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState('۱');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const onPrintRef = useRef<PrintStudioOpenDetail['onPrint']>(undefined);

  const sheet = paperSheetPx(settings.paperSize, settings.orientation);
  const printableW = sheet.w - PAGE_MARGIN_PX * 2;
  const printableH = sheet.h - PAGE_MARGIN_PX * 2;
  const manualScale = resolvePrintScalePercent(settings) / 100;
  const effectivePrintScale = doc.fixedPoster ? 1
    : settings.printScaleMode === 'fit-width' ? fitScale : manualScale;
  const pages = pageCount(contentH, printableH, effectivePrintScale);

  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<PrintStudioOpenDetail>).detail ?? {};
      const src = (detail.selector ? document.querySelector(detail.selector) : null)
        ?? document.querySelector('.print-area, .transcript-print-area, main');
      if (!src) return;
      const cloned = cloneForPrint(src);
      setDoc({ ...cloned, title: detail.title ?? 'سند' });
      onPrintRef.current = detail.onPrint;
      setSettings((prev) => {
        const base = loadPrintStudioSettings();
        return {
          ...base,
          orientation: detail.orientation ?? base.orientation ?? prev.orientation,
          bw: detail.bw ?? base.bw,
        };
      });
      setZoomMode('fit-width');
      setCurrentPage(1);
      setPageInput('۱');
      setOpen(true);
    };
    window.addEventListener('afagh:print-studio', onOpen);
    return () => window.removeEventListener('afagh:print-studio', onOpen);
  }, []);

  const update = useCallback((patch: Partial<PrintStudioSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      savePrintStudioSettings(next);
      return next;
    });
  }, []);

  // اندازه‌گیری محتوا: ارتفاع واقعی + مقیاس برازش عرض + زوم پیش‌نمایش
  useEffect(() => {
    if (!open) return;
    const measure = () => {
      const content = contentRef.current;
      const scroller = scrollRef.current;
      if (!content || !scroller) return;
      setContentH(content.scrollHeight);
      if (settings.printScaleMode === 'fit-width' && !doc.fixedPoster) {
        setFitScale(fitWidthScale(content.scrollWidth, printableW));
      }
      setScale(resolveZoom(zoomMode, scroller.clientWidth - 32, scroller.clientHeight - 32, sheet.w, sheet.h));
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (scrollRef.current) ro?.observe(scrollRef.current);
    if (contentRef.current) ro?.observe(contentRef.current);
    window.addEventListener('resize', measure);
    return () => { ro?.disconnect(); window.removeEventListener('resize', measure); };
  }, [open, doc.html, doc.fixedPoster, settings, zoomMode, sheet.w, sheet.h, printableW]);

  useEffect(() => {
    if (open) setActivePrintScale(effectivePrintScale);
  }, [open, effectivePrintScale]);

  useEffect(() => {
    if (!open) return;
    dialogRef.current?.querySelector<HTMLElement>('button, select, input')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { close(); return; }
      if (e.key !== 'Tab' || !dialogRef.current) return;
      const focusables = [...dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), select, input, [tabindex]:not([tabindex="-1"])',
      )].filter((el) => el.offsetParent !== null);
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    const fsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', fsChange);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', fsChange);
    };
  }, [open, close]);

  if (!open) return null;

  const pageHpx = printableH * scale;
  const goToPage = (page: number) => {
    const target = Math.min(Math.max(1, page), pages);
    setCurrentPage(target);
    setPageInput(faDigits(target));
    scrollRef.current?.scrollTo({ top: (target - 1) * pageHpx, behavior: 'smooth' });
  };
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el || pageHpx <= 0) return;
    const p = Math.min(pages, Math.floor(el.scrollTop / pageHpx) + 1);
    if (p !== currentPage) { setCurrentPage(p); setPageInput(faDigits(p)); }
  };

  const doPrint = () => {
    savePrintStudioSettings(settings);
    setActivePrintScale(effectivePrintScale);
    if (onPrintRef.current) { onPrintRef.current(settings); return; }
    const holder = document.createElement('div');
    holder.id = 'transcript-print-root';
    const inner = document.createElement('div');
    inner.className = `print-studio-doc ${doc.rootClass}`.trim();
    inner.style.fontFamily = fontFamilyStack(settings.fontFamily);
    inner.style.fontSize = `${settings.fontSize}%`;
    if (settings.bw) inner.style.filter = 'grayscale(1)';
    (inner.style as unknown as { zoom?: number }).zoom = effectivePrintScale;
    inner.innerHTML = doc.html;
    holder.appendChild(inner);
    document.body.appendChild(holder);
    document.body.classList.add('printing-transcript');
    const style = syncPrintStudioPageStyle(settings);
    const done = () => {
      document.body.classList.remove('printing-transcript');
      style?.remove();
      holder.remove();
      window.removeEventListener('afterprint', done);
    };
    window.addEventListener('afterprint', done);
    window.print();
    setTimeout(done, 3000);
  };

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await dialogRef.current?.requestFullscreen();
    } catch { /* مرورگر اجازه نداد */ }
  };

  return (
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={`پیش‌نمایش چاپ — ${doc.title}`}
      className="fixed inset-0 z-[90] flex flex-col bg-slate-900/95 text-white print:hidden">
      {/* نوار ابزار */}
      <div className="flex flex-wrap items-center gap-1.5 p-2">
        <button type="button" onClick={close} aria-label="بستن پیش‌نمایش" title="بستن (Esc)" className={toolBtn}>✕</button>
        <button type="button" onClick={doPrint} aria-label="چاپ" title="چاپ" className={toolBtn}>🖨️</button>
        <button type="button" onClick={doPrint} aria-label="ذخیره به‌صورت PDF" title="ذخیره به‌صورت PDF (از پنجره چاپ)" className={toolBtn}>PDF</button>
        <span className="mx-1 hidden h-6 w-px bg-white/20 min-[560px]:block" aria-hidden />
        <div className="flex items-center gap-0.5" aria-label="ناوبری صفحه‌ها">
          <button type="button" onClick={() => goToPage(1)} disabled={currentPage <= 1} aria-label="صفحه اول" className={`${toolBtn} hidden min-[560px]:inline-flex`}>⏮</button>
          <button type="button" onClick={() => goToPage(currentPage - 1)} disabled={currentPage <= 1} aria-label="صفحه قبلی" className={toolBtn}>◀</button>
          <input aria-label="شماره صفحه" className="min-h-[44px] w-14 rounded-lg bg-white px-1 text-center text-sm font-bold text-slate-900"
            value={pageInput} onChange={(e) => setPageInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { const n = parseNumberInput(pageInput); if (n) goToPage(n); } }}
            onBlur={() => { const n = parseNumberInput(pageInput); if (n) goToPage(n); else setPageInput(faDigits(currentPage)); }} />
          <span className="hidden px-1 text-xs whitespace-nowrap text-white/80 min-[560px]:inline">از {faDigits(pages)}</span>
          <button type="button" onClick={() => goToPage(currentPage + 1)} disabled={currentPage >= pages} aria-label="صفحه بعدی" className={toolBtn}>▶</button>
          <button type="button" onClick={() => goToPage(pages)} disabled={currentPage >= pages} aria-label="صفحه آخر" className={`${toolBtn} hidden min-[560px]:inline-flex`}>⏭</button>
        </div>
        <span className="mx-1 hidden h-6 w-px bg-white/20 min-[560px]:block" aria-hidden />
        <button type="button" aria-label="کوچک‌نمایی" className={toolBtn}
          onClick={() => setZoomMode((z) => Math.max(0.25, (typeof z === 'number' ? z : scale) - 0.25))}>−</button>
        <select aria-label="مقیاس نمایش" className={`${selectCls} hidden md:block`}
          value={typeof zoomMode === 'number' ? 'custom' : zoomMode}
          onChange={(e) => {
            const v = e.target.value;
            if (v === 'fit-width' || v === 'fit-page') setZoomMode(v);
            else setZoomMode(Number(v));
          }}>
          <option value="fit-width">برازش عرض</option>
          <option value="fit-page">برازش صفحه</option>
          {[0.5, 0.75, 1, 1.25, 1.5, 2].map((z) => (
            <option key={z} value={z}>{faDigits(Math.round(z * 100))}٪</option>
          ))}
          {typeof zoomMode === 'number' && <option value="custom">{faDigits(Math.round(zoomMode * 100))}٪</option>}
        </select>
        <button type="button" aria-label="بزرگ‌نمایی" className={toolBtn}
          onClick={() => setZoomMode((z) => Math.min(3, (typeof z === 'number' ? z : scale) + 0.25))}>＋</button>
        <button type="button" onClick={() => void toggleFullscreen()}
          aria-label={isFullscreen ? 'خروج از تمام‌صفحه' : 'تمام‌صفحه'}
          className={`${toolBtn} hidden min-[560px]:inline-flex`}>⛶</button>
        <span className="flex-1" />
        <span className="text-xs font-bold text-white/80">{doc.title} · {faDigits(pages)} صفحه</span>
      </div>

      {/* ردیف تنظیمات سراسری چاپ */}
      <div className="flex flex-wrap items-center gap-2 border-t border-white/10 px-2 py-1.5 text-xs font-bold">
        <label className="flex items-center gap-1">کاغذ
          <select aria-label="اندازه کاغذ" className={selectCls} value={settings.paperSize}
            onChange={(e) => update({ paperSize: e.target.value as PaperSizeId })}>
            {(Object.keys(PAPER_SIZES) as PaperSizeId[]).map((p) => (
              <option key={p} value={p}>{PAPER_SIZES[p].label}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1">جهت
          <select aria-label="جهت کاغذ" className={selectCls} value={settings.orientation}
            onChange={(e) => update({ orientation: e.target.value as PrintOrientation })}>
            <option value="portrait">عمودی</option>
            <option value="landscape">افقی</option>
          </select>
        </label>
        <label className="flex items-center gap-1">فونت
          <select aria-label="خانواده فونت چاپ" className={selectCls} value={settings.fontFamily}
            onChange={(e) => update({ fontFamily: e.target.value as FontFamilyId })}>
            {(Object.keys(FONT_FAMILIES) as FontFamilyId[]).map((f) => (
              <option key={f} value={f}>{FONT_FAMILIES[f].label}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1">اندازه قلم
          <input aria-label="اندازه قلم (درصد)" type="range" min={70} max={160} value={settings.fontSize}
            onChange={(e) => update({ fontSize: clampFontSize(Number(e.target.value)) })} />
          {faDigits(settings.fontSize)}٪
        </label>
        <label className="flex items-center gap-1">مقیاس چاپ
          <select aria-label="حالت مقیاس چاپ" className={selectCls} value={settings.printScaleMode}
            onChange={(e) => update({ printScaleMode: e.target.value as PrintScaleMode })}>
            <option value="default">پیش‌فرض</option>
            <option value="fit-width">برازش با عرض کاغذ</option>
            <option value="custom">درصد دلخواه</option>
          </select>
          {settings.printScaleMode === 'custom' && (
            <input aria-label="درصد مقیاس چاپ" type="number" min={25} max={200}
              className="min-h-[44px] w-20 rounded-lg bg-white px-2 text-sm font-bold text-slate-900"
              value={settings.printScalePercent}
              onChange={(e) => update({ printScalePercent: clampPrintScalePercent(Number(e.target.value)) })} />
          )}
          {settings.printScaleMode === 'fit-width' && (
            <span className="text-white/80">{faDigits(Math.round(effectivePrintScale * 100))}٪</span>
          )}
        </label>
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={settings.bw} onChange={(e) => update({ bw: e.target.checked })} />
          سیاه‌وسفید
        </label>
      </div>

      {/* پیش‌نمایش برگه */}
      <div ref={scrollRef} onScroll={onScroll} className="flex-1 overflow-auto p-4">
        <div ref={sheetRef} className="relative mx-auto bg-white text-slate-900 shadow"
          style={{
            width: sheet.w, minHeight: sheet.h, padding: PAGE_MARGIN_PX,
            fontFamily: fontFamilyStack(settings.fontFamily),
            fontSize: `${settings.fontSize}%`,
            filter: settings.bw ? 'grayscale(1)' : undefined,
            ...({ zoom: scale } as CSSProperties),
          }}>
          <div ref={contentRef} data-print-scale-root className={`relative ${doc.rootClass}`.trim()}
            style={{ ...({ zoom: effectivePrintScale } as CSSProperties) }}
            dangerouslySetInnerHTML={{ __html: doc.html }} />
          {Array.from({ length: Math.max(0, pages - 1) }, (_, i) => (
            <div key={i} aria-hidden className="pointer-events-none absolute inset-x-0 border-t-2 border-dashed border-slate-300"
              style={{ top: PAGE_MARGIN_PX + (printableH / (effectivePrintScale || 1)) * (i + 1) }} />
          ))}
        </div>
      </div>
    </div>
  );
}

export function PrintStudioButton({ selector, label = '🖨️ چاپ', title, orientation, bw, onPrint }: {
  selector?: string; label?: string; title?: string;
  orientation?: PrintOrientation; bw?: boolean;
  onPrint?: PrintStudioOpenDetail['onPrint'];
}) {
  return (
    <button type="button"
      className="inline-flex min-h-[44px] items-center rounded-lg bg-slate-800 px-3 text-sm font-bold text-white print:hidden"
      onClick={() => openPrintStudioFull({ selector, title, orientation, bw, onPrint })}>
      {label}
    </button>
  );
}

export const PrintStudioTranscriptButton = (props: { bw?: boolean; title?: string }) => (
  <PrintStudioButton selector=".transcript-print-area" bw={props.bw} title={props.title} />
);
