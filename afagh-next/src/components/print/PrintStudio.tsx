'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusTrap } from '@/components/ui/useFocusTrap';
import {
  FONT_FAMILIES,
  PAPER_SIZES,
  clampPrintScalePercent,
  fontFamilyStack,
  paperSheetPx,
  resetActivePrintSettings,
  resolvePrintScalePercent,
  setActivePrintScale,
  setActivePrintSettings,
  syncPrintStudioPageStyle,
  type FontFamilyId,
  type PaperSizeId,
  type PrintCssVars,
  type PrintScaleMode,
} from '@/lib/print-settings';

/**
 * استودیو چاپ — پیش‌نمایش حرفه‌ای سند چاپی داخل خود سامانه (الگوی PDF-viewerها):
 * نوار ابزار تیره با چاپ/ذخیره PDF، زوم (درصدی + برازش عرض/صفحه)، ناوبری صفحه
 * (اول/قبلی/بعدی/آخر + ورودی شماره صفحه)، تمام‌صفحه و بستن.
 *
 * سند روی برگهٔ A4 با اندازهٔ طبیعی (96dpi) رندر می‌شود و با CSS `zoom` مقیاس
 * می‌خورد؛ خط‌های راهنمای شکست صفحه بالا اختلاف چاپ واقعی/پیش‌نمایش را نشان
 * می‌دهند. چاپ واقعی همان مسیر قبلی صفحه است (window.print + قواعد @media print
 * خود سند) چون این مودال `print:hidden` است.
 */
const SHEET_SIZES = {
  landscape: { w: 1123, h: 794 },
  portrait: { w: 794, h: 1123 },
} as const;
const PAGE_MARGIN = 30; // ≈ 8mm در 96dpi

type ZoomMode = 'fit-width' | 'fit-page' | number;

export default function PrintStudio({
  open,
  onClose,
  title,
  orientation = 'landscape',
  allowOrientationToggle = true,
  onPrint,
  cloneSelector,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  /** جهت اولیهٔ کاغذ؛ با allowOrientationToggle کاربر داخل استودیو عوضش می‌کند */
  orientation?: 'landscape' | 'portrait';
  allowOrientationToggle?: boolean;
  /** پیش‌فرض: window.print() — جهت نهایی انتخاب‌شده در استودیو را می‌گیرد */
  onPrint?: (orientation: 'landscape' | 'portrait') => void;
  /** حالت کلون: به‌جای children، محتوای اولین المان منطبق با این سلکتور (مثلاً `.print-area`) کپی و پاک‌سازی می‌شود */
  cloneSelector?: string;
  children?: React.ReactNode;
}) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [zoomMode, setZoomMode] = useState<ZoomMode>('fit-width');
  const [scale, setScale] = useState(0.6);
  const [contentH, setContentH] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState('۱');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [paperOrientation, setPaperOrientation] = useState<'landscape' | 'portrait'>(orientation);
  const [paperSize, setPaperSize] = useState<PaperSizeId>('A4');
  const [fontFamily, setFontFamily] = useState<FontFamilyId>('vazirmatn');
  const [fontSize, setFontSize] = useState(100);
  const [fontSizeInput, setFontSizeInput] = useState('100');
  const [zoomInput, setZoomInput] = useState('60');
  const scaleInputRef = useRef<HTMLInputElement | null>(null);
  const [printScaleMode, setPrintScaleMode] = useState<PrintScaleMode>('default');
  const [printScalePercent, setPrintScalePercent] = useState(100);
  const [printScaleInput, setPrintScaleInput] = useState('100');
  const [fitPrintScale, setFitPrintScale] = useState(1);
  const [clonedHtml, setClonedHtml] = useState<string | null>(null);
  const [clonedClass, setClonedClass] = useState('');
  useFocusTrap(dialogRef, open, onClose);

  // تنظیمات سراسری چاپ (کاغذ/جهت/فونت/اندازه/مقیاس چاپ) تا هنگام چاپ واقعی هم
  // در دسترس موتورهای چاپ و قواعد CSS باشند؛ با بستن استودیو پاک‌سازی می‌شوند.
  useEffect(() => {
    if (!open) return;
    const settings = { paperSize, orientation: paperOrientation, fontFamily, fontSize, printScaleMode, printScalePercent };
    setActivePrintSettings(settings);
    syncPrintStudioPageStyle(settings);
    return () => {
      document.getElementById('print-studio-page-size')?.remove();
      resetActivePrintSettings();
    };
  }, [open, paperSize, paperOrientation, fontFamily, fontSize, printScaleMode, printScalePercent]);

  // پیش‌نمایش باید دقیقاً مثل خروجی چاپ روشن باشد: حالت تیرهٔ صفحه موقتاً برداشته می‌شود
  // (همان کاری که PrintThemeGuard هنگام چاپ می‌کند) و هنگام بستن برمی‌گردد.
  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    const hadDark = root.classList.contains('dark');
    if (hadDark) root.classList.remove('dark');
    return () => {
      if (hadDark) root.classList.add('dark');
    };
  }, [open]);

  // حالت کلون: هنگام بازشدن، ناحیهٔ چاپ صفحه کپی و از کنترل‌های تعاملی پاک می‌شود
  useEffect(() => {
    if (!open || !cloneSelector) return;
    const src = document.querySelector(cloneSelector);
    if (!src) { setClonedHtml(null); return; }
    const clone = src.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('button, input, select, textarea').forEach(el => el.remove());
    clone.querySelectorAll('[class*="print:hidden"]').forEach(el => el.remove());
    // بخش‌های «فقط چاپی» (مثل سربرگ چاپی جدول/چارت) روی صفحه پنهان‌اند؛ در پیش‌نمایش کلون دیده شوند.
    // (.prof-print-inner استثناست: نمایشش در برگهٔ استودیو با CSS اختصاصیِ همان سند کنترل می‌شود.)
    clone.querySelectorAll('*').forEach(el => {
      if (!(el instanceof HTMLElement) || el.classList.contains('prof-print-inner')) return;
      const cn = el.className;
      if (typeof cn !== 'string' || !cn.includes('hidden')) return;
      if (/print:!?block/.test(cn)) { el.classList.remove('hidden'); el.classList.add('block'); }
      else if (/print:!?flex/.test(cn)) { el.classList.remove('hidden'); el.classList.add('flex'); }
    });
    clone.querySelectorAll('form').forEach(f => f.replaceWith(...Array.from(f.childNodes)));
    setClonedHtml(clone.innerHTML);
    // کلاس ریشهٔ ناحیهٔ چاپی حفظ می‌شود تا قواعد اختصاصی همان سند (مثلاً پوستر سردر) در پیش‌نمایش هم اعمال شوند
    setClonedClass(src instanceof HTMLElement ? src.className : '');
  }, [open, cloneSelector]);

  const sheet = paperSize === 'A4' ? SHEET_SIZES[paperOrientation] : paperSheetPx(paperSize, paperOrientation);
  const fontStack = fontFamilyStack(fontFamily);
  const printableH = sheet.h - PAGE_MARGIN * 2;
  const manualPrintScale = resolvePrintScalePercent({ printScaleMode, printScalePercent }) / 100;
  // پوستر سردر (ds-sheet) اندازهٔ فیزیکی ثابت دارد و نباید با مقیاس چاپ فشرده شود.
  const isFixedPoster = clonedClass.includes('ds-sheet');
  const effectivePrintScale = isFixedPoster ? 1 : (printScaleMode === 'fit-width' ? fitPrintScale : manualPrintScale);
  // contentH ارتفاع خالص محتواست (بدون padding بالا/پایین برگه)؛ اگر اندازه‌گیری نشده باشد یک صفحه است
  // مقیاس چاپ واقعی روی ارتفاع اثر می‌گذارد (کوچک‌نمایی => صفحات کمتر).
  const pages = Math.max(1, Math.ceil((Math.max(contentH, 1) / printableH) * effectivePrintScale));

  const fa = (n: number) => n.toLocaleString('fa-IR');

  const recompute = useCallback(() => {
    const container = scrollRef.current;
    const content = contentRef.current;
    if (!container || !content) return;
    const cw = container.clientWidth - 48;
    const ch = container.clientHeight - 48;
    const fitW = Math.min(2, Math.max(0.2, cw / sheet.w));
    const fitP = Math.min(fitW, Math.max(0.2, ch / sheet.h));
    const s = zoomMode === 'fit-width' ? fitW : zoomMode === 'fit-page' ? fitP : zoomMode;
    setScale(s);

    // محاسبهٔ مقیاس چاپِ «برازش با عرض کاغذ» (مشابه Chrome Fit to printable area):
    // اگر محتوای سند از پهنای برگه پهن‌تر است، درصدی کوچک‌تر پیشنهاد می‌شود تا جا شود.
    const probe = content.querySelector<HTMLElement>('[data-print-scale-root]') ?? content;
    // موقتاً اثر مقیاس چاپ را از اندازه‌گیری پهنا حذف می‌کنیم (فقط برای حالت fit-width)
    // تا overflow واقعی محتوا سنجیده شود.
    const printableW = sheet.w - PAGE_MARGIN * 2;
    const contentW = probe.scrollWidth;
    if (printScaleMode === 'fit-width' && contentW > printableW + 2) {
      const fit = Math.max(0.25, Math.min(1, printableW / contentW));
      setFitPrintScale((prev) => (Math.abs(prev - fit) > 0.01 ? Number(fit.toFixed(3)) : prev));
    } else if (printScaleMode === 'fit-width') {
      setFitPrintScale((prev) => (Math.abs(prev - 1) > 0.01 ? 1 : prev));
    }

    // ارتفاع طبیعی (بدون زوم نمایشگر) محتوای خالص. مقیاس چاپ واقعی روی ارتفاع اثر دارد.
    const appliedZoom = Number.parseFloat(getComputedStyle(sheetRef.current ?? content).zoom || '') || 1;
    const ps = printScaleMode === 'fit-width' ? fitPrintScale : manualPrintScale;
    const natural = ((content.getBoundingClientRect().height / appliedZoom - PAGE_MARGIN * 2) / (ps || 1));
    if (natural > 0) setContentH(Math.round(natural));
  }, [sheet.h, sheet.w, zoomMode, printScaleMode, fitPrintScale, manualPrintScale]);

  // ریستِ شروع فقط هنگام بازشدن/تغییر جهت اولیه — وابستگی به recompute ممنوع است:
  // recompute با هر تغییر زوم عوض می‌شود و آن‌وقت این افکت زوم کاربر را به برازش عرض برمی‌گرداند.
  const recomputeRef = useRef(recompute);
  recomputeRef.current = recompute;
  useEffect(() => {
    if (!open) return;
    setPaperSize('A4');
    setFontFamily('vazirmatn');
    setFontSize(100);
    setFontSizeInput('100');
    setPrintScaleMode('default');
    setPrintScalePercent(100);
    setPrintScaleInput('100');
    setFitPrintScale(1);
    setZoomMode('fit-width');
    setPaperOrientation(orientation);
    setCurrentPage(1);
    setPageInput('۱');
    const id = window.setTimeout(() => recomputeRef.current(), 60);
    return () => window.clearTimeout(id);
  }, [open, orientation]);

  // ورودی مقیاس چاپ واقعی با حالت انتخاب‌شده هم‌گام می‌ماند.
  useEffect(() => {
    if (!open) return;
    const pct = printScaleMode === 'fit-width'
      ? Math.round(effectivePrintScale * 100)
      : (printScaleMode === 'default' ? 100 : printScalePercent);
    setPrintScaleInput(String(pct));
  }, [open, printScaleMode, printScalePercent, effectivePrintScale]);

  useEffect(() => {
    if (!open) return;
    const onResize = () => recompute();
    window.addEventListener('resize', onResize);
    const fsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', fsChange);
    return () => {
      window.removeEventListener('resize', onResize);
      document.removeEventListener('fullscreenchange', fsChange);
    };
  }, [open, recompute]);

  // ارتفاع محتوا با تغییر children/زوم/کلون دوباره اندازه‌گیری شود
  useEffect(() => {
    if (open) recompute();
  }, [children, clonedHtml, open, recompute]);

  // محتوای کلون (متن/فونت/تصویر) ممکن است بعد از اولین اندازه‌گیری ارتفاعش عوض شود؛
  // ResizeObserver شمارش صفحه را با ارتفاع واقعی هم‌گام نگه می‌دارد.
  useEffect(() => {
    if (!open || typeof ResizeObserver === 'undefined') return;
    const content = contentRef.current;
    if (!content) return;
    const ro = new ResizeObserver(() => recomputeRef.current());
    ro.observe(content);
    return () => ro.disconnect();
  }, [open, clonedHtml]);

  // تغییر فونت/اندازهٔ قلم هم ارتفاع محتوا و شمارش صفحه را عوض می‌کند
  useEffect(() => {
    if (open) recomputeRef.current();
  }, [open, fontSize, fontFamily, printScaleMode, printScalePercent, fitPrintScale]);

  // مقیاس چاپ واقعی روی متغیر CSS هم منتشر شود (برای پیش‌نمایش/چاپ واقعی).
  useEffect(() => {
    if (!open) return;
    setActivePrintScale(effectivePrintScale);
  }, [open, effectivePrintScale]);

  if (!open) return null;

  const pageHpx = printableH * scale;
  const pageStep = printableH / (effectivePrintScale || 1);
  const goToPage = (page: number) => {
    const target = Math.min(Math.max(1, page), pages);
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: (target - 1) * pageHpx, behavior: 'smooth' });
    setCurrentPage(target);
    setPageInput(fa(target));
  };

  const onScrollPreview = () => {
    const el = scrollRef.current;
    if (!el || pageHpx <= 0) return;
    const p = Math.min(pages, Math.floor(el.scrollTop / pageHpx) + 1);
    if (p !== currentPage) {
      setCurrentPage(p);
      setPageInput(fa(p));
    }
  };

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await dialogRef.current?.requestFullscreen();
    } catch {
      /* تمام‌صفحه در دسترس نیست — بی‌صدا رد شو */
    }
  };

  const handlePrint = () => {
    const settings = { paperSize, orientation: paperOrientation, fontFamily, fontSize, printScaleMode, printScalePercent };
    setActivePrintSettings(settings);
    // مقیاس چاپ واقعی: «برازش با عرض کاغذ» مثل Chrome محتوا را کوچک می‌کند تا جا شود.
    let finalScale = isFixedPoster ? 1 : resolvePrintScalePercent(settings) / 100;
    if (!isFixedPoster && printScaleMode === 'fit-width') {
      const content = contentRef.current;
      const probe = content?.querySelector<HTMLElement>('[data-print-scale-root]') ?? content;
      const printableW = sheet.w - PAGE_MARGIN * 2;
      const contentW = probe?.scrollWidth ?? printableW;
      finalScale = contentW > printableW + 2 ? Math.max(0.25, Math.min(1, printableW / contentW)) : 1;
      setFitPrintScale(Number(finalScale.toFixed(3)));
    }
    setActivePrintScale(finalScale);
    syncPrintStudioPageStyle(settings);
    if (onPrint) onPrint(paperOrientation);
    else window.print();
  };

  const parseNumberInput = (raw: string): number => {
    const latin = raw
      .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
      .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
      .trim();
    return Number(latin);
  };
  const commitFontSize = () => {
    const n = parseNumberInput(fontSizeInput);
    if (!Number.isFinite(n)) { setFontSizeInput(String(fontSize)); return; }
    const v = Math.min(160, Math.max(70, Math.round(n)));
    setFontSize(v);
    setFontSizeInput(String(v));
  };
  const commitZoom = () => {
    const n = parseNumberInput(zoomInput);
    if (!Number.isFinite(n)) {
      setZoomInput(String(Math.round((typeof zoomMode === 'number' ? zoomMode : scale) * 100)));
      return;
    }
    const v = Math.min(300, Math.max(25, Math.round(n)));
    setZoomMode(v / 100);
    setZoomInput(String(v));
  };
  const commitPrintScale = () => {
    const n = parseNumberInput(printScaleInput);
    if (!Number.isFinite(n)) {
      setPrintScaleInput(String(printScaleMode === 'fit-width' ? Math.round(effectivePrintScale * 100) : printScalePercent));
      return;
    }
    const v = clampPrintScalePercent(n);
    setPrintScaleMode('custom');
    setPrintScalePercent(v);
    setPrintScaleInput(String(v));
  };

  const toolBtn =
    'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg px-2 text-white/90 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 disabled:opacity-40';

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={`پیش‌نمایش چاپ — ${title}`}
      className="fixed inset-0 z-[90] flex flex-col bg-[#525659] print:hidden animate-in fade-in duration-150"
    >
      {/* نوار ابزار استودیو */}
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 bg-[#3c3f41] px-2 text-white shadow-md sm:px-3" dir="rtl">
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <button type="button" onClick={onClose} aria-label="بستن پیش‌نمایش" title="بستن (Esc)" className={`${toolBtn} shrink-0`}>
            <span aria-hidden="true" className="text-lg leading-none">✕</span>
          </button>
          <span className="hidden min-w-0 flex-1 truncate text-xs font-bold md:inline" title={title}>{title}</span>
          <span aria-hidden="true" className="mx-1 hidden h-6 w-px bg-white/20 sm:block" />
          <button type="button" onClick={handlePrint} aria-label="چاپ" title="چاپ" className={toolBtn}>
            <span aria-hidden="true" className="text-base">🖨️</span>
          </button>
          <button type="button" onClick={handlePrint} aria-label="ذخیره به‌صورت PDF" title="ذخیره به‌صورت PDF (از پنجره چاپ)" className={toolBtn}>
            <span aria-hidden="true" className="text-base">💾</span>
          </button>
        </div>

        {/* ناوبری صفحه — در عرض‌های کم دکمه‌های اول/آخر پنهان می‌شوند تا نوار بیرون نزند */}
        <div className="flex min-w-0 items-center gap-0.5" aria-label="ناوبری صفحه‌ها">
          <button type="button" onClick={() => goToPage(1)} disabled={currentPage <= 1} aria-label="صفحه اول" title="صفحه اول" className={`${toolBtn} hidden min-[560px]:inline-flex`}><span aria-hidden="true">⏮</span></button>
          <button type="button" onClick={() => goToPage(currentPage - 1)} disabled={currentPage <= 1} aria-label="صفحه قبلی" title="صفحه قبلی" className={toolBtn}><span aria-hidden="true">◀</span></button>
          <input
            value={pageInput}
            onChange={e => setPageInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') {
                const n = Number(e.currentTarget.value.replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))));
                if (Number.isFinite(n) && n > 0) goToPage(n);
              }
            }}
            inputMode="numeric"
            aria-label="شماره صفحه"
            className="h-9 w-10 rounded-md bg-white/10 px-1 text-center text-xs font-bold text-white outline-none focus:ring-2 focus:ring-white/70 min-[560px]:w-14"
          />
          <span className="hidden px-1 text-xs whitespace-nowrap text-white/80 min-[560px]:inline">از {fa(pages)}</span>
          <button type="button" onClick={() => goToPage(currentPage + 1)} disabled={currentPage >= pages} aria-label="صفحه بعدی" title="صفحه بعدی" className={toolBtn}><span aria-hidden="true">▶</span></button>
          <button type="button" onClick={() => goToPage(pages)} disabled={currentPage >= pages} aria-label="صفحه آخر" title="صفحه آخر" className={`${toolBtn} hidden min-[560px]:inline-flex`}><span aria-hidden="true">⏭</span></button>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button type="button" onClick={() => setZoomMode(z => Math.max(0.25, (typeof z === 'number' ? z : scale) - 0.25))} aria-label="کوچک‌نمایی" title="کوچک‌نمایی" className={toolBtn}><span aria-hidden="true" className="text-base">−</span></button>
          <select
            value={typeof zoomMode === 'number' ? 'custom' : zoomMode}
            onChange={e => {
              const v = e.target.value;
              if (v === 'fit-width' || v === 'fit-page') setZoomMode(v);
              else setZoomMode(Number(v) / 100);
            }}
            aria-label="مقیاس نمایش"
            className="hidden h-9 rounded-md bg-white/10 px-1 text-xs font-bold text-white outline-none focus:ring-2 focus:ring-white/70 md:block [&>option]:text-slate-900"
          >
            <option value="fit-width">برازش عرض</option>
            <option value="fit-page">برازش صفحه</option>
            <option value="50">۵۰٪</option>
            <option value="75">۷۵٪</option>
            <option value="100">۱۰۰٪</option>
            <option value="125">۱۲۵٪</option>
            <option value="150">۱۵۰٪</option>
            <option value="200">۲۰۰٪</option>
            {typeof zoomMode === 'number' && <option value="custom">{fa(Math.round(zoomMode * 100))}٪</option>}
          </select>
          <button type="button" onClick={() => setZoomMode(z => Math.min(3, (typeof z === 'number' ? z : scale) + 0.25))} aria-label="بزرگ‌نمایی" title="بزرگ‌نمایی" className={toolBtn}><span aria-hidden="true" className="text-base">＋</span></button>
          <button type="button" onClick={toggleFullscreen} aria-label={isFullscreen ? 'خروج از تمام‌صفحه' : 'تمام‌صفحه'} title={isFullscreen ? 'خروج از تمام‌صفحه' : 'تمام‌صفحه'} className={`${toolBtn} hidden min-[560px]:inline-flex`}>
            <span aria-hidden="true" className="text-base">{isFullscreen ? '🗗' : '⛶'}</span>
          </button>
        </div>
      </div>

      {/* ردیف تنظیمات سراسری چاپ: کاغذ/جهت + فونت/اندازه + درصد مقیاس */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-t border-white/10 bg-[#3c3f41] px-2 py-1.5 text-white sm:px-3" dir="rtl">
        <label className="flex items-center gap-1">
          <span className="text-2xs font-bold text-white/75">کاغذ</span>
          <select
            value={paperSize}
            onChange={e => {
              setPaperSize(e.target.value as PaperSizeId);
              setCurrentPage(1);
              setPageInput('۱');
            }}
            aria-label="اندازه کاغذ"
            title="اندازه کاغذ"
            className="h-9 rounded-md bg-white/10 px-1 text-xs font-bold text-white outline-none focus:ring-2 focus:ring-white/70 [&>option]:text-slate-900"
          >
            {(Object.keys(PAPER_SIZES) as PaperSizeId[]).map(id => (
              <option key={id} value={id}>{PAPER_SIZES[id].label}</option>
            ))}
          </select>
        </label>
        {allowOrientationToggle && (
          <select
            value={paperOrientation}
            onChange={e => {
              setPaperOrientation(e.target.value as 'landscape' | 'portrait');
              setCurrentPage(1);
              setPageInput('۱');
            }}
            aria-label="جهت کاغذ"
            title="جهت کاغذ"
            className="h-9 rounded-md bg-white/10 px-1 text-xs font-bold text-white outline-none focus:ring-2 focus:ring-white/70 [&>option]:text-slate-900"
          >
            <option value="landscape">افقی</option>
            <option value="portrait">عمودی</option>
          </select>
        )}
        <label className="flex items-center gap-1">
          <span className="text-2xs font-bold text-white/75">فونت</span>
          <select
            value={fontFamily}
            onChange={e => setFontFamily(e.target.value as FontFamilyId)}
            aria-label="خانواده فونت چاپ"
            title="خانواده فونت چاپ"
            className="h-9 rounded-md bg-white/10 px-1 text-xs font-bold text-white outline-none focus:ring-2 focus:ring-white/70 [&>option]:text-slate-900"
          >
            {(Object.keys(FONT_FAMILIES) as FontFamilyId[]).map(id => (
              <option key={id} value={id}>{FONT_FAMILIES[id].label}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1">
          <span className="text-2xs font-bold text-white/75">اندازه قلم</span>
          <input
            value={fontSizeInput}
            onChange={e => {
              const raw = e.target.value;
              setFontSizeInput(raw);
              const n = parseNumberInput(raw);
              if (Number.isFinite(n) && n >= 70 && n <= 160) setFontSize(Math.round(n));
            }}
            onBlur={commitFontSize}
            onKeyDown={e => {
              if (e.key === 'Enter') e.currentTarget.blur();
              else if (e.key === 'Escape') {
                setFontSizeInput(String(fontSize));
                e.currentTarget.blur();
              }
            }}
            inputMode="numeric"
            aria-label="اندازه قلم (درصد)"
            title="اندازه قلم نسبت به اندازهٔ استاندارد (۷۰ تا ۱۶۰ درصد)"
            className="h-9 w-12 rounded-md bg-white/10 px-1 text-center text-xs font-bold text-white outline-none focus:ring-2 focus:ring-white/70"
          />
          <span className="text-2xs text-white/70">٪</span>
        </label>
        <label className="flex items-center gap-1">
          <span className="text-2xs font-bold text-white/75">مقیاس چاپ</span>
          <select
            value={printScaleMode}
            onChange={e => {
              const v = e.target.value as PrintScaleMode;
              setPrintScaleMode(v);
              if (v === 'default') setPrintScalePercent(100);
            }}
            aria-label="حالت مقیاس چاپ"
            title="مقیاس چاپ واقعی (مشابه Chrome)"
            className="h-9 rounded-md bg-white/10 px-1 text-xs font-bold text-white outline-none focus:ring-2 focus:ring-white/70 [&>option]:text-slate-900"
          >
            <option value="default">پیش‌فرض</option>
            <option value="fit-width">برازش با عرض کاغذ</option>
            <option value="custom">درصد دلخواه</option>
          </select>
        </label>
        <label className="flex items-center gap-1">
          <span className="text-2xs font-bold text-white/75">درصد چاپ</span>
          <input
            ref={scaleInputRef}
            value={printScaleInput}
            onChange={e => {
              setPrintScaleInput(e.target.value);
              const n = parseNumberInput(e.target.value);
              if (Number.isFinite(n) && n >= 25 && n <= 200) {
                setPrintScaleMode('custom');
                setPrintScalePercent(Math.round(n));
              }
            }}
            onBlur={commitPrintScale}
            onKeyDown={e => {
              if (e.key === 'Enter') e.currentTarget.blur();
              else if (e.key === 'Escape') {
                const pct = printScaleMode === 'fit-width' ? Math.round(effectivePrintScale * 100) : printScalePercent;
                setPrintScaleInput(String(pct));
                e.currentTarget.blur();
              }
            }}
            inputMode="numeric"
            aria-label="درصد مقیاس چاپ"
            title="مقیاس چاپ واقعی روی کاغذ (۲۵ تا ۲۰۰ درصد) — مشابه مقیاس چاپ Chrome"
            className="h-9 w-12 rounded-md bg-white/10 px-1 text-center text-xs font-bold text-white outline-none focus:ring-2 focus:ring-white/70"
          />
          <span className="text-2xs text-white/70">٪</span>
        </label>
      </div>

      {/* بوم پیش‌نمایش */}
      <div ref={scrollRef} onScroll={onScrollPreview} className="flex-1 overflow-auto" dir="rtl">
        <div className="mx-auto flex justify-center p-6">
          <div
            ref={sheetRef}
            className="print-studio-sheet relative shrink-0 bg-white text-black shadow-2xl"
            style={{
              width: sheet.w,
              fontFamily: fontStack,
              fontSize: `calc(16px * ${fontSize / 100})`,
              '--print-font-family': fontStack,
              '--print-font-scale': fontSize / 100,
              ...({ zoom: scale } as React.CSSProperties),
            } as PrintCssVars}
          >
            <div ref={contentRef} className="relative p-[30px]">
              <div data-print-scale-root className="relative" style={{ zoom: effectivePrintScale } as React.CSSProperties}>
                {cloneSelector ? (
                  clonedHtml ? (
                    <div className={clonedClass.trim() ? clonedClass : cloneSelector === '.transcript-print-area' ? 'transcript-print-area' : undefined} dangerouslySetInnerHTML={{ __html: clonedHtml }} />
                  ) : (
                    <div className="p-8 text-center text-xs font-bold text-slate-500">محتوای پیش‌نمایش یافت نشد.</div>
                  )
                ) : (
                  children
                )}
                {/* خطوط راهنمای شکست صفحه */}
                {Array.from({ length: Math.max(0, pages - 1) }, (_, i) => (
                  <div
                    key={i}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 border-t-2 border-dashed border-rose-400/70"
                    style={{ top: pageStep * (i + 1) }}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
