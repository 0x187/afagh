import { useCallback, useEffect, useRef, useState } from 'react';
import {
  loadPrintSettings, savePrintSettings, pageSizeCss, type PrintSettings,
} from '@/lib/print-settings';

const dims = (s: PrintSettings) => {
  const base: Record<string, [number, number]> = {
    A4: [794, 1123], A3: [1123, 1587], A5: [559, 794], Letter: [816, 1056],
  };
  const [w, h] = base[s.paper];
  return s.orientation === 'landscape' ? [h, w] : [w, h];
};

export function PrintStudioHost() {
  const [open, setOpen] = useState(false);
  const [html, setHtml] = useState('');
  const [settings, setSettings] = useState<PrintSettings>(() => loadPrintSettings());
  const closeRef = useRef<HTMLButtonElement>(null);

  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    const onOpen = (e: Event) => {
      const selector = (e as CustomEvent<{ selector?: string }>).detail?.selector;
      const src = (selector ? document.querySelector(selector) : null)
        ?? document.querySelector('.print-area, .transcript-print-area, main');
      setHtml(src ? src.innerHTML : '');
      setSettings(loadPrintSettings());
      setOpen(true);
    };
    window.addEventListener('afagh:print-studio', onOpen);
    return () => window.removeEventListener('afagh:print-studio', onOpen);
  }, []);
  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, close]);

  if (!open) return null;
  const [w, h] = dims(settings);
  const update = (patch: Partial<PrintSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    savePrintSettings(next);
  };
  const doPrint = () => {
    const holder = document.createElement('div');
    holder.id = 'transcript-print-root';
    holder.innerHTML = `<div class="print-studio-doc" style="font-family:var(--print-font);font-size:var(--print-font-size);filter:var(--print-filter)">${html}</div>`;
    document.body.appendChild(holder);
    document.body.classList.add('printing-transcript');
    const style = document.createElement('style');
    style.textContent = pageSizeCss(settings);
    document.head.appendChild(style);
    const done = () => {
      document.body.classList.remove('printing-transcript');
      style.remove(); holder.remove();
      window.removeEventListener('afterprint', done);
    };
    window.addEventListener('afterprint', done);
    window.print();
    setTimeout(done, 3000);
  };
  const pages = Math.max(1, Math.ceil(html.length / 12000));
  return (
    <div role="dialog" aria-modal="true" aria-label="استودیو چاپ"
      className="fixed inset-0 z-[90] flex flex-col bg-slate-900/95 text-white print:hidden">
      <div className="flex flex-wrap items-center gap-2 p-3 text-sm font-bold">
        <span>🖨️ استودیو چاپ · {pages.toLocaleString('fa-IR')} صفحه</span>
        <select aria-label="کاغذ" className="rounded bg-white px-2 py-2 text-slate-900" value={settings.paper}
          onChange={(e) => update({ paper: e.target.value as PrintSettings['paper'] })}>
          {['A4', 'A3', 'A5', 'Letter'].map((p) => <option key={p}>{p}</option>)}
        </select>
        <button type="button" className="min-h-[44px] rounded bg-white/15 px-3"
          onClick={() => update({ orientation: settings.orientation === 'portrait' ? 'landscape' : 'portrait' })}>
          {settings.orientation === 'portrait' ? 'عمودی' : 'افقی'}
        </button>
        <select aria-label="فونت" className="rounded bg-white px-2 py-2 text-slate-900" value={settings.font}
          onChange={(e) => update({ font: e.target.value as PrintSettings['font'] })}>
          {['Vazirmatn', 'Shabnam', 'Sahel', 'Tahoma'].map((f) => <option key={f}>{f}</option>)}
        </select>
        <label className="flex items-center gap-1">اندازه
          <input type="range" min={70} max={160} value={settings.fontSizePercent}
            onChange={(e) => update({ fontSizePercent: Number(e.target.value) })} />
          {settings.fontSizePercent.toLocaleString('fa-IR')}٪
        </label>
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={settings.bw} onChange={(e) => update({ bw: e.target.checked })} /> سیاه‌وسفید
        </label>
        <span className="flex-1" />
        <button type="button" className="min-h-[44px] rounded bg-emerald-600 px-4 font-black" onClick={doPrint}>چاپ</button>
        <button ref={closeRef} type="button" className="min-h-[44px] rounded bg-white/15 px-4" onClick={close}>بستن</button>
      </div>
      <div className="flex-1 overflow-auto p-4">
        <div className="mx-auto bg-white p-[30px] text-slate-900 shadow"
          style={{
            width: w, minHeight: h, maxWidth: '100%',
            fontFamily: `"${settings.font}", Tahoma, sans-serif`,
            fontSize: `${settings.fontSizePercent}%`,
            filter: settings.bw ? 'grayscale(1)' : undefined,
          }}
          dangerouslySetInnerHTML={{ __html: html }} />
      </div>
    </div>
  );
}

export function PrintButton({ selector, label = '🖨️ چاپ' }: { selector?: string; label?: string }) {
  return (
    <button type="button" className="inline-flex min-h-[44px] items-center rounded-lg border px-3 text-sm font-bold print:hidden"
      onClick={() => window.dispatchEvent(new CustomEvent('afagh:print-studio', { detail: { selector } }))}>
      {label}
    </button>
  );
}
export const PrintTranscriptButton = () => <PrintButton selector=".transcript-print-area" />;
