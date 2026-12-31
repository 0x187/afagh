export type PrintSettings = {
  paper: 'A4' | 'A3' | 'A5' | 'Letter';
  orientation: 'portrait' | 'landscape';
  font: 'Vazirmatn' | 'Shabnam' | 'Sahel' | 'Tahoma';
  fontSizePercent: number;
  bw: boolean;
};
const KEY = 'afagh.print.settings';
export const defaultPrintSettings: PrintSettings = {
  paper: 'A4', orientation: 'portrait', font: 'Vazirmatn', fontSizePercent: 100, bw: false,
};
export function loadPrintSettings(): PrintSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultPrintSettings;
    const p = JSON.parse(raw) as Partial<PrintSettings>;
    return {
      ...defaultPrintSettings, ...p,
      fontSizePercent: Math.min(160, Math.max(70, Number(p.fontSizePercent) || 100)),
    };
  } catch { return defaultPrintSettings; }
}
export function savePrintSettings(s: PrintSettings): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* ignore */ }
  applyPrintVars(s);
}
export function applyPrintVars(s: PrintSettings): void {
  const r = document.documentElement.style;
  r.setProperty('--print-font', `"${s.font}", Tahoma, sans-serif`);
  r.setProperty('--print-font-size', `${s.fontSizePercent}%`);
  r.setProperty('--print-scale', String(s.fontSizePercent / 100));
  r.setProperty('--print-filter', s.bw ? 'grayscale(1)' : 'none');
}
export function pageSizeCss(s: PrintSettings): string {
  return `@page { size: ${s.paper} ${s.orientation}; margin: 10mm; }`;
}
export function openPrintStudio(selector?: string): void {
  window.dispatchEvent(new CustomEvent('afagh:print-studio', { detail: { selector } }));
}
