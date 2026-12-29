/**
 * تنظیمات سراسری خروجی چاپ (استودیو چاپ).
 *
 * ماژول چاپ سراسری آفاق از همهٔ دکمه‌های چاپ یکسان استفاده می‌کند؛ این فایل
 * منبع واحد اندازهٔ کاغذ، فونت و مقیاس قلم است تا پیش‌نمایش استودیو و موتورهای
 * چاپ واقعی (کارنامه/گزارش/فرم‌ها) یک زبان مشترک داشته باشند:
 *   • ابعاد برگهٔ پیش‌نمایش در 96dpi (متناسب با ISO 216 / Letter)
 *   • اندازهٔ `@page` برای چاپ واقعی
 *   • خانوادهٔ فونت محلی (Vazirmatn/Shabnam/Sahel) یا Tahoma
 *   • ضریب مقیاس قلم (--print-font-scale) روی ریشهٔ سند
 *   • مقیاس چاپ واقعی (--print-scale) برای جا کردن محتوا در کاغذ (مشابه Chrome)
 */
import type { CSSProperties } from 'react';

export type PaperSizeId = 'A4' | 'A3' | 'A5' | 'Letter';
export type PrintOrientation = 'portrait' | 'landscape';
export type FontFamilyId = 'vazirmatn' | 'shabnam' | 'sahel' | 'tahoma';
export type PrintScaleMode = 'default' | 'fit-width' | 'custom';

export type PrintSettings = {
  paperSize: PaperSizeId;
  orientation: PrintOrientation;
  fontFamily: FontFamilyId;
  /** درصد اندازهٔ قلم نسبت به اندازهٔ طراحی‌شدهٔ سند (۱۰۰ = بدون تغییر) */
  fontSize: number;
  /** حالت مقیاس چاپ واقعی (مشابه Chrome): پیش‌فرض/برازش به عرض/دلخواه */
  printScaleMode: PrintScaleMode;
  /** درصد مقیاس چاپ دلخواه (۲۵ تا ۲۰۰) */
  printScalePercent: number;
};

export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  paperSize: 'A4',
  orientation: 'portrait',
  fontFamily: 'vazirmatn',
  fontSize: 100,
  printScaleMode: 'default',
  printScalePercent: 100,
};

type PaperDef = {
  label: string;
  /** نام استاندارد CSS برای @page */
  css: string;
  /** ابعاد کاغذ در میلی‌متر */
  mm: { portrait: { w: number; h: number }; landscape: { w: number; h: number } };
  /** ابعاد کاغذ در 96dpi برای برگهٔ پیش‌نمایش */
  px: { portrait: { w: number; h: number }; landscape: { w: number; h: number } };
};

export const PAPER_SIZES: Record<PaperSizeId, PaperDef> = {
  A4: {
    label: 'A4 (۲۱۰×۲۹۷)',
    css: 'A4',
    mm: { portrait: { w: 210, h: 297 }, landscape: { w: 297, h: 210 } },
    px: { portrait: { w: 794, h: 1123 }, landscape: { w: 1123, h: 794 } },
  },
  A3: {
    label: 'A3 (۲۹۷×۴۲۰)',
    css: 'A3',
    mm: { portrait: { w: 297, h: 420 }, landscape: { w: 420, h: 297 } },
    px: { portrait: { w: 1123, h: 1587 }, landscape: { w: 1587, h: 1123 } },
  },
  A5: {
    label: 'A5 (۱۴۸×۲۱۰)',
    css: 'A5',
    mm: { portrait: { w: 148, h: 210 }, landscape: { w: 210, h: 148 } },
    px: { portrait: { w: 559, h: 794 }, landscape: { w: 794, h: 559 } },
  },
  Letter: {
    label: 'Letter (۲۱۶×۲۷۹)',
    css: 'Letter',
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

export function paperSheetPx(paperSize: PaperSizeId, orientation: PrintOrientation): { w: number; h: number } {
  return PAPER_SIZES[paperSize].px[orientation];
}

export function paperDimensionsMm(paperSize: PaperSizeId, orientation: PrintOrientation): { w: number; h: number } {
  return PAPER_SIZES[paperSize].mm[orientation];
}

export function paperCssSize(paperSize: PaperSizeId, orientation: PrintOrientation): string {
  return `${PAPER_SIZES[paperSize].css} ${orientation}`;
}

export function fontFamilyStack(id: FontFamilyId): string {
  return FONT_FAMILIES[id]?.stack ?? FONT_FAMILIES.vazirmatn.stack;
}

export function clampPrintScalePercent(value: number): number {
  return Math.max(25, Math.min(200, Math.round(value)));
}

/** مقیاس چاپ عددی برای حالت‌های غیر از برازش؛ برازش بعداً با اندازه‌گیری جایگزین می‌شود. */
export function resolvePrintScalePercent(settings: Pick<PrintSettings, 'printScaleMode' | 'printScalePercent'>): number {
  if (settings.printScaleMode === 'custom') return clampPrintScalePercent(settings.printScalePercent);
  return 100;
}

let activeSettings: PrintSettings = { ...DEFAULT_PRINT_SETTINGS };

/** موتورهای چاپ (کارنامه/گزارش) هنگام تولید @page و صفحه‌بندی این را می‌خوانند. */
export function getActivePrintSettings(): PrintSettings {
  return activeSettings;
}

/** تنظیمات استودیو را روی ریشهٔ سند (متغیرهای CSS چاپ) و حالت فعال می‌نشاند. */
export function setActivePrintSettings(settings: PrintSettings): void {
  activeSettings = { ...settings };
  if (typeof document === 'undefined') return;
  const root = document.documentElement.style;
  root.setProperty('--print-font-family', fontFamilyStack(settings.fontFamily));
  root.setProperty('--print-font-scale', String(Math.max(0.5, Math.min(2, settings.fontSize / 100))));
  root.setProperty('--print-scale', String(resolvePrintScalePercent(settings) / 100));
  const dims = paperDimensionsMm(settings.paperSize, settings.orientation);
  root.setProperty('--print-paper-w-mm', `${dims.w}mm`);
  root.setProperty('--print-paper-h-mm', `${dims.h}mm`);
}

/** مقدار نهایی مقیاس چاپ (مثلاً پس از محاسبهٔ برازش عرض) روی ریشه منتشر می‌شود. */
export function setActivePrintScale(scale: number): void {
  const s = Math.max(0.25, Math.min(2, scale));
  if (typeof document === 'undefined') return;
  document.documentElement.style.setProperty('--print-scale', String(s));
}

export function resetActivePrintSettings(): void {
  activeSettings = { ...DEFAULT_PRINT_SETTINGS };
  if (typeof document === 'undefined') return;
  const root = document.documentElement.style;
  root.removeProperty('--print-font-family');
  root.removeProperty('--print-font-scale');
  root.removeProperty('--print-scale');
  root.removeProperty('--print-paper-w-mm');
  root.removeProperty('--print-paper-h-mm');
}

/** استایل تزریقی @page برای چاپ‌های عمومی که موتور اختصاصی ندارند (window.print). */
export function syncPrintStudioPageStyle(settings: PrintSettings): HTMLStyleElement | null {
  if (typeof document === 'undefined') return null;
  document.getElementById('print-studio-page-size')?.remove();
  const el = document.createElement('style');
  el.id = 'print-studio-page-size';
  el.textContent = `@page { size: ${paperCssSize(settings.paperSize, settings.orientation)}; }`;
  document.head.appendChild(el);
  return el;
}

/** نوع کمکی برای پاس‌دادن متغیرهای CSS در style جاوااسکریپتی React */
export type PrintCssVars = CSSProperties & {
  '--print-font-family'?: string;
  '--print-font-scale'?: number;
};
