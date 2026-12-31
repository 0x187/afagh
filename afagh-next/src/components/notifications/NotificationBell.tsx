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

/** ارقام لاتینِ بیرون از نشانی‌ها را فارسی می‌کند (عدد پرونده، کد دانشجو، نمره…) */
function faDigits(text: string): string {
  return text.replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
}

/** عنوان فارسیِ جایگزین وقتی متن اعلان خالی است — کد رویداد خام (انگلیسی) هرگز نمایش داده نمی‌شود */
const EVENT_FA_LABEL: Record<string, string> = {
  EXAM_OBJECTION_RECEIVED: 'اعتراض جدید به نمره',
  EXAM_OBJECTION_ANSWERED: 'پاسخ به اعتراض ثبت شد',
  EXAM_SUBMITTED: 'ثبت پاسخ آزمون',
  EXAM_GRADE_PUBLISHED: 'اعلام نمرهٔ آزمون',
  GRADE_APPEAL_ACCEPTED: 'اعتراض شما پذیرفته شد',
  GRADE_APPEAL_REJECTED: 'اعتراض شما رد شد',
  GRADE_FINALIZE_OTP: 'کد تأیید نهایی‌سازی نمره',
  FINANCE_CHEQUE_DUE: 'یادآوری چک',
  TEST_NOTIFY: 'پیام آزمایشی سامانه',
};

function notificationHeadline(item: Item): string {
  const text = item.text?.trim();
  if (text) return text;
  return (item.eventCode && EVENT_FA_LABEL[item.eventCode]) || 'اعلان جدید';
}

/**
 * رندر چندخطیِ متن اعلان: خط اول عنوانِ پررنگ، بقیهٔ خطوط جداگانه؛
 * نشانی‌ها چپ‌چین و شکست‌پذیرند تا متنِ فارسیِ متراکمِ تک‌خطی نسازند.
 * (داخل <button> هستیم، پس نشانی <span> است نه <a> تودرتو.)
 */
function NotificationText({ text, unread }: { text: string; unread: boolean }) {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  return (
    <div className="space-y-0.5">
      {lines.map((line, li) => (
        <div key={li} className={li === 0 ? `font-bold ${unread ? 'text-slate-900 dark:text-slate-100' : ''}` : ''}>
          {line.split(/(https?:\/\/[^\s]+)/g).map((part, pi) =>
            /^https?:\/\//.test(part) ? (
              <span key={pi} dir="ltr" className="break-all text-sky-700 underline dark:text-sky-300">{part}</span>
            ) : (
              <span key={pi}>{faDigits(part)}</span>
            ),
          )}
        </div>
      ))}
    </div>
  );
}

function relativeFa(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const diffMs = Date.now() - d.getTime();
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 60) return 'همین حالا';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin.toLocaleString('fa-IR')} دقیقه پیش`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour.toLocaleString('fa-IR')} ساعت پیش`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) return `${diffDay.toLocaleString('fa-IR')} روز پیش`;
  return formatJalaliDateTime(d);
}

/**
 * زنگ اعلان — دو جایگاه دارد:
 *  - `variant="header"` (پیش‌فرض): سربرگ رنگیِ دسکتاپ (متن سفید روی بستهٔ نیمه‌شفاف).
 *  - `variant="panel"`: ردیف بالای شیت موبایل (نقشهٔ موبایل P0-4) — قاب ۴۴px
 *    هم‌اندازهٔ دکمه‌های تم/خروج با پس‌زمینهٔ روشن؛ پنل بازشو `right-0` می‌شود
 *    تا در RTL از لبهٔ راستِ دکمه به داخل صفحه باز شود.
 * پیش‌تر زنگ فقط زیر `hidden lg:flex` بود یعنی در موبایل هیچ ورودی‌ای برای
 * مرکز اعلان وجود نداشت.
 */
export default function NotificationBell({ variant = 'header' }: { variant?: 'header' | 'panel' } = {}) {
  const panel = variant === 'panel';
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [unread, setUnread] = useState(0);
  const [examEvents, setExamEvents] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/notifications', { cache: 'no-store' });
      const d = await res.json();
      if (!res.ok || !d.ok) {
        setError(d?.error || 'خواندن اعلان‌ها ناموفق بود.');
        return;
      }
      setItems((d.items ?? []) as Item[]);
      setUnread(Number(d.unread ?? 0));
      setExamEvents(d.examEvents !== false);
    } catch {
      setError('ارتباط با سرور برقرار نشد.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Close on outside click.
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  // Close on Escape + basic focus management.
  useEffect(() => {
    if (!open) return;
    // Move focus into the panel when it opens.
    const t = window.setTimeout(() => {
      panelRef.current?.focus();
    }, 0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const post = useCallback(async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      const res = await fetch('/api/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.ok) {
        setError(d?.error || 'ثبت تغییر ناموفق بود.');
        return false;
      }
      return true;
    } catch {
      setError('ارتباط با سرور برقرار نشد.');
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  const markAll = async () => {
    const ok = await post({ action: 'read-all' });
    if (!ok) return;
    setUnread(0);
    setItems((list) => list.map((i) => ({ ...i, isRead: true })));
  };

  const markOne = async (id: number) => {
    const target = items.find((i) => i.id === id);
    if (!target || target.isRead) return;
    const ok = await post({ action: 'read', id });
    if (!ok) return;
    setItems((list) => list.map((i) => (i.id === id ? { ...i, isRead: true } : i)));
    setUnread((n) => Math.max(0, n - 1));
  };

  const togglePref = async () => {
    const next = !examEvents;
    const prev = examEvents;
    setExamEvents(next);
    const ok = await post({ action: 'pref', examEvents: next });
    if (!ok) setExamEvents(prev);
  };

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={unread > 0 ? `اعلان‌ها (${unread.toLocaleString('fa-IR')} خوانده‌نشده)` : 'اعلان‌ها'}
        aria-expanded={open}
        aria-haspopup="dialog"
        className={panel
          ? 'relative inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-100 text-base leading-none text-slate-700 transition-colors hover:bg-slate-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/70 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
          : 'relative inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/25 bg-white/10 text-base leading-none text-white hover:bg-white/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70'}
        title="اعلان‌ها"
      >
        <span aria-hidden>🔔</span>
        {unread > 0 && (
          <span className="absolute -left-1 -top-1 min-w-5 rounded-full bg-rose-600 px-1 py-0.5 text-center text-3xs font-black text-white">
            {unread > 9 ? '۹+' : unread.toLocaleString('fa-IR')}
          </span>
        )}
      </button>

      {open && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="مرکز اعلان‌ها"
          tabIndex={-1}
          className={`absolute top-full z-50 mt-2 w-80 max-w-[min(20rem,calc(100vw-1.5rem))] overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-xl outline-none ${panel ? 'right-0' : 'left-0'}`}
          dir="rtl"
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-3 py-2">
            <div className="min-w-0">
              <p className="text-sm font-black text-slate-900">اعلان‌ها</p>
              <p className="text-2xs text-slate-500">
                {unread > 0 ? `${unread.toLocaleString('fa-IR')} مورد خوانده‌نشده` : 'همه اعلان‌ها خوانده شده است'}
              </p>
            </div>
            {unread > 0 && (
              <button
                type="button"
                onClick={() => void markAll()}
                disabled={busy}
                className="shrink-0 text-xs font-bold text-sky-700 underline disabled:opacity-50"
              >
                خواندن همه
              </button>
            )}
          </div>

          <div className="border-b border-slate-100 px-3 py-2">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={examEvents}
                onChange={() => void togglePref()}
                disabled={busy}
                className="h-4 w-4"
              />
              <span>اعلان رویدادهای آزمون</span>
            </label>
          </div>

          <div className="max-h-[60vh] overflow-y-auto p-2">
            {loading ? (
              <div className="py-6 text-center text-xs text-slate-500">در حال بارگذاری...</div>
            ) : error ? (
              <div className="space-y-2 py-4 text-center">
                <p className="text-xs text-rose-600">{error}</p>
                <button
                  type="button"
                  onClick={() => void load()}
                  className="text-xs font-bold text-sky-700 underline"
                >
                  تلاش دوباره
                </button>
              </div>
            ) : items.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500">اعلانی ندارید.</div>
            ) : (
              <ul className="space-y-1.5">
                {items.map((i) => (
                  <li key={i.id}>
                    <button
                      type="button"
                      onClick={() => void markOne(i.id)}
                      className={`w-full rounded-xl border px-2.5 py-2 text-right text-xs leading-6 transition ${
                        i.isRead
                          ? 'border-slate-100 bg-white text-slate-600 hover:bg-slate-50'
                          : 'border-sky-200 bg-sky-50/60 text-slate-800 hover:bg-sky-50'
                      }`}
                      title={i.isRead ? 'خوانده شده' : 'علامت‌گذاری به‌عنوان خوانده‌شده'}
                    >
                      <div className="flex items-start gap-2">
                        <span
                          className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${i.isRead ? 'bg-transparent' : 'bg-sky-500'}`}
                          aria-hidden
                        />
                        <div className="min-w-0 flex-1">
                          <NotificationText text={notificationHeadline(i)} unread={!i.isRead} />
                          {i.createdAt && (
                            <div className="mt-0.5 text-2xs text-slate-400">
                              {relativeFa(i.createdAt)}
                            </div>
                          )}
                        </div>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
