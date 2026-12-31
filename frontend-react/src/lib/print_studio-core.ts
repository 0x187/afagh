// ═══ Print studio core (pure) — port of lib/print-settings.ts (FINAL) ═══
//
// The existing lib/print-settings.ts is a simplified subset (paper/font/bw,
// print-scale aliased to font size). This module carries the full Next
// contract: PAPER_SIZES/FONT_FAMILIES, print-scale modes
// (default/fit-width/custom 25–200%), active-settings CSS vars and the
// @page injection — plus the studio geometry (sheet px, page count, zoom
// fit) as pure functions so they are unit-testable without a DOM.

export type PaperSizeId = 'A4' | 'A3' | 'A5' | 'Letter';
export type PrintOrientation = 'portrait' | 'landscape';
export type FontFamilyId = 'vazirmatn' | 'shabnam' | 'sahel' | 'tahoma';
export type PrintScaleMode = 'default' | 'fit-width' | 'custom';

export type PrintStudioSettings = {
  paperSize: PaperSizeId;
  orientation: PrintOrientation;
  fontFamily: FontFamilyId;
  /** درصد اندازهٔ قلم (۷۰–۱۶۰ در استودیو) */
  fontSize: number;
  printScaleMode: PrintScaleMode;
  /** درصد مقیاس چاپ دلخواه (۲۵ تا ۲۰۰) */
  printScalePercent: number;
  bw: boolean;
};

export const DEFAULT_PRINT_STUDIO_SETTINGS: PrintStudioSettings = {
  paperSize: 'A4', orientation: 'portrait', fontFamily: 'vazirmatn',
  fontSize: 100, printScaleMode: 'default', printScalePercent: 100, bw: false,
};

type PaperDef = {
  label: string; css: string;
  mm: { portrait: { w: number; h: number }; landscape: { w: number; h: number } };
  px: { portrait: { w: number; h: number }; landscape: { w: number; h: number } };
};

export const PAPER_SIZES: Record<PaperSizeId, PaperDef> = {
  A4: {
    label: 'A4 (۲۱۰×۲۹۷)', css: 'A4',
    mm: { portrait: { w: 210, h: 297 }, landscape: { w: 297, h: 210 } },
    px: { portrait: { w: 794, h: 1123 }, landscape: { w: 1123, h: 794 } },
  },
  A3: {
    label: 'A3 (۲۹۷×۴۲۰)', css: 'A3',
    mm: { portrait: { w: 297, h: 420 }, landscape: { w: 420, h: 297 } },
    px: { portrait: { w: 1123, h: 1587 }, landscape: { w: 1587, h: 1123 } },
  },
  A5: {
    label: 'A5 (۱۴۸×۲۱۰)', css: 'A5',
    mm: { portrait: { w: 148, h: 210 }, landscape: { w: 210, h: 148 } },
    px: { portrait: { w: 559, h: 794 }, landscape: { w: 794, h: 559 } },
  },
  Letter: {
    label: 'Letter (۲۱۶×۲۷۹)', css: 'Letter',
    mm: { portrait: { w: 216, h: 279 }, landscape: { w: 279, h: 216 } },
    px: { portrait: { w: 816, h: 1056 }, landscape: { w: 1056, h: 816 } },
  },
};

export const FONT_FAMILIES: Record<FontFamilyId, { label: string; stack: string }> = {
  vazirmatn: { label: 'وزیرمتن', stack: "'Vazirmatn', Tahoma, sans-serif" },
  shabnam: { label: 'شبنم', stack: "'Shabnam', 'Vazirmatn', Tahoma, sans-serif" },
  sahel: { label: 'ساحل', stack: "'Sahel', 'Vazirmatn', Tahoma, sans-serif" },
  tahoma: { label: 'تاهوما', stack: "Tahoma, 'Vazirmatn', Arial, sans-serif" },
};

/** حاشیهٔ برگهٔ پیش‌نمایش (px در 96dpi ≈ ۸mm) — PAGE_MARGIN در Next */
export const PAGE_MARGIN_PX = 30;

export const paperSheetPx = (p: PaperSizeId, o: PrintOrientation) => PAPER_SIZES[p].px[o];
export const paperDimensionsMm = (p: PaperSizeId, o: PrintOrientation) => PAPER_SIZES[p].mm[o];
export const paperCssSize = (p: PaperSizeId, o: PrintOrientation) => `${PAPER_SIZES[p].css} ${o}`;
export const fontFamilyStack = (id: FontFamilyId) => FONT_FAMILIES[id]?.stack ?? FONT_FAMILIES.vazirmatn.stack;

export const clampFontSize = (v: number) => Math.min(160, Math.max(70, Math.round(v) || 100));
export const clampPrintScalePercent = (v: number) => Math.max(25, Math.min(200, Math.round(v) || 100));

/** مقیاس چاپ عددی برای حالت‌های غیر از برازش؛ برازش با اندازه‌گیری جایگزین می‌شود. */
export function resolvePrintScalePercent(
  s: Pick<PrintStudioSettings, 'printScaleMode' | 'printScalePercent'>,
): number {
  return s.printScaleMode === 'custom' ? clampPrintScalePercent(s.printScalePercent) : 100;
}

/** برازش با عرض کاغذ: اگر محتوا پهن‌تر از ناحیهٔ قابل چاپ است، کوچکش کن (کف ۲۵٪). */
export function fitWidthScale(contentW: number, printableW: number): number {
  if (contentW <= printableW + 2 || contentW <= 0) return 1;
  return Math.max(0.25, Math.min(1, printableW / contentW));
}

export type ZoomMode = 'fit-width' | 'fit-page' | number;

/** زوم پیش‌نمایش از ابعاد کانتینر و برگه (Next: fitW/fitP با سقف ۲ و کف ۰٫۲). */
export function resolveZoom(mode: ZoomMode, containerW: number, containerH: number, sheetW: number, sheetH: number): number {
  if (typeof mode === 'number') return Math.min(3, Math.max(0.25, mode));
  const fitW = Math.min(2, Math.max(0.2, containerW / Math.max(sheetW, 1)));
  if (mode === 'fit-width') return fitW;
  return Math.min(fitW, Math.max(0.2, containerH / Math.max(sheetH, 1)));
}

/** شمار صفحه از ارتفاع محتوا و ارتفاع قابل چاپ، با اثر مقیاس چاپ واقعی. */
export function pageCount(contentH: number, printableH: number, printScale: number): number {
  if (printableH <= 0) return 1;
  return Math.max(1, Math.ceil((Math.max(contentH, 1) / printableH) * Math.max(printScale, 0.01)));
}

/** ورودی عددی فارسی/انگلیسی نوار ابزار (صفحه/زوم/مقیاس). */
export function parseNumberInput(raw: string): number | null {
  const en = raw.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[٪%]/g, '').trim();
  if (!en) return null;
  const n = Number(en);
  return Number.isFinite(n) ? n : null;
}

/** نرمال‌سازی تنظیمات ذخیره‌شده/ورودی — هر مقدار نامعتبر به پیش‌فرض برمی‌گردد. */
export function normalizePrintStudioSettings(raw: unknown): PrintStudioSettings {
  const p = (raw && typeof raw === 'object' ? raw : {}) as Partial<PrintStudioSettings>;
  return {
    paperSize: p.paperSize && p.paperSize in PAPER_SIZES ? p.paperSize : 'A4',
    orientation: p.orientation === 'landscape' ? 'landscape' : 'portrait',
    fontFamily: p.fontFamily && p.fontFamily in FONT_FAMILIES ? p.fontFamily : 'vazirmatn',
    fontSize: clampFontSize(Number(p.fontSize) || 100),
    printScaleMode: p.printScaleMode === 'fit-width' || p.printScaleMode === 'custom' ? p.printScaleMode : 'default',
    printScalePercent: clampPrintScalePercent(Number(p.printScalePercent) || 100),
    bw: p.bw === true,
  };
}

// ── active settings (موتورهای چاپ هنگام تولید @page این را می‌خوانند) ──
let activeSettings: PrintStudioSettings = { ...DEFAULT_PRINT_STUDIO_SETTINGS };
export const getActivePrintStudioSettings = () => activeSettings;

export function setActivePrintStudioSettings(settings: PrintStudioSettings): void {
  activeSettings = { ...settings };
  if (typeof document === 'undefined') return;
  const root = document.documentElement.style;
  root.setProperty('--print-font-family', fontFamilyStack(settings.fontFamily));
  root.setProperty('--print-font-scale', String(Math.max(0.5, Math.min(2, settings.fontSize / 100))));
  root.setProperty('--print-scale', String(resolvePrintScalePercent(settings) / 100));
  const dims = paperDimensionsMm(settings.paperSize, settings.orientation);
  root.setProperty('--print-paper-w-mm', `${dims.w}mm`);
  root.setProperty('--print-paper-h-mm', `${dims.h}mm`);
  // سازگاری با متغیرهای قدیمی lib/print-settings.ts
  root.setProperty('--print-font', fontFamilyStack(settings.fontFamily));
  root.setProperty('--print-font-size', `${settings.fontSize}%`);
  root.setProperty('--print-filter', settings.bw ? 'grayscale(1)' : 'none');
}

export function setActivePrintScale(scale: number): void {
  if (typeof document === 'undefined') return;
  document.documentElement.style.setProperty('--print-scale', String(Math.max(0.25, Math.min(2, scale))));
}

export function resetActivePrintStudioSettings(): void {
  activeSettings = { ...DEFAULT_PRINT_STUDIO_SETTINGS };
  if (typeof document === 'undefined') return;
  const root = document.documentElement.style;
  for (const v of ['--print-font-family', '--print-font-scale', '--print-scale', '--print-paper-w-mm', '--print-paper-h-mm']) {
    root.removeProperty(v);
  }
}

/** استایل تزریقی @page برای چاپ عمومی (syncPrintStudioPageStyle در Next). */
export function syncPrintStudioPageStyle(settings: PrintStudioSettings): HTMLStyleElement | null {
  if (typeof document === 'undefined') return null;
  document.getElementById('print-studio-page-size')?.remove();
  const el = document.createElement('style');
  el.id = 'print-studio-page-size';
  el.textContent = `@page { size: ${paperCssSize(settings.paperSize, settings.orientation)}; }`;
  document.head.appendChild(el);
  return el;
}

const STORAGE_KEY = 'afagh.print.studio.settings';
export function loadPrintStudioSettings(): PrintStudioSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return normalizePrintStudioSettings(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...DEFAULT_PRINT_STUDIO_SETTINGS };
  }
}
export function savePrintStudioSettings(s: PrintStudioSettings): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); } catch { /* ignore */ }
  setActivePrintStudioSettings(s);
}
