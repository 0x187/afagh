'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { formatJalaliDateTime } from '@/lib/calendar';

type Item = {
  id: number;
  eventCode: string | null;
  text: string;
  isRead: boolean;
  createdAt: string | null;
};

/**
 * P1-E3 گزارش UX: زنگ اعلان مرکز آزمون.
 * آخرین اعلانها (ثبت آزمون، اعلام نمره و سایر رویدادهای سامانه)، شمارندهٔ
 * نخوانده، «علامت‌گذاری همه» و کلید ترجیح «اعلان رویدادهای آزمون».
 */
export default function NotificationsBell() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [unread, setUnread] = useState(0);
  const [examEvents, setExamEvents] = useState(true);
  const [busy, setBusy] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/student/notifications');
      const d = await res.json();
      if (d.ok) {
        setItems(d.items as Item[]);
        setUnread(d.unread as number);
        setExamEvents(d.examEvents !== false);
      }
    } catch { /* نوبت بعدی */ }
  }, []);

  useEffect(() => { void load(); }, [load]);

  // بستن پنل با کلیک بیرون
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const post = useCallback(async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      await fetch('/api/student/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch { /* ignore */ } finally {
      setBusy(false);
    }
  }, []);

  const markAll = async () => {
    await post({ action: 'read-all' });
    setUnread(0);
    setItems(list => list.map(i => ({ ...i, isRead: true })));
  };

  const togglePref = async () => {
    const next = !examEvents;
    setExamEvents(next);
    await post({ action: 'pref', examEvents: next });
  };

  return (
    <div ref={boxRef} className="relative shrink-0">
      <button
        onClick={() => setOpen(o => !o)}
        aria-label={`اعلانها${unread > 0 ? ` (${unread} نخوانده)` : ''}`}
        aria-expanded={open}
        className="relative rounded-full border border-slate-200 bg-white p-2.5 text-lg leading-none hover:bg-slate-50"
      >
        
        <span aria-hidden="true">🔔</span>
        {unread > 0 && (
          <span className="absolute -left-1 -top-1 min-w-5 rounded-full bg-rose-600 px-1 py-0.5 text-center text-xs font-black text-white">
            {unread > 9 ? '۹+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          className="absolute left-0 top-12 z-40 max-h-[70vh] w-80 max-w-[85vw] space-y-2 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-3 shadow-xl"
          dir="rtl"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-black text-slate-900">اعلان‌ها</span>
            {unread > 0 && (
              <button onClick={() => void markAll()} disabled={busy}
                className="text-xs font-bold text-sky-700 underline disabled:opacity-50">
                همه خوانده شد
              </button>
            )}
          </div>

          <label className="flex items-center gap-2 rounded-xl bg-slate-50 px-2 py-1.5 text-xs text-slate-700">
            <input type="checkbox" checked={examEvents} onChange={() => void togglePref()} disabled={busy} />
            <span>اعلان ثبت آزمون و اعلام نمره</span>
          </label>

          {items.length === 0 ? (
            <div className="py-4 text-center text-xs text-slate-400">اعلانی ندارید.</div>
          ) : (
            <ul className="space-y-1.5">
              {items.map(i => (
                <li key={i.id}
                  className={`rounded-xl border px-2.5 py-2 text-xs leading-6 ${
                    i.isRead ? 'border-slate-100 text-slate-600' : 'border-sky-200 bg-sky-50/60 text-slate-800'
                  }`}>
                  <div className={i.isRead ? '' : 'font-bold'}>{i.text || i.eventCode || 'اعلان'}</div>
                  {i.createdAt && (
                    <div className="mt-0.5 text-xs text-slate-400">{formatJalaliDateTime(new Date(i.createdAt))}</div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
