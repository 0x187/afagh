'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { markMessageCenterReadAction } from '@/lib/message-center-actions';
import type { InboxPage } from '@/lib/message-center';
import { formatJalaliDateTime } from '@/lib/calendar';

function formatFa(iso: string | null): string {
  if (!iso) return '—';
  return formatJalaliDateTime(iso);
}

export default function MessageCenterInbox({
  data,
  basePath,
  title,
  hideHeader = false,
}: {
  data: InboxPage;
  basePath: string;
  title: string;
  /**
   * حذفِ تیترِ درونی (`h1`) وقتی صفحهٔ والد خودش سربرگِ ویترینی دارد
   * (کارتابل استاد) — تا دو `h1` تکراری در سند نباشد. پرتال دانشجو
   * بدون این prop دقیقاً مثل قبل رندر می‌شود.
   */
  hideHeader?: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<number | null>(null);
  const [pending, startTransition] = useTransition();

  const markRead = (messageId: number) => {
    setError(null);
    setPendingId(messageId);
    startTransition(async () => {
      const res = await markMessageCenterReadAction(messageId);
      setPendingId(null);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      router.refresh();
    });
  };

  return (
    <div className="max-w-3xl mx-auto space-y-4 p-4" dir="rtl">
      <div className="card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {hideHeader ? null : <h1 className="text-lg font-extrabold text-slate-900">{title}</h1>}
          <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-bold text-amber-900">
            خوانده‌نشده: {data.unreadCount.toLocaleString('fa-IR')}
          </span>
        </div>
        <p className="mt-1 text-xs leading-6 text-slate-500">
          پیام‌ها و اطلاعیه‌های ارسالی دانشگاه در این صندوق نمایش داده می‌شوند.
        </p>
      </div>

      {error && (
        <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">
          {error}
        </p>
      )}

      {data.items.length === 0 ? (
        <p className="card p-6 text-center text-xs text-slate-500">صندوق پیام شما خالی است.</p>
      ) : (
        <ul className="space-y-3">
          {data.items.map(item => (
            <li
              key={item.recipientId}
              className={`rounded-2xl border p-4 shadow-xs ${
                item.isRead ? 'border-slate-200 bg-white' : 'border-indigo-200 bg-indigo-50/50'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-slate-900" dir="auto">{item.title}</p>
                  <p className="mt-1 text-xs text-slate-500">{formatFa(item.createdAt)}</p>
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                    item.isRead
                      ? 'border border-slate-200 bg-slate-100 text-slate-600'
                      : 'border border-indigo-200 bg-indigo-100 text-indigo-800'
                  }`}
                >
                  {item.isRead ? 'خوانده‌شده' : 'خوانده‌نشده'}
                </span>
              </div>
              <p className="mt-2 whitespace-pre-wrap text-xs leading-6 text-slate-700" dir="auto">{item.body}</p>
              {!item.isRead && (
                <div className="mt-3">
                  <button
                    type="button"
                    onClick={() => markRead(item.messageId)}
                    disabled={pending && pendingId === item.messageId}
                    className="min-h-[44px] rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {pending && pendingId === item.messageId ? 'در حال ثبت…' : 'علامت‌گذاری به‌عنوان خوانده‌شده'}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {data.totalPages > 1 && (
        <nav className="flex items-center justify-between gap-2" aria-label="صفحه‌بندی پیام‌ها">
          {data.hasPrev ? (
            <Link prefetch={false}
              href={`${basePath}?page=${data.page - 1}`}
              className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              صفحهٔ قبل
            </Link>
          ) : (
            <span className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-400">صفحهٔ قبل</span>
          )}
          <span className="text-xs font-bold text-slate-600">
            صفحهٔ {data.page.toLocaleString('fa-IR')} از {data.totalPages.toLocaleString('fa-IR')}
          </span>
          {data.hasNext ? (
            <Link prefetch={false}
              href={`${basePath}?page=${data.page + 1}`}
              className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              صفحهٔ بعد
            </Link>
          ) : (
            <span className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-400">صفحهٔ بعد</span>
          )}
        </nav>
      )}
    </div>
  );
}
