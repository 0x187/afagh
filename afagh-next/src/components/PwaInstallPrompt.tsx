'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * دعوت به نصب PWA (P2-2)
 *
 * - رویداد `beforeinstallprompt` را نگه می‌دارد و فقط با کلیک کاربر، دیالوگ
 *   نصب مرورگر را باز می‌کند (بدون مزاحمتِ خودکار).
 * - اگر برنامه از قبل نصب/در حالت standalone باشد یا کاربر «بعداً» بزند،
 *   دیگر نمایش داده نمی‌شود؛ «بعداً» ۱۴ روز به خاطر سپرده می‌شود.
 * - روی مرورگرهایی که نصب را پشتیبانی نمی‌کنند، هیچ چیزی رندر نمی‌شود.
 */

const SNOOZE_KEY = 'afagh:pwa-install-snoozed';
const SNOOZE_MS = 14 * 24 * 60 * 60_000;

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia('(display-mode: standalone)').matches) return true;
    if (window.matchMedia('(display-mode: minimal-ui)').matches) return true;
  } catch {
    /* ignore */
  }
  return (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function isSnoozed(): boolean {
  try {
    const raw = window.localStorage.getItem(SNOOZE_KEY);
    if (!raw) return false;
    const at = Number(raw);
    return Number.isFinite(at) && Date.now() - at < SNOOZE_MS;
  } catch {
    return false;
  }
}

export default function PwaInstallPrompt() {
  const [promptEvent, setPromptEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (isStandalone() || isSnoozed()) return;

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      const evt = e as BeforeInstallPromptEvent;
      if (isStandalone() || isSnoozed()) return;
      setPromptEvent(evt);
      setVisible(true);
    };
    const onInstalled = () => {
      setPromptEvent(null);
      setVisible(false);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const snooze = useCallback(() => {
    try {
      window.localStorage.setItem(SNOOZE_KEY, String(Date.now()));
    } catch {
      /* ignore */
    }
    setVisible(false);
  }, []);

  const install = useCallback(async () => {
    const evt = promptEvent;
    if (!evt) {
      setVisible(false);
      return;
    }
    try {
      await evt.prompt();
      const choice = await evt.userChoice;
      if (choice.outcome !== 'accepted') snooze();
    } catch {
      /* مرورگر دیالوگ نصب را رد کرد */
    } finally {
      setPromptEvent(null);
      setVisible(false);
    }
  }, [promptEvent, snooze]);

  if (!visible || !promptEvent) return null;

  return (
    <div
      dir="rtl"
      role="region"
      aria-label="نصب اپلیکیشن آفاق"
      className="fixed inset-x-3 bottom-40 z-[55] mx-auto max-w-sm print:hidden lg:bottom-20"
    >
      <div className="flex items-start gap-3 rounded-2xl border border-indigo-200 bg-white p-3 shadow-xl dark:border-indigo-800 dark:bg-slate-900">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/icons/icon-192.png"
          alt=""
          width={40}
          height={40}
          className="h-10 w-10 shrink-0 rounded-xl"
        />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-extrabold text-slate-800 dark:text-slate-100">
            نصب آفاق روی صفحهٔ اصلی
          </p>
          <p className="mt-1 text-xs leading-6 text-slate-600 dark:text-slate-300">
            دسترسی سریع‌تر و مطالعهٔ دروس منتخب و برنامه در حالت آفلاین.
          </p>
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              onClick={() => void install()}
              className="min-h-9 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700"
            >
              نصب
            </button>
            <button
              type="button"
              onClick={snooze}
              className="min-h-9 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              بعداً
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
