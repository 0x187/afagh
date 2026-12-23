'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { OFFLINE_SNAPSHOT_KEY } from '@/lib/offline-snapshot';

/**
 * ثبتِ Service Worker برای تجربهٔ اپ‌مانند (نصب روی صفحهٔ اصلی + آفلاین سبک).
 * فقط در محیطِ مرورگر و پس از load اجرا می‌شود تا بارگذاری اولیه کند نشود.
 *
 * پاک‌سازی اسنپ‌شات آفلاین در `/login`: پس از خروج از حساب یا پایان نشست،
 * دادهٔ دروس/برنامه که روی دستگاه ذخیره شده بود نباید برای نفر بعدی بماند.
 */
export default function PwaRegister() {
  const pathname = usePathname();

  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
    const register = () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    };
    if (document.readyState === 'complete') register();
    else window.addEventListener('load', register, { once: true });
    return () => window.removeEventListener('load', register);
  }, []);

  useEffect(() => {
    if (pathname !== '/login') return;
    try {
      window.localStorage.removeItem(OFFLINE_SNAPSHOT_KEY);
    } catch {
      /* ignore */
    }
  }, [pathname]);

  return null;
}
