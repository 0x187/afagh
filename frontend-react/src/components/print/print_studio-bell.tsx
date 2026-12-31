// ═══ Header notification bell — port of components/notifications/NotificationBell.tsx ═══
//
// Backend already exists (GET/POST /notifications, user-scoped); this is the
// missing header surface. Two variants like Next: 'header' (colored desktop
// header) and 'panel' (mobile sheet row). Polls every 60s while visible,
// refreshes on open, marks one/all read, exam-events preference toggle.
// Raw event codes are never shown — Persian fallback labels only.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { getNotifications, notificationAction, type NotificationItem } from '@/lib/comms-api';
import { faDigits } from '@/lib/fa';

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

function headline(item: NotificationItem): string {
  const text = item.text?.trim();
  if (text) return text;
  return EVENT_FA_LABEL[item.eventCode] || 'اعلان جدید';
}

function NotificationText({ text, unread }: { text: string; unread: boolean }) {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  return (
    <div className="space-y-0.5">
      {lines.map((line, li) => (
        <div key={li} className={li === 0 && unread ? 'font-bold text-foreground' : ''}>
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
  const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diffSec < 60) return 'همین حالا';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${faDigits(diffMin)} دقیقه پیش`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${faDigits(diffHour)} ساعت پیش`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) return `${faDigits(diffDay)} روز پیش`;
  return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
  }).format(d);
}

export function NotificationBell({ variant = 'header' }: { variant?: 'header' | 'panel' } = {}) {
  const panel = variant === 'panel';
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['notifications'],
    queryFn: getNotifications,
    staleTime: 30_000,
    refetchInterval: () => (document.visibilityState === 'visible' ? 60_000 : false),
  });
  const items = q.data?.items ?? [];
  const unread = q.data?.unreadCount ?? items.filter((i) => !i.isRead).length;
  const examEvents = q.data?.examEvents !== false;

  useEffect(() => {
    if (!open) return;
    void q.refetch();
    const onDoc = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function act(body: { action: string; id?: number; examEvents?: boolean }) {
    setBusy(true);
    try {
      await notificationAction(body);
      await qc.invalidateQueries({ queryKey: ['notifications'] });
    } catch { /* خطای شبکه — وضعیت قبلی می‌ماند و پول بعدی اصلاح می‌کند */ }
    finally { setBusy(false); }
  }

  return (
    <div ref={rootRef} className="relative">
      <button type="button" aria-haspopup="dialog" aria-expanded={open}
        aria-label={unread > 0 ? `اعلان‌ها (${faDigits(unread)} خوانده‌نشده)` : 'اعلان‌ها'}
        onClick={() => setOpen((v) => !v)}
        className={panel
          ? 'relative inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-border bg-background text-foreground'
          : 'relative inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/20'}>
        <Bell className="size-5" aria-hidden />
        {unread > 0 && (
          <span className="absolute -top-1 -start-1 flex min-h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-black text-white">
            {unread > 9 ? '۹+' : faDigits(unread)}
          </span>
        )}
      </button>
      {open && (
        <div role="dialog" aria-label="مرکز اعلان‌ها"
          className={`absolute top-full z-[80] mt-2 w-[min(92vw,380px)] rounded-2xl border border-border bg-background text-foreground shadow-xl ${panel ? 'start-0' : 'end-0'}`}>
          <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
            <div>
              <p className="text-sm font-black">اعلان‌ها</p>
              <p className="text-[11px] text-muted-foreground">
                {unread > 0 ? `${faDigits(unread)} مورد خوانده‌نشده` : 'همه اعلان‌ها خوانده شده است'}
              </p>
            </div>
            {unread > 0 && (
              <button type="button" disabled={busy}
                className="min-h-[44px] rounded-lg px-2 text-xs font-bold text-sky-700 hover:underline dark:text-sky-300"
                onClick={() => void act({ action: 'read-all' })}>
                خواندن همه
              </button>
            )}
          </div>
          <label className="flex cursor-pointer items-center gap-2 border-b border-border px-3 py-2 text-xs">
            <input type="checkbox" checked={examEvents} disabled={busy}
              onChange={() => void act({ action: 'pref', examEvents: !examEvents })} />
            اعلان رویدادهای آزمون
          </label>
          <div className="max-h-[60vh] overflow-y-auto">
            {q.isLoading ? (
              <p className="px-3 py-6 text-center text-xs text-muted-foreground">در حال بارگذاری…</p>
            ) : q.isError ? (
              <p className="px-3 py-6 text-center text-xs text-red-600">خواندن اعلان‌ها ناموفق بود.</p>
            ) : !items.length ? (
              <p className="px-3 py-6 text-center text-xs text-muted-foreground">اعلانی ندارید.</p>
            ) : items.map((item) => (
              <button key={item.id} type="button" disabled={busy}
                className={`block w-full border-b border-border/60 px-3 py-2 text-right text-xs leading-6 hover:bg-muted/50 ${item.isRead ? 'text-muted-foreground' : 'bg-sky-50/60 dark:bg-sky-950/30'}`}
                onClick={() => { if (!item.isRead) void act({ action: 'read', id: item.id }); }}>
                <NotificationText text={headline(item)} unread={!item.isRead} />
                <span className="mt-0.5 block text-[10px] text-muted-foreground">{relativeFa(item.createdAt)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
