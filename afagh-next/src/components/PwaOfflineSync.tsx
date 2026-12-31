'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  OFFLINE_SNAPSHOT_KEY,
  parseOfflineSnapshot,
  type OfflineSnapshot,
} from '@/lib/offline-snapshot';
import { formatJalaliDateTime } from '@/lib/calendar';

/**
 * همگام‌سازی محتوای آفلاین دانشجو (P2-1) + نشانگر وضعیت اتصال.
 *
 * - در حالت آنلاین، اسنپ‌شات دروس/برنامه/آزمون را از API می‌گیرد و در
 *   `localStorage` نگه می‌دارد تا `offline.html` هنگام قطعی نمایش دهد.
 * - با رویدادهای `online` / `offline` و بازگشت به تب (`visibilitychange`)
 *   به‌روزرسانی می‌شود؛ پس از اتصال مجدد، محتوای محلی تازه می‌شود.
 * - فقط خواندنی است؛ هیچ عملیات حساسی (آزمون، مالی، انتخاب واحد) در صف
 *   آفلاین قرار نمی‌گیرد.
 */

const AUTO_REFRESH_MS = 15 * 60_000;
const FIRST_SYNC_DELAY_MS = 1200;
const FLASH_MS = 4000;

function formatSyncLabel(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const out = formatJalaliDateTime(d);
  return out === '—' ? null : out;
}

function readStoredSnapshot(): OfflineSnapshot | null {
  try {
    const raw = window.localStorage.getItem(OFFLINE_SNAPSHOT_KEY);
    const parsed = parseOfflineSnapshot(raw);
    // F-P2-3: اسنپ‌شات منقضی را فعالانه از دستگاه پاک کن تا در هیچ مسیری نمایش یابد.
    if (!parsed && raw) window.localStorage.removeItem(OFFLINE_SNAPSHOT_KEY);
    return parsed;
  } catch {
    return null;
  }
}

export default function PwaOfflineSync() {
  const [online, setOnline] = useState(true);
  const [syncAt, setSyncAt] = useState<string | null>(null);
  const [flash, setFlash] = useState<'synced' | null>(null);
  const syncingRef = useRef(false);
  const lastAttemptRef = useRef(0);
  const flashTimerRef = useRef<number | null>(null);

  const syncNow = useCallback(async (opts?: { force?: boolean }): Promise<boolean> => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    if (syncingRef.current) return false;
    if (!opts?.force && Date.now() - lastAttemptRef.current < AUTO_REFRESH_MS) return false;
    syncingRef.current = true;
    lastAttemptRef.current = Date.now();
    try {
      const res = await fetch('/api/student/offline-snapshot', {
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { accept: 'application/json' },
      });
      if (!res.ok) return false;
      const data: unknown = await res.json();
      const snapshot = parseOfflineSnapshot(JSON.stringify(data));
      if (!snapshot) return false;
      try {
        window.localStorage.setItem(OFFLINE_SNAPSHOT_KEY, JSON.stringify(snapshot));
      } catch {
        /* حافظه پر یا غیرفعال — نمایش آفلاین در دسترس نخواهد بود */
      }
      setSyncAt(snapshot.generatedAt);
      return true;
    } catch {
      /* شبکه قطع یا سرور در دسترس نیست؛ اسنپ‌شات قبلی حفظ می‌شود */
      return false;
    } finally {
      syncingRef.current = false;
    }
  }, []);

  useEffect(() => {
    const stored = readStoredSnapshot();
    if (stored) setSyncAt(stored.generatedAt);
    setOnline(typeof navigator === 'undefined' ? true : navigator.onLine !== false);

    const onOnline = () => {
      setOnline(true);
      void syncNow({ force: true }).then((saved) => {
        if (!saved) return;
        if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
        setFlash('synced');
        flashTimerRef.current = window.setTimeout(() => setFlash(null), FLASH_MS);
      });
    };
    const onOffline = () => {
      setOnline(false);
      setFlash(null);
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible' && navigator.onLine !== false) {
        void syncNow();
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisible);

    const first = window.setTimeout(() => {
      if (navigator.onLine !== false) void syncNow({ force: true });
    }, FIRST_SYNC_DELAY_MS);

    return () => {
      window.clearTimeout(first);
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [syncNow]);

  const syncLabel = formatSyncLabel(syncAt);

  if (online && flash !== 'synced') return null;

  if (online) {
    return (
      <div
        role="status"
        aria-live="polite"
        dir="rtl"
        className="pointer-events-none fixed inset-x-0 bottom-24 z-[60] flex justify-center px-3 print:hidden lg:bottom-5"
      >
        <div className="pointer-events-auto flex max-w-md items-center gap-2 rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-2 text-xs font-bold text-emerald-900 shadow-lg">
          <span aria-hidden="true" className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
          اتصال برقرار شد و محتوای آفلاین به‌روزرسانی شد.
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      dir="rtl"
      className="pointer-events-none fixed inset-x-0 bottom-24 z-[60] flex justify-center px-3 print:hidden lg:bottom-5"
    >
      <div className="pointer-events-auto flex max-w-md flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-bold text-amber-900 shadow-lg">
        <span aria-hidden="true" className="inline-block h-2 w-2 rounded-full bg-amber-500" />
        <span>اتصال اینترنت قطع است — محتوای همگام‌شده در دسترس است.</span>
        {syncLabel && (
          <span className="font-medium text-amber-800">آخرین همگام‌سازی: {syncLabel}</span>
        )}
      </div>
    </div>
  );
}
